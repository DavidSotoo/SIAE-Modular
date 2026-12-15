-- Revierte database/migrations/010_vitrina_fichas.sql.
-- Vive fuera de migrations/ a propósito: docker-compose monta esa carpeta
-- como initdb.d y ejecutaría este archivo al crear la base.
--
-- NO borra datos por su cuenta: si hay historial de consentimientos, fichas,
-- fotos de fichas o auditoría de fichas, aborta con un mensaje. Las fotos
-- viven en Cloudinary y quedarían huérfanas; hay que limpiarlas a mano (en
-- Cloudinary y en la base) antes.
-- No borra la extensión unaccent (otras cosas podrían usarla).
--
-- Uso: psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/rollbacks/010_vitrina_fichas_down.sql

BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM consentimiento_eventos) THEN
    RAISE EXCEPTION 'Hay filas en consentimiento_eventos (historial de consentimientos). Es solo de inserción: respáldalo y bórralo a mano (con el trigger desactivado) antes de revertir la 010.';
  END IF;
  IF EXISTS (SELECT 1 FROM media WHERE id_ficha IS NOT NULL) THEN
    RAISE EXCEPTION 'Hay fotos de fichas en media (id_ficha). Bórralas de Cloudinary y de la base antes de revertir la 010.';
  END IF;
  IF EXISTS (SELECT 1 FROM vitrina_fichas) THEN
    RAISE EXCEPTION 'Hay filas en vitrina_fichas. Bórralas a mano (con su agenda, consentimientos y tecnologías) antes de revertir la 010.';
  END IF;
  IF EXISTS (SELECT 1 FROM vitrina_auditoria WHERE entidad = 'ficha') THEN
    RAISE EXCEPTION 'Hay auditoría de fichas en vitrina_auditoria (entidad = ficha). Bórrala a mano antes de revertir la 010.';
  END IF;
END
$$;

-- Firmas de subida: vuelven a ser solo de eventos. Sin fichas no quedan
-- firmas de fichas (id_ficha tiene ON DELETE CASCADE).
ALTER TABLE media_firmas DROP CONSTRAINT media_firmas_destino;
ALTER TABLE media_firmas DROP COLUMN id_ficha;
ALTER TABLE media_firmas ALTER COLUMN id_evento SET NOT NULL;

DROP INDEX IF EXISTS idx_media_ficha_estado;
ALTER TABLE media DROP CONSTRAINT media_pertenece_a_algo;
ALTER TABLE media
    ADD CONSTRAINT media_pertenece_a_algo CHECK (id_evento IS NOT NULL OR id_ficha IS NOT NULL);
ALTER TABLE media DROP CONSTRAINT media_id_ficha_fkey;

-- Historial de consentimientos (vacío, ya se comprobó): triggers, función,
-- tabla y enum, en ese orden.
DROP TRIGGER consentimiento_eventos_sin_truncate ON consentimiento_eventos;
DROP TRIGGER consentimiento_eventos_sin_cambios ON consentimiento_eventos;
DROP FUNCTION consentimiento_eventos_inmutable();
DROP TABLE consentimiento_eventos;
DROP TYPE accion_consentimiento;

DROP TABLE evento_proyectos;
DROP TABLE consentimientos;
DROP TABLE vitrina_ficha_tecnologias;
-- La columna generada depende de vitrina_unaccent: primero la columna.
ALTER TABLE vitrina_fichas DROP COLUMN busqueda;
DROP TABLE vitrina_fichas;
DROP FUNCTION vitrina_unaccent(text);
DROP TYPE estado_ficha;

-- Postgres no permite quitar un valor de un enum: se recrea sin 'ficha'.
ALTER TYPE entidad_auditoria RENAME TO entidad_auditoria_010;
CREATE TYPE entidad_auditoria AS ENUM ('evento', 'media');
ALTER TABLE vitrina_auditoria
    ALTER COLUMN entidad TYPE entidad_auditoria USING entidad::text::entidad_auditoria;
DROP TYPE entidad_auditoria_010;

COMMIT;
