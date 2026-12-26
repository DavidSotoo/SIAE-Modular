// Fichas públicas de proyectos (vitrina, Fase 2). Solo SQL: las reglas de
// quién puede qué y cuándo viven en services/ficha.service.ts.
import type pg from 'pg';
import pool from '../config/db.js';

export const ESTADOS_FICHA = [
  'borrador',
  'en_revision',
  'publicada',
  'rechazada',
  'retirada',
] as const;
export type EstadoFicha = (typeof ESTADOS_FICHA)[number];

type Db = pg.PoolClient | pg.Pool;

/** Fila completa (sin la columna generada `busqueda`). Solo para uso interno. */
export interface FichaRow {
  id_ficha: number;
  id_proyecto: number | null;
  es_historico: boolean;
  slug: string;
  nombre: string;
  resumen: string | null;
  problema: string | null;
  solucion: string | null;
  id_area: number | null;
  ciclo: string | null;
  integrantes_texto: string | null;
  mentor_texto: string | null;
  historico_con_nombres: boolean;
  demo_url: string | null;
  repo_url: string | null;
  video_url: string | null;
  estado_publicacion: EstadoFicha;
  motivo_rechazo: string | null;
  destacado: boolean;
  motivo_destacado: string | null;
  aprobada_por: number | null;
  publicada_en: Date | null;
  created_at: Date;
  updated_at: Date;
}

const COLUMNAS = `f.id_ficha, f.id_proyecto, f.es_historico, f.slug, f.nombre, f.resumen,
  f.problema, f.solucion, f.id_area, f.ciclo, f.integrantes_texto, f.mentor_texto,
  f.historico_con_nombres, f.demo_url, f.repo_url, f.video_url, f.estado_publicacion,
  f.motivo_rechazo, f.destacado, f.motivo_destacado, f.aprobada_por, f.publicada_en,
  f.created_at, f.updated_at`;

/** Contenido editable de una ficha. */
export interface DatosFicha {
  nombre: string;
  resumen: string | null;
  problema: string | null;
  solucion: string | null;
  id_area: number | null;
  ciclo: string | null;
  demo_url: string | null;
  repo_url: string | null;
  video_url: string | null;
}

/** Datos propios de un histórico. */
export interface DatosHistorico {
  integrantes_texto: string | null;
  mentor_texto: string | null;
  historico_con_nombres: boolean;
}

/** Proyecto de un alumno con lo que la ficha necesita saber de él. */
export interface ProyectoDeFichaRow {
  id_proyecto: number;
  titulo: string;
  descripcion: string | null;
  estado_actual: string;
  id_mentor: number | null;
  mentor_nombre: string | null;
  codigo_folio: string | null;
}

/** Ficha con el contexto de su proyecto, para revisión y coordinación. */
export interface FichaConProyectoRow extends FichaRow {
  proyecto_titulo: string | null;
  proyecto_estado: string | null;
  id_mentor: number | null;
  mentor_nombre: string | null;
  codigo_folio: string | null;
  area_nombre: string | null;
  fotos_pendientes: number;
}

export interface TecnologiaRow {
  id_skill: number;
  nombre: string;
}

// ─── Proyecto ──────────────────────────────────────────────────────────────

const SELECT_PROYECTO = `
  SELECT p.id_proyecto, p.titulo, p.descripcion, p.estado_actual::text AS estado_actual,
         p.id_mentor, m.nombre AS mentor_nombre, fo.codigo_folio
  FROM projects p
  LEFT JOIN users m ON m.id = p.id_mentor
  LEFT JOIN folios fo ON fo.id_proyecto = p.id_proyecto`;

/**
 * Proyecto vigente del alumno (project_members va por código CUCEI). Si por
 * datos viejos tuviera más de uno no cancelado, gana el registrado.
 */
export async function proyectoDeIntegrante(
  idUsuario: number,
  db: Db = pool,
): Promise<ProyectoDeFichaRow | null> {
  const res = await db.query<ProyectoDeFichaRow>(
    `${SELECT_PROYECTO}
     JOIN project_members pm ON pm.id_proyecto = p.id_proyecto
     JOIN users u ON u.codigo_cucei = pm.codigo_alumno
     WHERE u.id = $1 AND p.estado_actual <> 'cancelado'
     ORDER BY (p.estado_actual = 'registrado') DESC, p.id_proyecto DESC
     LIMIT 1`,
    [idUsuario],
  );
  return res.rows[0] ?? null;
}

export async function obtenerProyectoDeFicha(
  idProyecto: number,
  db: Db = pool,
): Promise<ProyectoDeFichaRow | null> {
  const res = await db.query<ProyectoDeFichaRow>(`${SELECT_PROYECTO} WHERE p.id_proyecto = $1`, [
    idProyecto,
  ]);
  return res.rows[0] ?? null;
}

/** ¿El usuario es integrante del proyecto? */
export async function esIntegrante(
  idUsuario: number,
  idProyecto: number,
  db: Db = pool,
): Promise<boolean> {
  const res = await db.query(
    `SELECT 1 FROM project_members pm
     JOIN users u ON u.codigo_cucei = pm.codigo_alumno
     WHERE u.id = $1 AND pm.id_proyecto = $2`,
    [idUsuario, idProyecto],
  );
  return (res.rowCount ?? 0) > 0;
}

// ─── Lectura y bloqueo ─────────────────────────────────────────────────────

export async function obtenerFicha(idFicha: number, db: Db = pool): Promise<FichaRow | null> {
  const res = await db.query<FichaRow>(
    `SELECT ${COLUMNAS} FROM vitrina_fichas f WHERE f.id_ficha = $1`,
    [idFicha],
  );
  return res.rows[0] ?? null;
}

export async function obtenerFichaDeProyecto(
  idProyecto: number,
  db: Db = pool,
): Promise<FichaRow | null> {
  const res = await db.query<FichaRow>(
    `SELECT ${COLUMNAS} FROM vitrina_fichas f WHERE f.id_proyecto = $1`,
    [idProyecto],
  );
  return res.rows[0] ?? null;
}

/** Lee la ficha bloqueando su fila hasta el fin de la transacción. */
export async function bloquearFicha(
  idFicha: number,
  client: pg.PoolClient,
): Promise<FichaRow | null> {
  const res = await client.query<FichaRow>(
    `SELECT ${COLUMNAS} FROM vitrina_fichas f WHERE f.id_ficha = $1 FOR UPDATE`,
    [idFicha],
  );
  return res.rows[0] ?? null;
}

export async function bloquearFichaDeProyecto(
  idProyecto: number,
  client: pg.PoolClient,
): Promise<FichaRow | null> {
  const res = await client.query<FichaRow>(
    `SELECT ${COLUMNAS} FROM vitrina_fichas f WHERE f.id_proyecto = $1 FOR UPDATE`,
    [idProyecto],
  );
  return res.rows[0] ?? null;
}

/** Slugs de fichas iguales a `base` o de la forma `base-N`. */
export async function slugsDeFichaParecidos(base: string, db: Db = pool): Promise<string[]> {
  const res = await db.query<{ slug: string }>(
    `SELECT slug FROM vitrina_fichas WHERE slug = $1 OR slug ~ ('^' || $1 || '-[0-9]+$')`,
    [base],
  );
  return res.rows.map((r) => r.slug);
}

// ─── Escritura ─────────────────────────────────────────────────────────────

export async function insertarFicha(
  idProyecto: number,
  slug: string,
  d: DatosFicha,
  client: pg.PoolClient,
): Promise<FichaRow> {
  const res = await client.query<{ id_ficha: number }>(
    `INSERT INTO vitrina_fichas
       (id_proyecto, slug, nombre, resumen, problema, solucion, id_area, ciclo,
        demo_url, repo_url, video_url)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     RETURNING id_ficha`,
    [
      idProyecto,
      slug,
      d.nombre,
      d.resumen,
      d.problema,
      d.solucion,
      d.id_area,
      d.ciclo,
      d.demo_url,
      d.repo_url,
      d.video_url,
    ],
  );
  return (await obtenerFicha(res.rows[0].id_ficha, client))!;
}

/** Un histórico nace publicado: lo carga y aprueba la coordinación. */
export async function insertarHistorico(
  slug: string,
  d: DatosFicha,
  h: DatosHistorico,
  aprobadaPor: number,
  client: pg.PoolClient,
): Promise<FichaRow> {
  const res = await client.query<{ id_ficha: number }>(
    `INSERT INTO vitrina_fichas
       (es_historico, slug, nombre, resumen, problema, solucion, id_area, ciclo,
        demo_url, repo_url, video_url, integrantes_texto, mentor_texto,
        historico_con_nombres, estado_publicacion, aprobada_por, publicada_en)
     VALUES (true, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13,
             'publicada', $14, now())
     RETURNING id_ficha`,
    [
      slug,
      d.nombre,
      d.resumen,
      d.problema,
      d.solucion,
      d.id_area,
      d.ciclo,
      d.demo_url,
      d.repo_url,
      d.video_url,
      h.integrantes_texto,
      h.mentor_texto,
      h.historico_con_nombres,
      aprobadaPor,
    ],
  );
  return (await obtenerFicha(res.rows[0].id_ficha, client))!;
}

export async function actualizarDatosFicha(
  idFicha: number,
  slug: string,
  d: DatosFicha,
  client: pg.PoolClient,
): Promise<void> {
  await client.query(
    `UPDATE vitrina_fichas
     SET slug = $2, nombre = $3, resumen = $4, problema = $5, solucion = $6, id_area = $7,
         ciclo = $8, demo_url = $9, repo_url = $10, video_url = $11, updated_at = now()
     WHERE id_ficha = $1`,
    [
      idFicha,
      slug,
      d.nombre,
      d.resumen,
      d.problema,
      d.solucion,
      d.id_area,
      d.ciclo,
      d.demo_url,
      d.repo_url,
      d.video_url,
    ],
  );
}

export interface CambioEstadoFicha {
  estado: EstadoFicha;
  /** undefined = no tocar la columna. */
  motivoRechazo?: string | null;
  aprobadaPor?: number | null;
  /** true: fija publicada_en si aún no tenía (congela el slug). */
  marcarPublicada?: boolean;
}

export async function cambiarEstadoFicha(
  idFicha: number,
  c: CambioEstadoFicha,
  client: pg.PoolClient,
): Promise<void> {
  await client.query(
    `UPDATE vitrina_fichas
     SET estado_publicacion = $2,
         motivo_rechazo = CASE WHEN $3::boolean THEN $4::text ELSE motivo_rechazo END,
         aprobada_por = CASE WHEN $5::boolean THEN $6::int ELSE aprobada_por END,
         publicada_en = CASE WHEN $7::boolean THEN COALESCE(publicada_en, now())
                             ELSE publicada_en END,
         updated_at = now()
     WHERE id_ficha = $1`,
    [
      idFicha,
      c.estado,
      c.motivoRechazo !== undefined,
      c.motivoRechazo ?? null,
      c.aprobadaPor !== undefined,
      c.aprobadaPor ?? null,
      c.marcarPublicada === true,
    ],
  );
}

export async function cambiarDestacado(
  idFicha: number,
  destacado: boolean,
  motivo: string | null,
  client: pg.PoolClient,
): Promise<void> {
  await client.query(
    `UPDATE vitrina_fichas SET destacado = $2, motivo_destacado = $3, updated_at = now()
     WHERE id_ficha = $1`,
    [idFicha, destacado, destacado ? motivo : null],
  );
}

// ─── Tecnologías ───────────────────────────────────────────────────────────

export async function reemplazarTecnologias(
  idFicha: number,
  idsSkill: readonly number[],
  client: pg.PoolClient,
): Promise<void> {
  await client.query(`DELETE FROM vitrina_ficha_tecnologias WHERE id_ficha = $1`, [idFicha]);
  if (idsSkill.length === 0) return;
  await client.query(
    `INSERT INTO vitrina_ficha_tecnologias (id_ficha, id_skill)
     SELECT $1, unnest($2::int[])`,
    [idFicha, idsSkill],
  );
}

export async function tecnologiasDeFicha(idFicha: number, db: Db = pool): Promise<TecnologiaRow[]> {
  const res = await db.query<TecnologiaRow>(
    `SELECT s.id_skill, s.nombre
     FROM vitrina_ficha_tecnologias t
     JOIN skills s ON s.id_skill = t.id_skill
     WHERE t.id_ficha = $1
     ORDER BY s.nombre`,
    [idFicha],
  );
  return res.rows;
}

/** Ids de las tecnologías de la ficha (para la huella del contenido). */
export async function idsTecnologiasDeFicha(idFicha: number, db: Db = pool): Promise<number[]> {
  const res = await db.query<{ id_skill: number }>(
    `SELECT id_skill FROM vitrina_ficha_tecnologias WHERE id_ficha = $1 ORDER BY id_skill`,
    [idFicha],
  );
  return res.rows.map((r) => r.id_skill);
}

/** Cuántos de los ids existen en el catálogo de skills. */
export async function contarSkillsExistentes(ids: readonly number[]): Promise<number> {
  if (ids.length === 0) return 0;
  const res = await pool.query<{ total: number }>(
    `SELECT COUNT(*)::int AS total FROM skills WHERE id_skill = ANY($1::int[])`,
    [ids],
  );
  return res.rows[0].total;
}

export async function existeArea(idArea: number): Promise<boolean> {
  const res = await pool.query(`SELECT 1 FROM areas_interes WHERE id_area = $1`, [idArea]);
  return (res.rowCount ?? 0) > 0;
}

export async function nombreDeArea(idArea: number | null, db: Db = pool): Promise<string | null> {
  if (idArea === null) return null;
  const res = await db.query<{ nombre: string }>(
    `SELECT nombre FROM areas_interes WHERE id_area = $1`,
    [idArea],
  );
  return res.rows[0]?.nombre ?? null;
}

// ─── Revisión y coordinación ───────────────────────────────────────────────

const SELECT_CON_PROYECTO = `
  SELECT ${COLUMNAS},
         p.titulo AS proyecto_titulo, p.estado_actual::text AS proyecto_estado, p.id_mentor,
         m.nombre AS mentor_nombre, fo.codigo_folio, a.nombre AS area_nombre,
         (SELECT COUNT(*)::int FROM media md
          WHERE md.id_ficha = f.id_ficha AND md.estado = 'pendiente') AS fotos_pendientes
  FROM vitrina_fichas f
  LEFT JOIN projects p ON p.id_proyecto = f.id_proyecto
  LEFT JOIN users m ON m.id = p.id_mentor
  LEFT JOIN folios fo ON fo.id_proyecto = f.id_proyecto
  LEFT JOIN areas_interes a ON a.id_area = f.id_area`;

/** Fichas en revisión; con `idMentor`, solo las de sus proyectos. */
export async function listarEnRevision(idMentor: number | null): Promise<FichaConProyectoRow[]> {
  const res = await pool.query<FichaConProyectoRow>(
    `${SELECT_CON_PROYECTO}
     WHERE f.estado_publicacion = 'en_revision'
       AND ($1::int IS NULL OR p.id_mentor = $1)
     ORDER BY f.updated_at, f.id_ficha`,
    [idMentor],
  );
  return res.rows;
}

export async function listarTodasLasFichas(): Promise<FichaConProyectoRow[]> {
  const res = await pool.query<FichaConProyectoRow>(
    `${SELECT_CON_PROYECTO}
     ORDER BY f.updated_at DESC, f.id_ficha DESC`,
  );
  return res.rows;
}
