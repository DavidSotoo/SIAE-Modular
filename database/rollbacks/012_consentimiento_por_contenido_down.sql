-- Revierte database/migrations/012_consentimiento_por_contenido.sql.
-- Vive fuera de migrations/ a propósito: docker-compose monta esa carpeta
-- como initdb.d y ejecutaría este archivo al crear la base.
--
-- NO borra datos por su cuenta: si ya hay huellas de contenido guardadas
-- (en consentimientos o en el historial), aborta con un mensaje. El historial
-- es solo de inserción y esas huellas son la prueba de qué aceptó cada quien.
-- subida_por_coordinacion se deriva de users.rol al aplicar la 012: quitarla
-- no pierde nada que no se pueda reconstruir.
-- No toca los triggers ni las filas de consentimiento_eventos (DROP COLUMN no
-- dispara triggers de fila).
--
-- Uso: psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/rollbacks/012_consentimiento_por_contenido_down.sql

BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM consentimiento_eventos WHERE huella_contenido IS NOT NULL) THEN
    RAISE EXCEPTION 'Hay huellas de contenido en consentimiento_eventos (historial de consentimientos). Es solo de inserción: respáldalo antes de decidir revertir la 012 a mano.';
  END IF;
  IF EXISTS (SELECT 1 FROM consentimientos WHERE huella_contenido IS NOT NULL) THEN
    RAISE EXCEPTION 'Hay huellas de contenido en consentimientos. Respáldalas antes de decidir revertir la 012 a mano.';
  END IF;
END
$$;

ALTER TABLE media DROP COLUMN subida_por_coordinacion;
ALTER TABLE consentimiento_eventos DROP COLUMN huella_contenido;
ALTER TABLE consentimientos DROP COLUMN huella_contenido;

COMMIT;
