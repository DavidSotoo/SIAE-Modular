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
  type ClaveUsuario,
} from './entorno.js';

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

async function limpiar(db: pg.Client): Promise<void> {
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

    writeFileSync(ARCHIVO_SESIONES, JSON.stringify(sesiones, null, 2));
  } finally {
    await db.end();
  }
}
