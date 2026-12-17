-- SIAE-Modular — Notificaciones, Fase 1: avisos dentro de la app (campana) y
-- bandeja de salida de correos (Gmail API), con preferencias por tipo.
--
-- Los avisos se crean DENTRO de la transacción del service que cambia el
-- estado (protocolo o asesoría): si esa transacción se revierte, no queda
-- aviso ni correo. Las reglas (quién recibe qué) viven en
-- backend/src/services/notificacion.service.ts; aquí solo datos y límites.
--
-- Para revertir: database/rollbacks/011_notificaciones_down.sql

BEGIN;

-- Todos los tipos de las dos fases, para no necesitar ALTER TYPE después
-- (ADD VALUE no se puede usar dentro de la misma transacción).
CREATE TYPE tipo_notificacion AS ENUM (
    'protocolo_enviado',
    'protocolo_correccion',
    'protocolo_validado',
    'proyecto_registrado',
    'asesoria_solicitada',
    'asesoria_respondida',
    'ficha_consentimiento_pendiente',
    'ficha_en_revision',
    'ficha_publicada',
    'ficha_cambios',
    'ficha_revocada',
    'ficha_retirada',
    'foto_por_moderar'
);

CREATE TYPE estado_correo AS ENUM ('pendiente', 'enviando', 'enviado', 'fallido', 'omitido');

CREATE TABLE notificaciones (
    id          SERIAL PRIMARY KEY,
    id_usuario  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    tipo        tipo_notificacion NOT NULL,
    -- Textos generados por el backend: sin correos ni códigos de alumno.
    titulo      TEXT NOT NULL CHECK (char_length(btrim(titulo)) BETWEEN 1 AND 120),
    cuerpo      TEXT NOT NULL CHECK (char_length(cuerpo) <= 500),
    -- Solo rutas internas: "#/..." o "/..." pero nunca "//..." ni "/\..."
    -- (los navegadores tratan ambos como otro dominio), sin espacios ni
    -- barras invertidas. El dominio sale de APP_URL al armar el correo.
    enlace      TEXT NOT NULL CHECK (
        char_length(enlace) <= 300
        AND enlace ~ '^(#/|/)'
        AND enlace !~ '^/[/\\]'
        AND enlace !~ '[[:space:]\\]'
    ),
    -- Un evento genera un solo aviso por persona.
    llave       TEXT NOT NULL UNIQUE CHECK (char_length(llave) <= 200),
    leida_en    TIMESTAMPTZ,
    creada_en   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Campana: últimos avisos del usuario y contador de no leídos.
CREATE INDEX idx_notificaciones_usuario ON notificaciones (id_usuario, leida_en, creada_en DESC);

CREATE TABLE correos_salida (
    id                    SERIAL PRIMARY KEY,
    id_notificacion       INTEGER NOT NULL UNIQUE REFERENCES notificaciones(id) ON DELETE CASCADE,
    -- La dirección NO se guarda: se lee de users al enviar.
    id_usuario            INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    estado                estado_correo NOT NULL DEFAULT 'pendiente',
    intentos              SMALLINT NOT NULL DEFAULT 0 CHECK (intentos BETWEEN 0 AND 5),
    siguiente_intento_en  TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- Código o descripción corta del proveedor, sin datos personales.
    ultimo_error          TEXT CHECK (char_length(ultimo_error) <= 500),
    id_proveedor          TEXT CHECK (char_length(id_proveedor) <= 200),
    -- Cuándo se tomó para enviar (para recuperar filas atoradas en 'enviando').
    tomado_en             TIMESTAMPTZ,
    creado_en             TIMESTAMPTZ NOT NULL DEFAULT now(),
    enviado_en            TIMESTAMPTZ,
    CONSTRAINT correos_salida_enviado_con_fecha CHECK (estado <> 'enviado' OR enviado_en IS NOT NULL)
);

-- Lo que el proceso de envío busca: pendientes cuyo turno ya llegó.
CREATE INDEX idx_correos_salida_pendientes ON correos_salida (siguiente_intento_en)
    WHERE estado = 'pendiente';

-- Sin fila = el correo de ese tipo está activo. El aviso de la app siempre se crea.
CREATE TABLE preferencias_notificacion (
    id_usuario  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    tipo        tipo_notificacion NOT NULL,
    correo      BOOLEAN NOT NULL,
    PRIMARY KEY (id_usuario, tipo)
);

-- Quién pidió la asesoría (para avisarle cuando el mentor responda). Las
-- solicitudes anteriores a esta migración quedan en NULL: en ese caso se
-- avisa a todos los integrantes del proyecto.
ALTER TABLE advisor_requests
    ADD COLUMN id_alumno_solicitante INTEGER REFERENCES users(id) ON DELETE SET NULL;

COMMIT;
