-- Revierte database/migrations/009_vitrina_eventos.sql.
-- Vive fuera de migrations/ a propósito: docker-compose monta esa carpeta
-- como initdb.d y ejecutaría este archivo al crear la base.
--
-- OJO: borra todos los eventos, fotos registradas y su auditoría. Los
-- archivos en Cloudinary NO se borran (bórralos por la etiqueta o la carpeta
-- "vitrina/" desde la consola de Cloudinary si hace falta).
--
-- Uso: psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/rollbacks/009_vitrina_eventos_down.sql

BEGIN;

DROP TABLE IF EXISTS retiro_solicitudes;
DROP TABLE IF EXISTS vitrina_auditoria;
DROP TABLE IF EXISTS media_firmas;
ALTER TABLE IF EXISTS eventos DROP CONSTRAINT IF EXISTS eventos_id_portada_fkey;
DROP TABLE IF EXISTS media;
DROP TABLE IF EXISTS eventos;

DROP TYPE IF EXISTS entidad_auditoria;
DROP TYPE IF EXISTS estado_media;
DROP TYPE IF EXISTS tipo_media;
DROP TYPE IF EXISTS estado_evento;
DROP TYPE IF EXISTS tipo_evento;

COMMIT;
