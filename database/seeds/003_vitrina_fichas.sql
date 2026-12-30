-- SIAE-Modular — Seed (solo entorno local): cuatro fichas de ejemplo para la
-- vitrina de proyectos. Ejecutar DESPUÉS de 010_vitrina_fichas.sql (y, si se
-- quiere ver la agenda, de 002_vitrina_eventos.sql).
--
--   docker exec -i siae-modular-db-1 psql -U siae_admin -d siae_modular \
--     < database/seeds/003_vitrina_fichas.sql
--
-- Todo lleva el prefijo TEST- (usuarios con código 99…): las pruebas de backend
-- lo borran al limpiar sus datos. Es idempotente: si ya existen las fichas, no
-- hace nada. NO correr en producción.
--
--   1. TEST-Gestión de préstamos de laboratorio  publicada y destacada
--   2. TEST-Asistente de horarios CUCEI            publicada
--   3. TEST-Monitoreo de calidad del aire          en revisión
--   4. TEST-Robot clasificador de residuos         histórico, publicado SIN nombres

BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM vitrina_fichas WHERE slug = 'test-gestion-de-prestamos-de-laboratorio') THEN
    RAISE NOTICE 'Las fichas de ejemplo ya existen: no se siembra nada.';
  END IF;
END
$$;

CREATE TEMP TABLE semilla_ya_existe ON COMMIT DROP AS
SELECT EXISTS (
  SELECT 1 FROM vitrina_fichas WHERE slug = 'test-gestion-de-prestamos-de-laboratorio'
) AS si;

-- ─── Catálogos (valores del catálogo real; se crean solo si faltan) ─────────
INSERT INTO areas_interes (nombre) VALUES ('Desarrollo Tecnológico'), ('Ambiente'), ('Educación')
ON CONFLICT (nombre) DO NOTHING;
INSERT INTO skills (nombre, tipo) VALUES
  ('TypeScript', 'hard'), ('React', 'hard'), ('PostgreSQL', 'hard'),
  ('Python', 'hard'), ('Docker', 'hard')
ON CONFLICT (nombre) DO NOTHING;

-- ─── Personas de ejemplo (sin correo ni Google: no pueden iniciar sesión) ──
INSERT INTO users (codigo_cucei, nombre, rol)
SELECT v.codigo, v.nombre, v.rol::user_role
FROM (VALUES
  ('990009001', 'TEST-Ana Ejemplo', 'alumno'),
  ('990009002', 'TEST-Bruno Ejemplo', 'alumno'),
  ('990009003', 'TEST-Carla Ejemplo', 'alumno'),
  ('990009004', 'TEST-Diego Ejemplo', 'alumno'),
  ('990009005', 'TEST-Elena Ejemplo', 'alumno'),
  ('990009101', 'TEST-Mentora Ejemplo', 'mentor')
) AS v(codigo, nombre, rol)
WHERE NOT (SELECT si FROM semilla_ya_existe)
ON CONFLICT (codigo_cucei) DO NOTHING;

CREATE TEMP TABLE semilla_mentora ON COMMIT DROP AS
SELECT id FROM users WHERE codigo_cucei = '990009101';

-- ─── Proyectos registrados con folio ─────────────────────────────────────
CREATE TEMP TABLE semilla_proyectos (clave TEXT PRIMARY KEY, id_proyecto INTEGER) ON COMMIT DROP;

WITH nuevos AS (
  INSERT INTO projects (titulo, descripcion, estado_actual, id_mentor)
  SELECT v.titulo, v.descripcion, 'registrado', (SELECT id FROM semilla_mentora)
  FROM (VALUES
    ('TEST-Préstamos de laboratorio', 'Préstamo de equipo de laboratorio con código QR.'),
    ('TEST-Asistente de horarios', 'Arma tu horario sin choques con la oferta académica.'),
    ('TEST-Calidad del aire', 'Sensores de bajo costo para medir partículas en el campus.')
  ) AS v(titulo, descripcion)
  WHERE NOT (SELECT si FROM semilla_ya_existe)
  RETURNING id_proyecto, titulo
)
INSERT INTO semilla_proyectos (clave, id_proyecto)
SELECT titulo, id_proyecto FROM nuevos;

INSERT INTO folios (codigo_folio, id_proyecto)
SELECT 'TEST-F' || lpad(sp.id_proyecto::text, 4, '0'), sp.id_proyecto FROM semilla_proyectos sp;

INSERT INTO project_members (id_proyecto, codigo_alumno, es_lider)
SELECT sp.id_proyecto, m.codigo, m.lider
FROM semilla_proyectos sp
JOIN (VALUES
  ('TEST-Préstamos de laboratorio', '990009001', true),
  ('TEST-Préstamos de laboratorio', '990009002', false),
  ('TEST-Asistente de horarios', '990009003', true),
  ('TEST-Asistente de horarios', '990009004', false),
  ('TEST-Calidad del aire', '990009005', true)
) AS m(clave, codigo, lider) ON m.clave = sp.clave;

-- ─── Fichas ──────────────────────────────────────────────────────────────
CREATE TEMP TABLE semilla_fichas (slug TEXT PRIMARY KEY, id_ficha INTEGER) ON COMMIT DROP;

WITH nuevas AS (
  INSERT INTO vitrina_fichas
    (id_proyecto, es_historico, slug, nombre, resumen, problema, solucion, id_area, ciclo,
     integrantes_texto, mentor_texto, historico_con_nombres, repo_url, demo_url,
     estado_publicacion, destacado, motivo_destacado, aprobada_por, publicada_en)
  SELECT
    (SELECT id_proyecto FROM semilla_proyectos WHERE clave = v.proyecto),
    v.proyecto IS NULL,
    v.slug, v.nombre, v.resumen, v.problema, v.solucion,
    (SELECT id_area FROM areas_interes WHERE nombre = v.area),
    v.ciclo,
    v.integrantes, v.mentor, false, v.repo, v.demo,
    v.estado::estado_ficha, v.destacado, v.motivo_destacado,
    CASE WHEN v.estado = 'publicada' THEN (SELECT id FROM semilla_mentora) END,
    CASE WHEN v.estado = 'publicada' THEN now() - v.hace END
  FROM (VALUES
    ('TEST-Préstamos de laboratorio', 'test-gestion-de-prestamos-de-laboratorio',
     'TEST-Gestión de préstamos de laboratorio',
     'Préstamo de equipo de laboratorio con código QR y aviso de devoluciones pendientes.',
     'El equipo de los laboratorios se pierde porque los préstamos se anotan en papel.',
     'Cada equipo lleva un QR: al escanearlo se registra quién lo lleva y cuándo debe volver.',
     'Desarrollo Tecnológico', '2026B', NULL, NULL,
     'https://github.com/ejemplo/prestamos', 'https://prestamos.ejemplo.dev',
     'publicada', true, 'Primer lugar de la feria de proyectos 2026B', interval '3 days'),
    ('TEST-Asistente de horarios', 'test-asistente-de-horarios-cucei',
     'TEST-Asistente de horarios CUCEI',
     'Arma tu horario sin choques a partir de la oferta académica del ciclo.',
     'Armar el horario a mano lleva horas y es fácil inscribir materias que se empalman.',
     'Lee la oferta, propone combinaciones sin choques y respeta tus horas libres.',
     'Educación', '2026A', NULL, NULL,
     'https://github.com/ejemplo/horarios', NULL,
     'publicada', false, NULL, interval '40 days'),
    ('TEST-Calidad del aire', 'test-monitoreo-de-calidad-del-aire',
     'TEST-Monitoreo de calidad del aire',
     'Sensores de bajo costo que miden partículas PM2.5 en los módulos del campus.',
     'No hay datos locales de calidad del aire dentro del campus.',
     'Una red de sensores con un tablero público y alertas por correo.',
     'Ambiente', '2026B', NULL, NULL,
     NULL, NULL,
     'en_revision', false, NULL, interval '0 days'),
    (NULL, 'test-robot-clasificador-de-residuos',
     'TEST-Robot clasificador de residuos',
     'Brazo robótico que separa residuos reciclables con visión por computadora.',
     'La basura del campus se mezclaba sin separar.',
     'Una cámara identifica el material y el brazo lo deposita en uno de tres contenedores.',
     'Ambiente', '2019B', 'Persona Histórica Uno' || chr(10) || 'Persona Histórica Dos',
     'Mentor Histórico',
     NULL, NULL,
     'publicada', false, NULL, interval '400 days')
  ) AS v(proyecto, slug, nombre, resumen, problema, solucion, area, ciclo, integrantes, mentor,
         repo, demo, estado, destacado, motivo_destacado, hace)
  WHERE NOT (SELECT si FROM semilla_ya_existe)
  RETURNING id_ficha, slug
)
INSERT INTO semilla_fichas (slug, id_ficha)
SELECT slug, id_ficha FROM nuevas;

-- Los históricos los aprueba la coordinación al cargarlos (no el mentor).
UPDATE vitrina_fichas f
SET aprobada_por = (SELECT id FROM users WHERE rol = 'admin' ORDER BY id LIMIT 1)
FROM semilla_fichas sf
WHERE f.id_ficha = sf.id_ficha AND f.es_historico;

INSERT INTO vitrina_ficha_tecnologias (id_ficha, id_skill)
SELECT sf.id_ficha, s.id_skill
FROM semilla_fichas sf
JOIN (VALUES
  ('test-gestion-de-prestamos-de-laboratorio', 'TypeScript'),
  ('test-gestion-de-prestamos-de-laboratorio', 'React'),
  ('test-gestion-de-prestamos-de-laboratorio', 'PostgreSQL'),
  ('test-asistente-de-horarios-cucei', 'Python'),
  ('test-monitoreo-de-calidad-del-aire', 'Python'),
  ('test-monitoreo-de-calidad-del-aire', 'Docker'),
  ('test-robot-clasificador-de-residuos', 'Python')
) AS t(slug, skill) ON t.slug = sf.slug
JOIN skills s ON s.nombre = t.skill;

-- Consentimiento de todos los integrantes (versión actual del aviso,
-- AVISO_CONSENTIMIENTO.version en backend/src/services/ficha.service.ts),
-- cada uno con su evento 'otorgado' en el historial.
-- Sin huella_contenido (NULL, migración 012): la huella la calcula solo el
-- backend (huellaFicha.service.ts) y no se duplica aquí. Por eso estos
-- consentimientos NO son vigentes: las fichas sembradas siguen publicadas,
-- pero para volver a enviarlas o publicarlas la mayoría debe aprobar en la app.
-- semilla_fichas está vacía si la semilla ya existía: no inserta nada.
WITH otorgados AS (
  INSERT INTO consentimientos (id_usuario, id_ficha, version_texto)
  SELECT u.id, f.id_ficha, '2026-12-v3'
  FROM semilla_fichas sf
  JOIN vitrina_fichas f ON f.id_ficha = sf.id_ficha AND NOT f.es_historico
  JOIN project_members pm ON pm.id_proyecto = f.id_proyecto
  JOIN users u ON u.codigo_cucei = pm.codigo_alumno
  RETURNING id_usuario, id_ficha, version_texto, otorgado_en
)
INSERT INTO consentimiento_eventos (id_usuario, id_ficha, accion, version_texto, creado_en)
SELECT id_usuario, id_ficha, 'otorgado', version_texto, otorgado_en FROM otorgados;

-- Fotos (ilustraciones servidas por Vite desde frontend/public/vitrina-muestra/).
INSERT INTO media (url, tipo, ancho, alto, texto_alt, credito, id_ficha, estado, subido_por)
SELECT v.url, 'foto', 1400, 1050, v.alt, 'Datos de ejemplo', sf.id_ficha, 'aprobada',
       (SELECT id FROM semilla_mentora)
FROM semilla_fichas sf
JOIN (VALUES
  ('test-gestion-de-prestamos-de-laboratorio', '/vitrina-muestra/feria-1.svg', 'Equipo mostrando la app de préstamos'),
  ('test-gestion-de-prestamos-de-laboratorio', '/vitrina-muestra/feria-2.svg', 'Escaneo de un código QR en el laboratorio'),
  ('test-asistente-de-horarios-cucei', '/vitrina-muestra/feria-3.svg', 'Pantalla del asistente de horarios'),
  ('test-robot-clasificador-de-residuos', '/vitrina-muestra/feria-4.svg', 'Prototipo del brazo clasificador')
) AS v(slug, url, alt) ON v.slug = sf.slug;

-- Agenda: la ficha destacada se presentó en la feria de ejemplo (si existe).
INSERT INTO evento_proyectos (id_evento, id_ficha, horario, sala)
SELECT e.id_evento, sf.id_ficha, e.inicio + interval '30 minutes', 'Sala A'
FROM semilla_fichas sf
JOIN eventos e ON e.slug = 'feria-de-proyectos-modulares-ejemplo'
WHERE sf.slug = 'test-gestion-de-prestamos-de-laboratorio';

-- Auditoría de lo sembrado, igual que si hubiera pasado por la app.
INSERT INTO vitrina_auditoria (entidad, id_entidad, estado_anterior, estado_nuevo, id_usuario_accion, comentario)
SELECT 'ficha', f.id_ficha, NULL, f.estado_publicacion::text, f.aprobada_por, 'Datos de ejemplo (seed)'
FROM semilla_fichas sf
JOIN vitrina_fichas f ON f.id_ficha = sf.id_ficha;

COMMIT;
