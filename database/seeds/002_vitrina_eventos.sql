-- SIAE-Modular — Seed (solo entorno local): dos eventos de ejemplo para la
-- vitrina. Uno pasado con galería y uno próximo. Ejecutar DESPUÉS de
-- 009_vitrina_eventos.sql. Es idempotente: si los slugs ya existen no hace nada.
--
--   docker exec -i siae-modular-db-1 psql -U siae_admin -d siae_modular \
--     < database/seeds/002_vitrina_eventos.sql
--
-- Las fotos apuntan a ilustraciones en frontend/public/vitrina-muestra/, que
-- sirve el propio Vite: no hace falta Cloudinary para verlas en local.
-- NO correr en producción.

BEGIN;

-- Autor de los eventos: el primer usuario de coordinación (admin). Si la
-- base no tiene ninguno, se crea uno sin acceso (sin correo ni Google).
INSERT INTO users (nombre, rol)
SELECT 'Coordinación (datos de ejemplo)', 'admin'
WHERE NOT EXISTS (SELECT 1 FROM users WHERE rol = 'admin');

CREATE TEMP TABLE semilla_autor ON COMMIT DROP AS
SELECT id FROM users WHERE rol = 'admin' ORDER BY id LIMIT 1;

-- Ciclo UdeG de una fecha: año + A (ene-jul) o B (ago-dic).
CREATE FUNCTION pg_temp.ciclo_de(d TIMESTAMPTZ) RETURNS TEXT
LANGUAGE sql IMMUTABLE AS $$
  SELECT to_char(d, 'YYYY') || CASE WHEN extract(month FROM d) <= 7 THEN 'A' ELSE 'B' END
$$;

-- ─── Evento pasado, con galería ──────────────────────────────────────────
INSERT INTO eventos (slug, titulo, tipo, ciclo, descripcion, inicio, fin, lugar, estado, creado_por)
SELECT
  'feria-de-proyectos-modulares-ejemplo',
  'Feria de Proyectos Modulares (ejemplo)',
  'feria',
  pg_temp.ciclo_de(now() - interval '30 days'),
  'Los equipos de Ingeniería en Informática presentaron sus prototipos ante asesores, ' ||
  'empresas invitadas y la comunidad de CUCEI. Hubo demostraciones en vivo y una sesión ' ||
  'de preguntas por stand.',
  date_trunc('hour', now() - interval '30 days') + interval '10 hours',
  date_trunc('hour', now() - interval '30 days') + interval '15 hours',
  'Explanada del Módulo X, CUCEI',
  'publicado',
  (SELECT id FROM semilla_autor)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO media (url, proveedor_id, tipo, ancho, alto, texto_alt, credito, id_evento, estado, subido_por)
SELECT f.url, f.proveedor_id, 'foto', 1400, 1050, f.alt, 'Coordinación de Informática',
       e.id_evento, f.estado::estado_media, (SELECT id FROM semilla_autor)
FROM eventos e
CROSS JOIN (VALUES
  ('/vitrina-muestra/feria-1.svg', 'semilla/feria-1', 'Fila de stands de los equipos con sus carteles al fondo', 'aprobada'),
  ('/vitrina-muestra/feria-2.svg', 'semilla/feria-2', 'Equipo presentando su prototipo en el escenario principal', 'aprobada'),
  ('/vitrina-muestra/feria-3.svg', 'semilla/feria-3', 'Visitantes recorriendo los stands durante la feria', 'aprobada'),
  -- Una pendiente, para que la cola de moderación no esté vacía en local.
  ('/vitrina-muestra/feria-4.svg', 'semilla/feria-4', 'Asesores evaluando un proyecto', 'pendiente')
) AS f(url, proveedor_id, alt, estado)
WHERE e.slug = 'feria-de-proyectos-modulares-ejemplo'
ON CONFLICT (proveedor_id) DO NOTHING;

UPDATE eventos e
SET id_portada = m.id_media
FROM media m
WHERE e.slug = 'feria-de-proyectos-modulares-ejemplo'
  AND m.proveedor_id = 'semilla/feria-1'
  AND e.id_portada IS NULL;

-- ─── Evento próximo ──────────────────────────────────────────────────────
INSERT INTO eventos (slug, titulo, tipo, ciclo, descripcion, inicio, fin, lugar, estado, creado_por)
SELECT
  'demo-day-de-informatica-ejemplo',
  'Demo Day de Informática (ejemplo)',
  'demo_day',
  pg_temp.ciclo_de(now() + interval '20 days'),
  'Presentaciones finales de cinco minutos por equipo, seguidas de demostraciones ' ||
  'abiertas al público. Entrada libre.',
  date_trunc('hour', now() + interval '20 days') + interval '11 hours',
  date_trunc('hour', now() + interval '20 days') + interval '14 hours',
  'Auditorio Antonio Rodríguez, CUCEI',
  'publicado',
  (SELECT id FROM semilla_autor)
ON CONFLICT (slug) DO NOTHING;

-- Auditoría de lo sembrado, igual que si lo hubiera hecho la coordinación.
INSERT INTO vitrina_auditoria (entidad, id_entidad, estado_anterior, estado_nuevo, id_usuario_accion, comentario)
SELECT 'evento', e.id_evento, NULL, 'publicado', e.creado_por, 'Datos de ejemplo (seed)'
FROM eventos e
WHERE e.slug IN ('feria-de-proyectos-modulares-ejemplo', 'demo-day-de-informatica-ejemplo')
  AND NOT EXISTS (
    SELECT 1 FROM vitrina_auditoria a WHERE a.entidad = 'evento' AND a.id_entidad = e.id_evento
  );

COMMIT;
