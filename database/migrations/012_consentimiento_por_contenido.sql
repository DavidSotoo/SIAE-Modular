-- SIAE-Modular — Consentimiento por contenido (issue #36).
--
-- Un consentimiento vale solo para el contenido que la persona aceptó. Es
-- vigente si no está revocado, es de la versión actual del aviso, su huella
-- coincide con la del contenido actual de la ficha y el equipo no subió
-- después una foto que siga pendiente o aprobada. Las reglas viven en
-- backend/src/services/huellaFicha.service.ts y en
-- backend/src/models/consentimiento.model.ts; aquí solo los datos.
--
-- Se aplica ANTES del merge: el backend anterior sigue funcionando con ella.
--   - huella_contenido acepta NULL: el backend anterior inserta sin ella, y un
--     consentimiento con huella NULL simplemente no es vigente.
--   - subida_por_coordinacion tiene DEFAULT false: una foto que el backend
--     anterior inserte sin la columna cuenta como del equipo (el lado seguro:
--     a lo más pide aceptar de nuevo).
-- El historial (consentimiento_eventos) sigue siendo solo de inserción: no se
-- tocan sus triggers ni sus filas. ADD COLUMN sin valor por defecto no
-- reescribe filas ni dispara triggers de fila.
--
-- Para revertir: database/rollbacks/012_consentimiento_por_contenido_down.sql

BEGIN;

-- SHA-256 en hexadecimal del contenido publicable de la ficha (JSON canónico
-- con versión de formato, calculado en el backend).
ALTER TABLE consentimientos
    ADD COLUMN huella_contenido TEXT NULL
    CONSTRAINT consentimientos_huella_formato CHECK (huella_contenido ~ '^[0-9a-f]{64}$');

ALTER TABLE consentimiento_eventos
    ADD COLUMN huella_contenido TEXT NULL
    CONSTRAINT consentimiento_eventos_huella_formato CHECK (huella_contenido ~ '^[0-9a-f]{64}$');

-- Se fija al registrar la foto y no depende del rol actual de quien la subió:
-- si el rol cambia después, ningún consentimiento cambia de estado. Solo
-- tiene efecto en fotos de fichas (las de la coordinación no invalidan).
ALTER TABLE media
    ADD COLUMN subida_por_coordinacion BOOLEAN NOT NULL DEFAULT false;

-- Fotos de fichas ya registradas cuyo autor es hoy de la coordinación.
UPDATE media m
SET subida_por_coordinacion = true
FROM users u
WHERE u.id = m.subido_por
  AND u.rol = 'admin'
  AND m.id_ficha IS NOT NULL;

COMMIT;
