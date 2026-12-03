-- SIAE-Modular — Vitrina y Eventos, Fase 1: eventos públicos (presentaciones
-- finales, ferias, demo days) con galería de fotos moderada.
--
-- Las fotos NO viven en esta base: se suben directo del navegador al
-- proveedor de almacenamiento (Cloudinary) con una firma de un solo uso que
-- emite el backend. Aquí solo se guarda la URL y los metadatos verificados.
--
-- No modifica ninguna tabla existente. Para revertir:
-- database/rollbacks/009_vitrina_eventos_down.sql

CREATE TYPE tipo_evento AS ENUM ('presentacion_final', 'feria', 'demo_day', 'taller', 'otro');
CREATE TYPE estado_evento AS ENUM ('borrador', 'publicado', 'archivado');
CREATE TYPE tipo_media AS ENUM ('foto', 'poster');
CREATE TYPE estado_media AS ENUM ('pendiente', 'aprobada', 'rechazada', 'retirada');

-- Entidades auditadas en vitrina_auditoria. Crecerá en las fases 2 y 3
-- (ALTER TYPE entidad_auditoria ADD VALUE 'ficha' / 'votacion').
CREATE TYPE entidad_auditoria AS ENUM ('evento', 'media');

CREATE TABLE eventos (
    id_evento         SERIAL PRIMARY KEY,
    -- Se genera del título en el service; con sufijo (-2, -3...) si se repite.
    slug              TEXT NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
    titulo            TEXT NOT NULL CHECK (char_length(titulo) BETWEEN 3 AND 200),
    tipo              tipo_evento NOT NULL,
    -- Ciclo escolar UdeG: año + A (ene-jul) o B (ago-dic), p. ej. 2026B.
    ciclo             TEXT NOT NULL CHECK (ciclo ~ '^[0-9]{4}[AB]$'),
    descripcion       TEXT CHECK (char_length(descripcion) <= 5000),
    inicio            TIMESTAMPTZ NOT NULL,
    fin               TIMESTAMPTZ NOT NULL,
    lugar             TEXT CHECK (char_length(lugar) <= 300),
    -- FK a media: se agrega abajo, porque media también apunta a eventos.
    id_portada        INTEGER,
    estado            estado_evento NOT NULL DEFAULT 'borrador',
    -- Se usa en la Fase 3 (votación del público); se crea desde ya.
    votacion_abierta  BOOLEAN NOT NULL DEFAULT false,
    creado_por        INTEGER NOT NULL REFERENCES users(id),
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT eventos_fin_despues_de_inicio CHECK (fin >= inicio)
);

CREATE TABLE media (
    id_media      SERIAL PRIMARY KEY,
    url           TEXT NOT NULL,
    -- Identificador del recurso en el proveedor (public_id de Cloudinary).
    proveedor_id  TEXT UNIQUE,
    tipo          tipo_media NOT NULL DEFAULT 'foto',
    ancho         INTEGER CHECK (ancho > 0),
    alto          INTEGER CHECK (alto > 0),
    bytes         INTEGER CHECK (bytes > 0),
    texto_alt     TEXT NOT NULL CHECK (char_length(btrim(texto_alt)) BETWEEN 1 AND 300),
    credito       TEXT CHECK (char_length(credito) <= 150),
    id_evento     INTEGER REFERENCES eventos(id_evento),
    -- La FK a vitrina_fichas se agrega en la Fase 2.
    id_ficha      INTEGER,
    estado        estado_media NOT NULL DEFAULT 'pendiente',
    -- Alguien pidió retirarla pero el evento estaba bajo el freno global de
    -- retiros: la foto sigue 'aprobada' y visible hasta que la coordinación
    -- decida (retirar o mantener). NULL = sin solicitud pendiente.
    retiro_solicitado_en  TIMESTAMPTZ,
    subido_por    INTEGER NOT NULL REFERENCES users(id),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT media_pertenece_a_algo CHECK (id_evento IS NOT NULL OR id_ficha IS NOT NULL)
);

ALTER TABLE eventos
    ADD CONSTRAINT eventos_id_portada_fkey
    FOREIGN KEY (id_portada) REFERENCES media(id_media) ON DELETE SET NULL;

-- Firmas de subida de un solo uso. El backend genera el public_id; al
-- registrar la foto la firma se consume de forma atómica (usada_en). Las
-- vencidas sin usar las borra el script de limpieza junto con su archivo.
CREATE TABLE media_firmas (
    public_id    TEXT PRIMARY KEY,
    id_evento    INTEGER NOT NULL REFERENCES eventos(id_evento),
    id_usuario   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    tipo         tipo_media NOT NULL DEFAULT 'foto',
    expira_en    TIMESTAMPTZ NOT NULL,
    usada_en     TIMESTAMPTZ,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Historial de auditoría de la vitrina. state_logs no sirve aquí: exige un
-- id_proyecto y usa el enum project_state. Esta tabla es genérica para que
-- las fases 2 y 3 (fichas, votación) la reutilicen; por eso los estados son
-- TEXT y no un enum concreto. Quien solicita un retiro sin sesión queda con
-- id_usuario_accion NULL. No se guarda la IP.
CREATE TABLE vitrina_auditoria (
    id_auditoria       SERIAL PRIMARY KEY,
    entidad            entidad_auditoria NOT NULL,
    id_entidad         INTEGER NOT NULL,
    estado_anterior    TEXT,
    estado_nuevo       TEXT NOT NULL,
    id_usuario_accion  INTEGER REFERENCES users(id) ON DELETE SET NULL,
    fecha              TIMESTAMPTZ NOT NULL DEFAULT now(),
    comentario         TEXT CHECK (char_length(comentario) <= 1000)
);

-- Solicitudes de retiro, solo para hacer cumplir los límites (por IP y por
-- evento) en Postgres: el backend corre en funciones sin servidor y un
-- contador en memoria no se comparte entre instancias. No se guarda la IP,
-- solo su HMAC-SHA-256 con una sal secreta (RETIRO_IP_SALT). id_evento es NULL
-- si la foto no estaba a la vista. La limpieza de huérfanas borra las filas
-- de más de 24 h. Sin FK: es un registro de intentos, no datos del dominio.
CREATE TABLE retiro_solicitudes (
    id_solicitud  BIGSERIAL PRIMARY KEY,
    ip_hash       TEXT NOT NULL CHECK (ip_hash ~ '^[0-9a-f]{64}$'),
    id_media      INTEGER NOT NULL,
    id_evento     INTEGER,
    fecha         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_eventos_estado_inicio ON eventos(estado, inicio);
CREATE INDEX idx_media_evento_estado ON media(id_evento, estado);
CREATE INDEX idx_media_firmas_vencidas ON media_firmas(expira_en) WHERE usada_en IS NULL;
CREATE INDEX idx_vitrina_auditoria_entidad ON vitrina_auditoria(entidad, id_entidad, fecha);
CREATE INDEX idx_media_retiro_solicitado ON media(retiro_solicitado_en)
    WHERE retiro_solicitado_en IS NOT NULL;
CREATE INDEX idx_retiro_solicitudes_ip ON retiro_solicitudes(ip_hash, fecha);
CREATE INDEX idx_retiro_solicitudes_evento ON retiro_solicitudes(id_evento, fecha)
    WHERE id_evento IS NOT NULL;
CREATE INDEX idx_retiro_solicitudes_fecha ON retiro_solicitudes(fecha);
