import pg from 'pg';
import pool from '../config/db.js';
import type { TipoNotificacion } from '../config/notificaciones.js';

type Db = pg.Pool | pg.PoolClient;

// ─── Tipos ─────────────────────────────────────────────────────────────────

export interface NuevaNotificacion {
  id_usuario: number;
  tipo: TipoNotificacion;
  titulo: string;
  cuerpo: string;
  enlace: string;
  llave: string;
}

export interface NotificacionFila {
  id: number;
  tipo: TipoNotificacion;
  titulo: string;
  cuerpo: string;
  enlace: string;
  leida_en: string | null;
  creada_en: string;
}

export interface ProyectoParaAviso {
  titulo: string;
  id_mentor: number | null;
}

// ─── Destinatarios (los calcula solo el backend) ───────────────────────────

export async function findProyectoParaAviso(
  db: Db,
  id_proyecto: number,
): Promise<ProyectoParaAviso | null> {
  const res = await db.query<ProyectoParaAviso>(
    `SELECT titulo, id_mentor FROM projects WHERE id_proyecto = $1`,
    [id_proyecto],
  );
  return res.rows[0] ?? null;
}

/** Ids de usuario de los integrantes del proyecto (project_members → users). */
export async function findIdsIntegrantes(db: Db, id_proyecto: number): Promise<number[]> {
  const res = await db.query<{ id: number }>(
    `SELECT u.id
     FROM project_members pm
     JOIN users u ON u.codigo_cucei = pm.codigo_alumno
     WHERE pm.id_proyecto = $1
     ORDER BY u.id`,
    [id_proyecto],
  );
  return res.rows.map((r) => r.id);
}

/** Ids de las cuentas cuyo correo está en ADMIN_EMAILS (ya en minúsculas). */
export async function findIdsPorCorreos(db: Db, correos: string[]): Promise<number[]> {
  if (correos.length === 0) return [];
  const res = await db.query<{ id: number }>(
    `SELECT id FROM users WHERE lower(email) = ANY($1::text[]) ORDER BY id`,
    [correos],
  );
  return res.rows.map((r) => r.id);
}

// ─── Alta de avisos (dentro de la transacción del service) ────────────────

/**
 * Inserta el aviso si su llave no existe. Devuelve el id, o null si ya
 * existía (el mismo evento no genera dos avisos para la misma persona).
 */
export async function insertNotificacion(
  client: pg.PoolClient,
  n: NuevaNotificacion,
): Promise<number | null> {
  const res = await client.query<{ id: number }>(
    `INSERT INTO notificaciones (id_usuario, tipo, titulo, cuerpo, enlace, llave)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (llave) DO NOTHING
     RETURNING id`,
    [n.id_usuario, n.tipo, n.titulo, n.cuerpo, n.enlace, n.llave],
  );
  return res.rows[0]?.id ?? null;
}

/**
 * Crea la fila de la bandeja de salida. Queda 'omitido' si el usuario apagó
 * ese tipo de correo (sin fila de preferencia = activo) o no tiene dirección;
 * si no, 'pendiente'. La dirección no se copia: se lee al enviar.
 */
export async function insertCorreoSalida(
  client: pg.PoolClient,
  id_notificacion: number,
  id_usuario: number,
  tipo: TipoNotificacion,
): Promise<{ id: number; estado: 'pendiente' | 'omitido' }> {
  const res = await client.query<{ id: number; estado: 'pendiente' | 'omitido' }>(
    `INSERT INTO correos_salida (id_notificacion, id_usuario, estado, ultimo_error)
     SELECT $1, u.id,
            CASE WHEN p.correo = false OR u.email IS NULL THEN 'omitido' ELSE 'pendiente' END::estado_correo,
            CASE WHEN p.correo = false THEN 'preferencia_apagada'
                 WHEN u.email IS NULL THEN 'sin_direccion' END
     FROM users u
     LEFT JOIN preferencias_notificacion p ON p.id_usuario = u.id AND p.tipo = $3
     WHERE u.id = $2
     RETURNING id, estado`,
    [id_notificacion, id_usuario, tipo],
  );
  return res.rows[0];
}

// ─── Campana (solo avisos del usuario de la sesión) ───────────────────────

export async function findUltimasNotificaciones(
  id_usuario: number,
  limite: number,
): Promise<NotificacionFila[]> {
  const res = await pool.query<NotificacionFila>(
    `SELECT id, tipo, titulo, cuerpo, enlace, leida_en, creada_en
     FROM notificaciones
     WHERE id_usuario = $1
     ORDER BY creada_en DESC, id DESC
     LIMIT $2`,
    [id_usuario, limite],
  );
  return res.rows;
}

export async function countNoLeidas(id_usuario: number): Promise<number> {
  const res = await pool.query<{ total: number }>(
    `SELECT count(*)::int AS total FROM notificaciones WHERE id_usuario = $1 AND leida_en IS NULL`,
    [id_usuario],
  );
  return res.rows[0].total;
}

/** Marca un aviso propio como leído. false si no existe o es de otra persona. */
export async function marcarLeida(id: number, id_usuario: number): Promise<boolean> {
  const res = await pool.query(
    `UPDATE notificaciones SET leida_en = COALESCE(leida_en, now())
     WHERE id = $1 AND id_usuario = $2`,
    [id, id_usuario],
  );
  return (res.rowCount ?? 0) > 0;
}

export async function marcarTodasLeidas(id_usuario: number): Promise<number> {
  const res = await pool.query(
    `UPDATE notificaciones SET leida_en = now() WHERE id_usuario = $1 AND leida_en IS NULL`,
    [id_usuario],
  );
  return res.rowCount ?? 0;
}

// ─── Preferencias ──────────────────────────────────────────────────────────

export async function findPreferencias(
  id_usuario: number,
): Promise<{ tipo: TipoNotificacion; correo: boolean }[]> {
  const res = await pool.query<{ tipo: TipoNotificacion; correo: boolean }>(
    `SELECT tipo, correo FROM preferencias_notificacion WHERE id_usuario = $1`,
    [id_usuario],
  );
  return res.rows;
}

export async function upsertPreferencia(
  id_usuario: number,
  tipo: TipoNotificacion,
  correo: boolean,
): Promise<void> {
  await pool.query(
    `INSERT INTO preferencias_notificacion (id_usuario, tipo, correo)
     VALUES ($1, $2, $3)
     ON CONFLICT (id_usuario, tipo) DO UPDATE SET correo = EXCLUDED.correo`,
    [id_usuario, tipo, correo],
  );
}

// ─── Limpieza (job diario) ─────────────────────────────────────────────────

/** Borra los avisos leídos hace más de `dias` días (sus correos se van en cascada). */
export async function deleteLeidasAntiguas(dias: number): Promise<number> {
  const res = await pool.query(
    `DELETE FROM notificaciones WHERE leida_en IS NOT NULL AND leida_en < now() - make_interval(days => $1)`,
    [dias],
  );
  return res.rowCount ?? 0;
}
