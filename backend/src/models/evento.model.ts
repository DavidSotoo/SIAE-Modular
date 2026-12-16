import type pg from 'pg';
import pool from '../config/db.js';

export const TIPOS_EVENTO = ['presentacion_final', 'feria', 'demo_day', 'taller', 'otro'] as const;
export type TipoEvento = (typeof TIPOS_EVENTO)[number];

export const ESTADOS_EVENTO = ['borrador', 'publicado', 'archivado'] as const;
export type EstadoEvento = (typeof ESTADOS_EVENTO)[number];

export interface EventoRow {
  id_evento: number;
  slug: string;
  titulo: string;
  tipo: TipoEvento;
  ciclo: string;
  descripcion: string | null;
  inicio: Date;
  fin: Date;
  lugar: string | null;
  id_portada: number | null;
  estado: EstadoEvento;
  votacion_abierta: boolean;
  creado_por: number;
  created_at: Date;
  updated_at: Date;
}

/** Fila del listado de la coordinacion, con conteos de fotos. */
export interface EventoAdminRow extends EventoRow {
  fotos_aprobadas: number;
  fotos_pendientes: number;
  fotos_activas: number;
  /** Está publicado o alguna vez lo estuvo (según la auditoría): no se puede eliminar. */
  publicado_alguna_vez: boolean;
}

export interface DatosEvento {
  titulo: string;
  tipo: TipoEvento;
  ciclo: string;
  descripcion: string | null;
  inicio: Date;
  fin: Date;
  lugar: string | null;
}

/**
 * Columnas que puede ver el publico. Se listan una por una a proposito: un
 * `SELECT e.*` filtraria creado_por (id de usuario) o el id de la portada.
 */
export interface EventoPublicoRow {
  slug: string;
  titulo: string;
  tipo: TipoEvento;
  ciclo: string;
  descripcion: string | null;
  inicio: Date;
  fin: Date;
  lugar: string | null;
  portada_url: string | null;
  portada_alt: string | null;
  id_evento: number;
}

export interface FiltrosEventosPublicos {
  ciclo?: string;
  tipo?: TipoEvento;
  cuando?: 'proximos' | 'pasados';
  limite: number;
  desplazamiento: number;
}

type Db = pg.PoolClient | pg.Pool;

export async function insertarEvento(
  slug: string,
  d: DatosEvento,
  creadoPor: number,
  client: pg.PoolClient,
): Promise<EventoRow> {
  const res = await client.query<EventoRow>(
    `INSERT INTO eventos (slug, titulo, tipo, ciclo, descripcion, inicio, fin, lugar, creado_por)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING *`,
    [slug, d.titulo, d.tipo, d.ciclo, d.descripcion, d.inicio, d.fin, d.lugar, creadoPor],
  );
  return res.rows[0];
}

/** Slugs existentes iguales a `base` o de la forma `base-N`. */
export async function slugsParecidos(base: string, db: Db = pool): Promise<string[]> {
  const res = await db.query<{ slug: string }>(
    `SELECT slug FROM eventos WHERE slug = $1 OR slug ~ ('^' || $1 || '-[0-9]+$')`,
    [base],
  );
  return res.rows.map((r) => r.slug);
}

export async function actualizarDatosEvento(
  idEvento: number,
  slug: string,
  d: DatosEvento,
  idPortada: number | null,
  client: pg.PoolClient,
): Promise<EventoRow> {
  const res = await client.query<EventoRow>(
    `UPDATE eventos
     SET slug = $2, titulo = $3, tipo = $4, ciclo = $5, descripcion = $6,
         inicio = $7, fin = $8, lugar = $9, id_portada = $10, updated_at = now()
     WHERE id_evento = $1
     RETURNING *`,
    [idEvento, slug, d.titulo, d.tipo, d.ciclo, d.descripcion, d.inicio, d.fin, d.lugar, idPortada],
  );
  return res.rows[0];
}

/** Lee el evento bloqueando su fila hasta el fin de la transaccion. */
export async function bloquearEvento(
  idEvento: number,
  client: pg.PoolClient,
): Promise<EventoRow | null> {
  const res = await client.query<EventoRow>(
    `SELECT * FROM eventos WHERE id_evento = $1 FOR UPDATE`,
    [idEvento],
  );
  return res.rows[0] ?? null;
}

export async function obtenerEvento(idEvento: number, db: Db = pool): Promise<EventoRow | null> {
  const res = await db.query<EventoRow>(`SELECT * FROM eventos WHERE id_evento = $1`, [idEvento]);
  return res.rows[0] ?? null;
}

export async function cambiarEstadoEvento(
  idEvento: number,
  estado: EstadoEvento,
  client: pg.PoolClient,
): Promise<void> {
  await client.query(`UPDATE eventos SET estado = $2, updated_at = now() WHERE id_evento = $1`, [
    idEvento,
    estado,
  ]);
}

export async function quitarPortadaSiEs(idMedia: number, client: pg.PoolClient): Promise<void> {
  await client.query(
    `UPDATE eventos SET id_portada = NULL, updated_at = now() WHERE id_portada = $1`,
    [idMedia],
  );
}

// La auditoría guarda cada cambio de estado; una fila con estado_nuevo =
// 'publicado' dice que el evento estuvo en el sitio público aunque hoy esté
// archivado. eventos no tiene columna de fecha de publicación.
const HUBO_PUBLICACION = `EXISTS (
  SELECT 1 FROM vitrina_auditoria a
  WHERE a.entidad = 'evento' AND a.id_entidad = e.id_evento AND a.estado_nuevo = 'publicado'
)`;

/** ¿La auditoría registra que el evento se publicó alguna vez? */
export async function auditoriaRegistraPublicacion(
  idEvento: number,
  client: pg.PoolClient,
): Promise<boolean> {
  const res = await client.query<{ hubo: boolean }>(
    `SELECT ${HUBO_PUBLICACION} AS hubo FROM eventos e WHERE e.id_evento = $1`,
    [idEvento],
  );
  return res.rows[0]?.hubo ?? false;
}

/**
 * Borra el evento. Antes hay que borrar sus fotos y firmas (media y
 * media_firmas apuntan a eventos sin cascada); la agenda (evento_proyectos)
 * se va sola con ON DELETE CASCADE.
 */
export async function borrarEvento(idEvento: number, client: pg.PoolClient): Promise<void> {
  await client.query(`DELETE FROM eventos WHERE id_evento = $1`, [idEvento]);
}

export async function listarEventosAdmin(): Promise<EventoAdminRow[]> {
  const res = await pool.query<EventoAdminRow>(
    `SELECT e.*,
            COUNT(m.id_media) FILTER (WHERE m.estado = 'aprobada')::int AS fotos_aprobadas,
            COUNT(m.id_media) FILTER (WHERE m.estado = 'pendiente')::int AS fotos_pendientes,
            COUNT(m.id_media) FILTER (WHERE m.estado <> 'rechazada')::int AS fotos_activas,
            (e.estado = 'publicado' OR ${HUBO_PUBLICACION}) AS publicado_alguna_vez
     FROM eventos e
     LEFT JOIN media m ON m.id_evento = e.id_evento
     GROUP BY e.id_evento
     ORDER BY e.inicio DESC`,
  );
  return res.rows;
}

const COLUMNAS_PUBLICAS = `
  e.id_evento, e.slug, e.titulo, e.tipo, e.ciclo, e.descripcion, e.inicio, e.fin, e.lugar,
  p.url AS portada_url, p.texto_alt AS portada_alt`;

// La portada solo se muestra si la foto sigue aprobada: si se retira o se
// rechaza, el evento se queda sin portada en vez de seguir mostrandola.
const JOIN_PORTADA = `LEFT JOIN media p ON p.id_media = e.id_portada AND p.estado = 'aprobada'`;

export async function listarEventosPublicados(
  f: FiltrosEventosPublicos,
): Promise<{ filas: EventoPublicoRow[]; total: number }> {
  const condiciones = [`e.estado = 'publicado'`];
  const valores: unknown[] = [];
  if (f.ciclo) {
    valores.push(f.ciclo);
    condiciones.push(`e.ciclo = $${valores.length}`);
  }
  if (f.tipo) {
    valores.push(f.tipo);
    condiciones.push(`e.tipo = $${valores.length}::tipo_evento`);
  }
  // Un evento es "pasado" cuando ya termino; mientras sucede cuenta como proximo.
  if (f.cuando === 'proximos') condiciones.push(`e.fin >= now()`);
  if (f.cuando === 'pasados') condiciones.push(`e.fin < now()`);
  const where = `WHERE ${condiciones.join(' AND ')}`;
  const orden = f.cuando === 'proximos' ? 'e.inicio ASC' : 'e.inicio DESC';

  const total = await pool.query<{ total: number }>(
    `SELECT COUNT(*)::int AS total FROM eventos e ${where}`,
    valores,
  );
  const filas = await pool.query<EventoPublicoRow>(
    `SELECT ${COLUMNAS_PUBLICAS}
     FROM eventos e ${JOIN_PORTADA}
     ${where}
     ORDER BY ${orden}, e.id_evento
     LIMIT $${valores.length + 1} OFFSET $${valores.length + 2}`,
    [...valores, f.limite, f.desplazamiento],
  );
  return { filas: filas.rows, total: total.rows[0].total };
}

export async function obtenerEventoPublicadoPorSlug(
  slug: string,
): Promise<EventoPublicoRow | null> {
  const res = await pool.query<EventoPublicoRow>(
    `SELECT ${COLUMNAS_PUBLICAS}
     FROM eventos e ${JOIN_PORTADA}
     WHERE e.slug = $1 AND e.estado = 'publicado'`,
    [slug],
  );
  return res.rows[0] ?? null;
}
