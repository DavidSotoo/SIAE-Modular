-- Revierte database/migrations/011_notificaciones.sql.
-- Vive fuera de migrations/ a propósito: docker-compose monta esa carpeta
-- como initdb.d y ejecutaría este archivo al crear la base.
--
-- NO borra datos por su cuenta: si hay avisos, correos, preferencias o
-- solicitudes de asesoría con alumno solicitante, aborta con un mensaje.
-- Respáldalos y bórralos (o pon en NULL la columna) a mano antes.
--
-- Uso: psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/rollbacks/011_notificaciones_down.sql

BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM correos_salida) THEN
    RAISE EXCEPTION 'Hay filas en correos_salida. Respáldalas y bórralas a mano antes de revertir la 011.';
  END IF;
  IF EXISTS (SELECT 1 FROM notificaciones) THEN
    RAISE EXCEPTION 'Hay filas en notificaciones. Respáldalas y bórralas a mano antes de revertir la 011.';
  END IF;
  IF EXISTS (SELECT 1 FROM preferencias_notificacion) THEN
    RAISE EXCEPTION 'Hay filas en preferencias_notificacion. Respáldalas y bórralas a mano antes de revertir la 011.';
  END IF;
  IF EXISTS (SELECT 1 FROM advisor_requests WHERE id_alumno_solicitante IS NOT NULL) THEN
    RAISE EXCEPTION 'Hay solicitudes de asesoría con id_alumno_solicitante. Respáldalas y ponlo en NULL a mano antes de revertir la 011.';
  END IF;
END
$$;

ALTER TABLE advisor_requests DROP COLUMN id_alumno_solicitante;
DROP TABLE preferencias_notificacion;
DROP TABLE correos_salida;
DROP TABLE notificaciones;
DROP TYPE estado_correo;
DROP TYPE tipo_notificacion;

COMMIT;
