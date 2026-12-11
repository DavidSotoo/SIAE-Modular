-- SIAE-Modular — Vitrina y Eventos, Fase 2: fichas públicas de proyectos
-- (portafolio), consentimiento del equipo, agenda de eventos y buscador.
--
-- Una ficha no histórica pertenece a un proyecto en estado 'registrado' y
-- solo se publica con el consentimiento vigente de todo el equipo y la
-- aprobación del mentor asignado (o de la coordinación). Las reglas viven en
-- backend/src/services/ficha.service.ts; aquí solo los datos y sus límites.
--
-- Para revertir: database/rollbacks/010_vitrina_fichas_down.sql

-- ALTER TYPE ... ADD VALUE va solo y antes de todo: dentro de una transacción
-- el valor nuevo no se puede usar hasta el commit. psql -f corre cada
-- sentencia en su propia transacción salvo dentro del BEGIN de abajo.
ALTER TYPE entidad_auditoria ADD VALUE IF NOT EXISTS 'ficha';

-- Neon la permite (v1.1). Sirve para buscar sin distinguir acentos.
CREATE EXTENSION IF NOT EXISTS unaccent;

BEGIN;

CREATE TYPE estado_ficha AS ENUM ('borrador', 'en_revision', 'publicada', 'rechazada', 'retirada');

-- unaccent() es STABLE (depende del search_path y del diccionario), así que no
-- se puede usar en una columna generada ni en un índice. Este envoltorio fija
-- el esquema y el diccionario completos: no depende del search_path de Neon.
CREATE FUNCTION vitrina_unaccent(texto text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
AS $$ SELECT public.unaccent('public.unaccent'::regdictionary, $1) $$;

CREATE TABLE vitrina_fichas (
    id_ficha               SERIAL PRIMARY KEY,
    -- NULL solo en históricos (proyectos anteriores al sistema).
    id_proyecto            INTEGER UNIQUE REFERENCES projects(id_proyecto),
    es_historico           BOOLEAN NOT NULL DEFAULT false,
    -- Mismo formato que eventos.slug. Se congela al publicarse (en el service).
    slug                   TEXT NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
    nombre                 TEXT NOT NULL CHECK (char_length(btrim(nombre)) BETWEEN 3 AND 200),
    -- Opcionales mientras es borrador; el service los exige al enviar.
    resumen                TEXT CHECK (char_length(resumen) <= 600),
    problema               TEXT CHECK (char_length(problema) <= 3000),
    solucion               TEXT CHECK (char_length(solucion) <= 3000),
    -- Se reutiliza el catálogo de áreas temáticas existente (areas_interes).
    id_area                INTEGER REFERENCES areas_interes(id_area),
    ciclo                  TEXT CHECK (ciclo ~ '^[0-9]{4}[AB]$'),
    -- Solo históricos: no hay project_members ni id_mentor de dónde sacarlos.
    integrantes_texto      TEXT CHECK (char_length(integrantes_texto) <= 1000),
    mentor_texto           TEXT CHECK (char_length(mentor_texto) <= 200),
    historico_con_nombres  BOOLEAN NOT NULL DEFAULT false,
    demo_url               TEXT CHECK (demo_url ~ '^https://' AND char_length(demo_url) <= 500),
    repo_url               TEXT CHECK (repo_url ~ '^https://' AND char_length(repo_url) <= 500),
    video_url              TEXT CHECK (video_url ~ '^https://' AND char_length(video_url) <= 500),
    estado_publicacion     estado_ficha NOT NULL DEFAULT 'borrador',
    motivo_rechazo         TEXT CHECK (char_length(motivo_rechazo) <= 1000),
    destacado              BOOLEAN NOT NULL DEFAULT false,
    motivo_destacado       TEXT CHECK (char_length(motivo_destacado) <= 300),
    aprobada_por           INTEGER REFERENCES users(id) ON DELETE SET NULL,
    publicada_en           TIMESTAMPTZ,
    created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- Texto buscable sin acentos ni mayúsculas, con peso por campo.
    busqueda               tsvector GENERATED ALWAYS AS (
        setweight(to_tsvector('spanish', vitrina_unaccent(coalesce(nombre, ''))), 'A') ||
        setweight(to_tsvector('spanish', vitrina_unaccent(coalesce(resumen, ''))), 'B') ||
        setweight(to_tsvector('spanish', vitrina_unaccent(coalesce(problema, ''))), 'C') ||
        setweight(to_tsvector('spanish', vitrina_unaccent(coalesce(solucion, ''))), 'C')
    ) STORED,
    CONSTRAINT vitrina_fichas_proyecto_o_historico CHECK (
        (es_historico AND id_proyecto IS NULL) OR (NOT es_historico AND id_proyecto IS NOT NULL)
    ),
    CONSTRAINT vitrina_fichas_textos_solo_historico CHECK (
        es_historico OR (integrantes_texto IS NULL AND mentor_texto IS NULL)
    ),
    CONSTRAINT vitrina_fichas_rechazo_con_motivo CHECK (
        estado_publicacion <> 'rechazada' OR char_length(btrim(motivo_rechazo)) > 0
    )
);

CREATE TABLE vitrina_ficha_tecnologias (
    id_ficha  INTEGER NOT NULL REFERENCES vitrina_fichas(id_ficha) ON DELETE CASCADE,
    id_skill  INTEGER NOT NULL REFERENCES skills(id_skill),
    PRIMARY KEY (id_ficha, id_skill)
);

-- Estado VIGENTE: una fila por integrante y ficha. Volver a otorgar
-- actualiza la fila (revocado_en = NULL, otorgado_en = now(), versión
-- vigente). La historia completa vive en consentimiento_eventos.
CREATE TABLE consentimientos (
    id_usuario     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id_ficha       INTEGER NOT NULL REFERENCES vitrina_fichas(id_ficha) ON DELETE CASCADE,
    otorgado_en    TIMESTAMPTZ NOT NULL DEFAULT now(),
    revocado_en    TIMESTAMPTZ,
    version_texto  TEXT NOT NULL CHECK (char_length(version_texto) BETWEEN 1 AND 50),
    PRIMARY KEY (id_usuario, id_ficha)
);

-- Historial de consentimientos: una fila por cada vez que alguien otorga o
-- revoca, en la misma transacción que actualiza consentimientos. Es solo de
-- inserción (ver los triggers de abajo) y guarda lo mínimo: ni IP, ni user
-- agent, ni correo. RESTRICT: no se borra un usuario ni una ficha con historia.
CREATE TYPE accion_consentimiento AS ENUM ('otorgado', 'revocado');

CREATE TABLE consentimiento_eventos (
    id             BIGSERIAL PRIMARY KEY,
    id_usuario     INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    id_ficha       INTEGER NOT NULL REFERENCES vitrina_fichas(id_ficha) ON DELETE RESTRICT,
    accion         accion_consentimiento NOT NULL,
    version_texto  TEXT NOT NULL CHECK (char_length(version_texto) BETWEEN 1 AND 50),
    creado_en      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE FUNCTION consentimiento_eventos_inmutable() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'consentimiento_eventos es solo de inserción: el historial de consentimientos no se modifica ni se borra (%)', TG_OP
    USING ERRCODE = 'restrict_violation';
END
$$;

CREATE TRIGGER consentimiento_eventos_sin_cambios
    BEFORE UPDATE OR DELETE ON consentimiento_eventos
    FOR EACH ROW EXECUTE FUNCTION consentimiento_eventos_inmutable();

-- TRUNCATE no dispara triggers de fila: necesita el suyo, de sentencia.
CREATE TRIGGER consentimiento_eventos_sin_truncate
    BEFORE TRUNCATE ON consentimiento_eventos
    FOR EACH STATEMENT EXECUTE FUNCTION consentimiento_eventos_inmutable();

-- Agenda de un evento: qué proyectos se presentan, a qué hora y en qué sala.
CREATE TABLE evento_proyectos (
    id_evento  INTEGER NOT NULL REFERENCES eventos(id_evento) ON DELETE CASCADE,
    id_ficha   INTEGER NOT NULL REFERENCES vitrina_fichas(id_ficha) ON DELETE CASCADE,
    horario    TIMESTAMPTZ,
    sala       TEXT CHECK (char_length(sala) <= 100),
    PRIMARY KEY (id_evento, id_ficha)
);

-- FK pendiente desde la Fase 1.
ALTER TABLE media
    ADD CONSTRAINT media_id_ficha_fkey
    FOREIGN KEY (id_ficha) REFERENCES vitrina_fichas(id_ficha);

-- Una foto es de un evento o de una ficha, nunca de los dos.
ALTER TABLE media DROP CONSTRAINT media_pertenece_a_algo;
ALTER TABLE media
    ADD CONSTRAINT media_pertenece_a_algo CHECK (num_nonnulls(id_evento, id_ficha) = 1);

-- Las firmas de subida ahora pueden ser de una ficha.
ALTER TABLE media_firmas ALTER COLUMN id_evento DROP NOT NULL;
ALTER TABLE media_firmas
    ADD COLUMN id_ficha INTEGER REFERENCES vitrina_fichas(id_ficha) ON DELETE CASCADE;
ALTER TABLE media_firmas
    ADD CONSTRAINT media_firmas_destino CHECK (num_nonnulls(id_evento, id_ficha) = 1);

CREATE INDEX idx_vitrina_fichas_busqueda ON vitrina_fichas USING GIN (busqueda);
CREATE INDEX idx_vitrina_fichas_estado ON vitrina_fichas(estado_publicacion, publicada_en DESC);
CREATE INDEX idx_vitrina_fichas_area ON vitrina_fichas(id_area);
CREATE INDEX idx_vitrina_fichas_ciclo ON vitrina_fichas(ciclo);
CREATE INDEX idx_vitrina_ficha_tecnologias_skill ON vitrina_ficha_tecnologias(id_skill);
CREATE INDEX idx_consentimientos_ficha ON consentimientos(id_ficha);
CREATE INDEX idx_consentimiento_eventos_ficha ON consentimiento_eventos(id_ficha, creado_en);
CREATE INDEX idx_evento_proyectos_ficha ON evento_proyectos(id_ficha);
CREATE INDEX idx_media_ficha_estado ON media(id_ficha, estado) WHERE id_ficha IS NOT NULL;

COMMIT;
