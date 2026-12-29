// Siembra la base antes de toda la corrida: borra los restos de corridas
// anteriores, crea los usuarios E2E y un proyecto en borrador, y firma un JWT
// por usuario. Las pruebas inyectan esa sesion en localStorage, igual que lo
// haria el login con Google.
import { writeFileSync } from 'node:fs';
import jwt from 'jsonwebtoken';
import pg from 'pg';
import {
  ARCHIVO_SESIONES,
  E2E,
  EVENTOS_E2E,
  MOTIVO_RETIRO_E2E,
  FOTO_ROTA,
  TITULO_PROYECTO,
  USUARIOS,
  VITRINA_E2E,
  type ClaveUsuario,
} from './entorno.js';
import { borrarHistorialDePrueba } from '../backend/tests/limpiezaHistorial.js';

export interface Sesion {
  token: string;
  user: { id: number; codigo_cucei: string | null; rol: string };
}

/**
 * Eventos de la vitrina con prefijo E2E- (o creados por usuarios E2E), con
 * sus fotos, firmas y auditoria. Va antes que los usuarios: eventos y media
 * apuntan a users sin cascada.
 */
async function limpiarVitrina(db: pg.Client): Promise<void> {
  const eventos = `SELECT id_evento FROM eventos
    WHERE titulo LIKE 'E2E-%'
       OR creado_por IN (SELECT id FROM users WHERE codigo_cucei LIKE '98%' OR nombre LIKE 'E2E-%')`;
  // Auditoría de eventos E2E ya eliminados desde la interfaz: el evento no
  // existe, así que la consulta de abajo no la alcanza.
  await db.query(`
    DELETE FROM vitrina_auditoria
    WHERE id_usuario_accion IN (SELECT id FROM users WHERE codigo_cucei LIKE '98%' OR nombre LIKE 'E2E-%')
      AND ((entidad = 'evento' AND id_entidad NOT IN (SELECT id_evento FROM eventos))
        OR (entidad = 'media' AND id_entidad NOT IN (SELECT id_media FROM media)))`);
  await db.query(`
    DELETE FROM vitrina_auditoria
    WHERE (entidad = 'evento' AND id_entidad IN (${eventos}))
       OR (entidad = 'media' AND id_entidad IN (SELECT id_media FROM media WHERE id_evento IN (${eventos})))`);
  await db.query(`DELETE FROM media_firmas WHERE id_evento IN (${eventos})`);
  await db.query(`UPDATE eventos SET id_portada = NULL WHERE id_evento IN (${eventos})`);
  await db.query(`DELETE FROM media WHERE id_evento IN (${eventos})`);
  await db.query(`DELETE FROM eventos WHERE id_evento IN (${eventos})`);
}

/** Siembra los eventos publicos que recorren las pruebas de la vitrina. */
async function sembrarVitrina(db: pg.Client, idAdmin: number): Promise<void> {
  const crear = async (
    e: { slug: string; titulo: string },
    tipo: string,
    dias: number,
  ): Promise<number> => {
    const r = await db.query<{ id_evento: number }>(
      `INSERT INTO eventos (slug, titulo, tipo, ciclo, descripcion, inicio, fin, lugar, estado, creado_por)
       VALUES ($1, $2, $3, '2026B', 'Evento sembrado para las pruebas de interfaz.',
               now() + make_interval(days => $4), now() + make_interval(days => $4, hours => 3),
               'Auditorio CUCEI', 'publicado', $5)
       RETURNING id_evento`,
      [e.slug, e.titulo, tipo, dias, idAdmin],
    );
    return r.rows[0].id_evento;
  };
  const foto = async (idEvento: number, n: number, alt: string, estado = 'aprobada') => {
    const r = await db.query<{ id_media: number }>(
      `INSERT INTO media (url, tipo, ancho, alto, texto_alt, credito, id_evento, estado, subido_por)
       VALUES ($1, 'foto', 1400, 1050, $2, 'Coordinación E2E', $3, $4, $5)
       RETURNING id_media`,
      [`/vitrina-muestra/feria-${n}.svg`, alt, idEvento, estado, idAdmin],
    );
    return r.rows[0].id_media;
  };

  const pasado = await crear(EVENTOS_E2E.pasado, 'feria', -30);
  const portada = await foto(pasado, 1, 'Stands de los equipos en la explanada');
  await foto(pasado, 2, 'Equipo presentando en el escenario');
  await foto(pasado, 3, 'Visitantes recorriendo la feria');
  await db.query(`UPDATE eventos SET id_portada = $1 WHERE id_evento = $2`, [portada, pasado]);
  // Una retirada con motivo que trae HTML: la moderacion debe mostrarlo como texto.
  const retirada = await foto(pasado, 4, 'Asesores evaluando un proyecto', 'retirada');
  await db.query(
    `INSERT INTO vitrina_auditoria (entidad, id_entidad, estado_anterior, estado_nuevo, comentario)
     VALUES ('media', $1, 'aprobada', 'retirada', $2)`,
    [retirada, MOTIVO_RETIRO_E2E],
  );

  await crear(EVENTOS_E2E.proximo, 'demo_day', 20);
  const retiro = await crear(EVENTOS_E2E.retiro, 'taller', -10);
  await foto(retiro, 2, 'Participantes del taller trabajando en equipo');
}

/**
 * Fichas de la vitrina con prefijo E2E- o de proyectos E2E, con sus fotos y
 * auditoria y su historial de consentimientos (consentimientos, tecnologias,
 * agenda y firmas se van en cascada).
 * Va antes que los proyectos: la FK de la ficha al proyecto no tiene cascada.
 */
async function limpiarFichas(db: pg.Client): Promise<void> {
  const fichas = `SELECT id_ficha FROM vitrina_fichas
    WHERE nombre LIKE 'E2E-%'
       OR id_proyecto IN (
            SELECT id_proyecto FROM projects WHERE titulo LIKE 'E2E-%'
            UNION
            SELECT id_proyecto FROM project_members WHERE codigo_alumno LIKE '98%'
          )`;
  // Historial solo de insercion: el helper apaga el trigger en una transaccion
  // y se niega a correr contra Neon o con NODE_ENV=production.
  await borrarHistorialDePrueba(db, {
    databaseUrl: E2E.databaseUrl,
    prefijoCodigo: '98',
    prefijoNombre: 'E2E-',
    fichas,
  });
  await db.query(`
    DELETE FROM vitrina_auditoria
    WHERE (entidad = 'ficha' AND id_entidad IN (${fichas}))
       OR (entidad = 'media' AND id_entidad IN (SELECT id_media FROM media WHERE id_ficha IN (${fichas})))`);
  await db.query(`DELETE FROM media WHERE id_ficha IN (${fichas})`);
  await db.query(`DELETE FROM vitrina_fichas WHERE id_ficha IN (${fichas})`);
}

/**
 * Equipo de la vitrina con proyecto Registrado, y un historico publicado (sin
 * nombres) con una foto, agendado en el evento pasado. El area y la
 * tecnologia son valores del catalogo: se crean si faltan (en CI la base solo
 * tiene las migraciones) y nunca se borran.
 */
async function sembrarFichas(db: pg.Client, sesiones: Record<ClaveUsuario, Sesion>): Promise<void> {
  const p = await db.query<{ id_proyecto: number }>(
    `INSERT INTO projects (titulo, descripcion, estado_actual, id_mentor)
     VALUES ($1, 'Préstamo de equipo de laboratorio con código QR.', 'registrado', $2)
     RETURNING id_proyecto`,
    [VITRINA_E2E.proyecto.titulo, sesiones.mentor.user.id],
  );
  const idProyecto = p.rows[0].id_proyecto;
  await db.query(
    `INSERT INTO project_members (id_proyecto, codigo_alumno, es_lider) VALUES ($1, $2, true), ($1, $3, false)`,
    [idProyecto, USUARIOS.alumnaVitrina.codigo, USUARIOS.companeroVitrina.codigo],
  );
  await db.query(`INSERT INTO folios (codigo_folio, id_proyecto) VALUES ($1, $2)`, [
    VITRINA_E2E.proyecto.folio,
    idProyecto,
  ]);

  // Equipo de los avisos de la vitrina, con su propio mentor.
  const pa = await db.query<{ id_proyecto: number }>(
    `INSERT INTO projects (titulo, descripcion, estado_actual, id_mentor)
     VALUES ($1, 'Bitácora de uso del laboratorio con avisos.', 'registrado', $2)
     RETURNING id_proyecto`,
    [VITRINA_E2E.avisos.proyecto.titulo, sesiones.mentorAvisos.user.id],
  );
  await db.query(
    `INSERT INTO project_members (id_proyecto, codigo_alumno, es_lider) VALUES ($1, $2, true), ($1, $3, false)`,
    [pa.rows[0].id_proyecto, USUARIOS.alumnaAvisos.codigo, USUARIOS.companeroAvisos.codigo],
  );
  await db.query(`INSERT INTO folios (codigo_folio, id_proyecto) VALUES ($1, $2)`, [
    VITRINA_E2E.avisos.proyecto.folio,
    pa.rows[0].id_proyecto,
  ]);

  // Equipo de la aprobación por contenido (#36), con su propio mentor.
  const pc = await db.query<{ id_proyecto: number }>(
    `INSERT INTO projects (titulo, descripcion, estado_actual, id_mentor)
     VALUES ($1, 'Reservas de cubículos de estudio de la biblioteca.', 'registrado', $2)
     RETURNING id_proyecto`,
    [VITRINA_E2E.contenido.proyecto.titulo, sesiones.mentorContenido.user.id],
  );
  await db.query(
    `INSERT INTO project_members (id_proyecto, codigo_alumno, es_lider) VALUES ($1, $2, true), ($1, $3, false)`,
    [pc.rows[0].id_proyecto, USUARIOS.alumnaContenido.codigo, USUARIOS.companeroContenido.codigo],
  );
  await db.query(`INSERT INTO folios (codigo_folio, id_proyecto) VALUES ($1, $2)`, [
    VITRINA_E2E.contenido.proyecto.folio,
    pc.rows[0].id_proyecto,
  ]);

  // Equipo de tres para la mayoría, con una invitación pendiente a un cuarto.
  const pm = await db.query<{ id_proyecto: number }>(
    `INSERT INTO projects (titulo, descripcion, estado_actual, id_mentor)
     VALUES ($1, 'Riego automático para el huerto universitario.', 'registrado', $2)
     RETURNING id_proyecto`,
    [VITRINA_E2E.mayoria.proyecto.titulo, sesiones.mentorMayoria.user.id],
  );
  const idMayoria = pm.rows[0].id_proyecto;
  await db.query(
    `INSERT INTO project_members (id_proyecto, codigo_alumno, es_lider)
     VALUES ($1, $2, true), ($1, $3, false), ($1, $4, false)`,
    [
      idMayoria,
      USUARIOS.alumnaMayoria.codigo,
      USUARIOS.companeroMayoria.codigo,
      USUARIOS.terceraMayoria.codigo,
    ],
  );
  await db.query(`INSERT INTO folios (codigo_folio, id_proyecto) VALUES ($1, $2)`, [
    VITRINA_E2E.mayoria.proyecto.folio,
    idMayoria,
  ]);
  await db.query(
    `INSERT INTO team_requests (id_proyecto, codigo_alumno_emisor, codigo_alumno_receptor, tipo)
     VALUES ($1, $2, $3, 'invitacion')`,
    [idMayoria, USUARIOS.alumnaMayoria.codigo, USUARIOS.invitadoMayoria.codigo],
  );

  await db.query(
    `INSERT INTO areas_interes (nombre) VALUES ('Desarrollo Tecnológico') ON CONFLICT (nombre) DO NOTHING`,
  );
  await db.query(
    `INSERT INTO skills (nombre, tipo) VALUES ('TypeScript', 'hard') ON CONFLICT (nombre) DO NOTHING`,
  );

  const h = await db.query<{ id_ficha: number }>(
    `INSERT INTO vitrina_fichas
       (es_historico, slug, nombre, resumen, problema, solucion, id_area, ciclo,
        integrantes_texto, mentor_texto, historico_con_nombres, estado_publicacion,
        aprobada_por, publicada_en, destacado, motivo_destacado)
     VALUES (true, $1, $2, 'Brazo robótico que separa residuos reciclables.',
             'La basura del campus se mezclaba sin separar.',
             'Visión por computadora para clasificar en tres contenedores.',
             (SELECT id_area FROM areas_interes WHERE nombre = 'Desarrollo Tecnológico'),
             '2019B', $3, 'Mentora Oculta', false, 'publicada', $4, now(), true,
             'Primer lugar de la feria 2019B')
     RETURNING id_ficha`,
    [
      VITRINA_E2E.historico.slug,
      VITRINA_E2E.historico.nombre,
      VITRINA_E2E.historico.integrantes,
      sesiones.admin.user.id,
    ],
  );
  const idHistorico = h.rows[0].id_ficha;
  await db.query(
    `INSERT INTO vitrina_ficha_tecnologias (id_ficha, id_skill)
     SELECT $1, id_skill FROM skills WHERE nombre = 'TypeScript'`,
    [idHistorico],
  );
  await db.query(
    `INSERT INTO media (url, tipo, ancho, alto, texto_alt, credito, id_ficha, estado, subido_por)
     VALUES ('/vitrina-muestra/feria-3.svg', 'foto', 1400, 1050, 'Prototipo del brazo clasificador',
             'Coordinación E2E', $1, 'aprobada', $2)`,
    [idHistorico, sesiones.admin.user.id],
  );
  await db.query(
    `INSERT INTO evento_proyectos (id_evento, id_ficha, sala)
     SELECT id_evento, $1, 'Sala E2E' FROM eventos WHERE slug = $2`,
    [idHistorico, EVENTOS_E2E.pasado.slug],
  );
}

async function limpiar(db: pg.Client): Promise<void> {
  await limpiarFichas(db);
  await limpiarVitrina(db);
  // folios referencia projects sin ON DELETE CASCADE, y project_members
  // referencia users: primero folios, luego proyectos, al final usuarios.
  await db.query(`
    WITH proyectos AS (
      SELECT DISTINCT p.id_proyecto
      FROM projects p
      WHERE p.titulo LIKE 'E2E-%'
         OR p.id_proyecto IN (
              SELECT id_proyecto FROM project_members WHERE codigo_alumno LIKE '98%'
            )
    ),
    folios_borrados AS (
      DELETE FROM folios WHERE id_proyecto IN (SELECT id_proyecto FROM proyectos)
    )
    DELETE FROM projects WHERE id_proyecto IN (SELECT id_proyecto FROM proyectos)
  `);
  await db.query(`DELETE FROM users WHERE codigo_cucei LIKE '98%' OR nombre LIKE 'E2E-%'`);
}

export default async function globalSetup(): Promise<void> {
  const db = new pg.Client({ connectionString: E2E.databaseUrl });
  await db.connect();
  try {
    await limpiar(db);

    const sesiones = {} as Record<ClaveUsuario, Sesion>;
    for (const [clave, u] of Object.entries(USUARIOS) as [
      ClaveUsuario,
      (typeof USUARIOS)[ClaveUsuario],
    ][]) {
      const res = await db.query<{ id: number }>(
        `INSERT INTO users (codigo_cucei, nombre, rol) VALUES ($1, $2, $3) RETURNING id`,
        [u.codigo, u.nombre, u.rol],
      );
      const user = { id: res.rows[0].id, codigo_cucei: u.codigo, rol: u.rol };
      const token = jwt.sign(user, E2E.jwtSecret, { expiresIn: '2h' });
      sesiones[clave] = { token, user };
    }

    await db.query(
      `INSERT INTO advisor_profiles (id_usuario, especialidad, disponible, cupo_maximo)
       VALUES ($1, 'Sistemas embebidos', true, 3)`,
      [sesiones.mentor.user.id],
    );

    // Foto de perfil que nunca carga (las pruebas responden 404): ejercita el
    // respaldo a iniciales sin manejadores onerror en linea.
    await db.query(`UPDATE users SET foto_url = $1 WHERE id = $2`, [
      FOTO_ROTA,
      sesiones.alumnoSinProyecto.user.id,
    ]);

    const proyecto = await db.query<{ id_proyecto: number }>(
      `INSERT INTO projects (titulo, descripcion)
       VALUES ($1, 'Proyecto sembrado para las pruebas de interfaz.')
       RETURNING id_proyecto`,
      [TITULO_PROYECTO],
    );
    await db.query(
      `INSERT INTO project_members (id_proyecto, codigo_alumno, es_lider) VALUES ($1, $2, true)`,
      [proyecto.rows[0].id_proyecto, USUARIOS.alumnaConProyecto.codigo],
    );

    await sembrarVitrina(db, sesiones.admin.user.id);
    await sembrarFichas(db, sesiones);

    writeFileSync(ARCHIVO_SESIONES, JSON.stringify(sesiones, null, 2));
  } finally {
    await db.end();
  }
}
