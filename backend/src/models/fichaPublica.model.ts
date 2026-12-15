// Lecturas públicas de fichas y agenda de eventos. Todas las consultas
// filtran por estado_publicacion = 'publicada' y enumeran columnas: nunca
// devuelven correos, ids de usuario ni fichas sin publicar.
import type pg from 'pg';
import pool from '../config/db.js';

type Db = pg.PoolClient | pg.Pool;

export interface FiltrosBusquedaFichas {
  q?: string;
  ciclo?: string;
  area?: number;
  tecnologia?: number;
  mentor?: string;
  evento?: string;
  destacados?: boolean;
  orden: 'relevancia' | 'reciente';
  limite: number;
  desplazamiento: number;
}

/** Tarjeta del buscador. */
export interface FichaTarjetaRow {
  id_ficha: number;
  slug: string;
  nombre: string;
  resumen: string | null;
  ciclo: string | null;
  area: string | null;
  es_historico: boolean;
  destacado: boolean;
  motivo_destacado: string | null;
  publicada_en: Date | null;
  portada_url: string | null;
  portada_alt: string | null;
  tecnologias: string[];
}

/** Detalle público (sin los nombres: los arma el service según el caso). */
export interface FichaPublicaRow extends FichaTarjetaRow {
  id_proyecto: number | null;
  problema: string | null;
  solucion: string | null;
  demo_url: string | null;
  repo_url: string | null;
  video_url: string | null;
  historico_con_nombres: boolean;
  integrantes_texto: string | null;
  mentor_texto: string | null;
  mentor_nombre: string | null;
  codigo_folio: string | null;
}

export interface EventoDeFichaRow {
  slug: string;
  titulo: string;
  inicio: Date;
  horario: Date | null;
  sala: string | null;
}

export interface AgendaPublicaRow {
  slug: string;
  nombre: string;
  resumen: string | null;
  horario: Date | null;
  sala: string | null;
}

export interface AgendaAdminRow {
  id_ficha: number;
  nombre: string;
  slug: string;
  estado_publicacion: string;
  horario: Date | null;
  sala: string | null;
}

export interface OpcionFiltroRow {
  id: number;
  nombre: string;
}

// Primera foto aprobada (el póster primero) como portada de la tarjeta.
const COLUMNAS_TARJETA = `
  f.id_ficha, f.slug, f.nombre, f.resumen, f.ciclo, a.nombre AS area, f.es_historico,
  f.destacado, f.motivo_destacado, f.publicada_en,
  por.url AS portada_url, por.texto_alt AS portada_alt,
  COALESCE((SELECT array_agg(s.nombre ORDER BY s.nombre)
            FROM vitrina_ficha_tecnologias t JOIN skills s ON s.id_skill = t.id_skill
            WHERE t.id_ficha = f.id_ficha), '{}') AS tecnologias`;

const JOINS_TARJETA = `
  LEFT JOIN areas_interes a ON a.id_area = f.id_area
  LEFT JOIN projects p ON p.id_proyecto = f.id_proyecto
  LEFT JOIN users mu ON mu.id = p.id_mentor
  LEFT JOIN LATERAL (
    SELECT md.url, md.texto_alt FROM media md
    WHERE md.id_ficha = f.id_ficha AND md.estado = 'aprobada'
    ORDER BY (md.tipo = 'poster') DESC, md.created_at, md.id_media
    LIMIT 1
  ) por ON true`;

/** Escapa % y _ para usar el texto dentro de un LIKE. */
function escaparLike(texto: string): string {
  return texto.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export async function buscarFichasPublicadas(
  f: FiltrosBusquedaFichas,
): Promise<{ filas: FichaTarjetaRow[]; total: number }> {
  const condiciones = [`f.estado_publicacion = 'publicada'`];
  const valores: unknown[] = [];
  const param = (v: unknown): string => {
    valores.push(v);
    return `$${valores.length}`;
  };

  let rango = '0';
  if (f.q) {
    const consulta = `websearch_to_tsquery('spanish', vitrina_unaccent(${param(f.q)}))`;
    condiciones.push(`f.busqueda @@ ${consulta}`);
    rango = `ts_rank(f.busqueda, ${consulta})`;
  }
  if (f.ciclo) condiciones.push(`f.ciclo = ${param(f.ciclo)}`);
  if (f.area) condiciones.push(`f.id_area = ${param(f.area)}`);
  if (f.tecnologia) {
    condiciones.push(
      `EXISTS (SELECT 1 FROM vitrina_ficha_tecnologias t
               WHERE t.id_ficha = f.id_ficha AND t.id_skill = ${param(f.tecnologia)})`,
    );
  }
  if (f.mentor) {
    // El nombre del mentor solo es buscable si la ficha lo muestra.
    const patron = param(`%${escaparLike(f.mentor.toLowerCase())}%`);
    condiciones.push(
      `vitrina_unaccent(lower(
         CASE WHEN f.es_historico
              THEN CASE WHEN f.historico_con_nombres THEN f.mentor_texto END
              ELSE mu.nombre END
       )) LIKE vitrina_unaccent(${patron})`,
    );
  }
  if (f.evento) {
    condiciones.push(
      `EXISTS (SELECT 1 FROM evento_proyectos ep
               JOIN eventos e ON e.id_evento = ep.id_evento
               WHERE ep.id_ficha = f.id_ficha AND e.estado = 'publicado'
                 AND e.slug = ${param(f.evento)})`,
    );
  }
  if (f.destacados) condiciones.push(`f.destacado`);

  const where = `WHERE ${condiciones.join(' AND ')}`;
  const orden =
    f.orden === 'relevancia' && f.q
      ? `${rango} DESC, f.publicada_en DESC`
      : `f.publicada_en DESC NULLS LAST`;

  const total = await pool.query<{ total: number }>(
    `SELECT COUNT(*)::int AS total
     FROM vitrina_fichas f
     LEFT JOIN projects p ON p.id_proyecto = f.id_proyecto
     LEFT JOIN users mu ON mu.id = p.id_mentor
     ${where}`,
    valores,
  );
  const limite = param(f.limite);
  const desplazamiento = param(f.desplazamiento);
  const filas = await pool.query<FichaTarjetaRow>(
    `SELECT ${COLUMNAS_TARJETA}
     FROM vitrina_fichas f ${JOINS_TARJETA}
     ${where}
     ORDER BY ${orden}, f.id_ficha DESC
     LIMIT ${limite} OFFSET ${desplazamiento}`,
    valores,
  );
  return { filas: filas.rows, total: total.rows[0].total };
}

export async function obtenerFichaPublicadaPorSlug(slug: string): Promise<FichaPublicaRow | null> {
  const res = await pool.query<FichaPublicaRow>(
    `SELECT ${COLUMNAS_TARJETA},
            f.id_proyecto, f.problema, f.solucion, f.demo_url, f.repo_url, f.video_url,
            f.historico_con_nombres, f.integrantes_texto, f.mentor_texto,
            mu.nombre AS mentor_nombre, fo.codigo_folio
     FROM vitrina_fichas f ${JOINS_TARJETA}
     LEFT JOIN folios fo ON fo.id_proyecto = f.id_proyecto
     WHERE f.slug = $1 AND f.estado_publicacion = 'publicada'`,
    [slug],
  );
  return res.rows[0] ?? null;
}

export async function listarDestacadas(limite: number): Promise<FichaTarjetaRow[]> {
  const res = await pool.query<FichaTarjetaRow>(
    `SELECT ${COLUMNAS_TARJETA}
     FROM vitrina_fichas f ${JOINS_TARJETA}
     WHERE f.estado_publicacion = 'publicada' AND f.destacado
     ORDER BY f.publicada_en DESC NULLS LAST, f.id_ficha DESC
     LIMIT $1`,
    [limite],
  );
  return res.rows;
}

/** Nombres de los integrantes actuales del proyecto (solo el nombre). */
export async function nombresDeIntegrantes(idProyecto: number): Promise<string[]> {
  const res = await pool.query<{ nombre: string }>(
    `SELECT u.nombre FROM project_members pm
     JOIN users u ON u.codigo_cucei = pm.codigo_alumno
     WHERE pm.id_proyecto = $1
     ORDER BY pm.es_lider DESC, u.nombre`,
    [idProyecto],
  );
  return res.rows.map((r) => r.nombre);
}

/** Eventos publicados en los que se presentó la ficha. */
export async function eventosDeFicha(idFicha: number): Promise<EventoDeFichaRow[]> {
  const res = await pool.query<EventoDeFichaRow>(
    `SELECT e.slug, e.titulo, e.inicio, ep.horario, ep.sala
     FROM evento_proyectos ep
     JOIN eventos e ON e.id_evento = ep.id_evento
     WHERE ep.id_ficha = $1 AND e.estado = 'publicado'
     ORDER BY e.inicio DESC`,
    [idFicha],
  );
  return res.rows;
}

/** Opciones de los filtros: solo lo que aparece en fichas publicadas. */
export async function opcionesDeFiltros(): Promise<{
  areas: OpcionFiltroRow[];
  tecnologias: OpcionFiltroRow[];
  ciclos: string[];
}> {
  const [areas, tecnologias, ciclos] = await Promise.all([
    pool.query<OpcionFiltroRow>(
      `SELECT DISTINCT a.id_area AS id, a.nombre
       FROM vitrina_fichas f JOIN areas_interes a ON a.id_area = f.id_area
       WHERE f.estado_publicacion = 'publicada' ORDER BY a.nombre`,
    ),
    pool.query<OpcionFiltroRow>(
      `SELECT DISTINCT s.id_skill AS id, s.nombre
       FROM vitrina_fichas f
       JOIN vitrina_ficha_tecnologias t ON t.id_ficha = f.id_ficha
       JOIN skills s ON s.id_skill = t.id_skill
       WHERE f.estado_publicacion = 'publicada' ORDER BY s.nombre`,
    ),
    pool.query<{ ciclo: string }>(
      `SELECT DISTINCT ciclo FROM vitrina_fichas
       WHERE estado_publicacion = 'publicada' AND ciclo IS NOT NULL ORDER BY ciclo DESC`,
    ),
  ]);
  return {
    areas: areas.rows,
    tecnologias: tecnologias.rows,
    ciclos: ciclos.rows.map((r) => r.ciclo),
  };
}

// ─── Agenda de eventos ─────────────────────────────────────────────────────

/** Agenda pública: solo fichas publicadas. */
export async function agendaPublicaDeEvento(idEvento: number): Promise<AgendaPublicaRow[]> {
  const res = await pool.query<AgendaPublicaRow>(
    `SELECT f.slug, f.nombre, f.resumen, ep.horario, ep.sala
     FROM evento_proyectos ep
     JOIN vitrina_fichas f ON f.id_ficha = ep.id_ficha
     WHERE ep.id_evento = $1 AND f.estado_publicacion = 'publicada'
     ORDER BY ep.horario NULLS LAST, f.nombre`,
    [idEvento],
  );
  return res.rows;
}

/** Agenda completa para la coordinación (incluye fichas que dejaron de estar publicadas). */
export async function agendaAdminDeEvento(
  idEvento: number,
  db: Db = pool,
): Promise<AgendaAdminRow[]> {
  const res = await db.query<AgendaAdminRow>(
    `SELECT f.id_ficha, f.nombre, f.slug, f.estado_publicacion::text AS estado_publicacion,
            ep.horario, ep.sala
     FROM evento_proyectos ep
     JOIN vitrina_fichas f ON f.id_ficha = ep.id_ficha
     WHERE ep.id_evento = $1
     ORDER BY ep.horario NULLS LAST, f.nombre`,
    [idEvento],
  );
  return res.rows;
}

export interface EntradaAgendaRow {
  id_ficha: number;
  horario: Date | null;
  sala: string | null;
}

export async function reemplazarAgenda(
  idEvento: number,
  entradas: readonly EntradaAgendaRow[],
  client: pg.PoolClient,
): Promise<void> {
  await client.query(`DELETE FROM evento_proyectos WHERE id_evento = $1`, [idEvento]);
  for (const e of entradas) {
    await client.query(
      `INSERT INTO evento_proyectos (id_evento, id_ficha, horario, sala) VALUES ($1, $2, $3, $4)`,
      [idEvento, e.id_ficha, e.horario, e.sala],
    );
  }
}

/** Estados de las fichas pedidas, bloqueadas (para validar la agenda). */
export async function estadosDeFichas(
  ids: readonly number[],
  client: pg.PoolClient,
): Promise<Map<number, string>> {
  const res = await client.query<{ id_ficha: number; estado_publicacion: string }>(
    `SELECT id_ficha, estado_publicacion::text AS estado_publicacion
     FROM vitrina_fichas WHERE id_ficha = ANY($1::int[])
     FOR SHARE`,
    [ids],
  );
  return new Map(res.rows.map((r) => [r.id_ficha, r.estado_publicacion]));
}
