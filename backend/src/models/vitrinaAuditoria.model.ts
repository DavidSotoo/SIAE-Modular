import type pg from 'pg';
import pool from '../config/db.js';

/** Crecera en las fases 2 y 3 (ficha, votacion), igual que el enum en SQL. */
export type EntidadAuditoria = 'evento' | 'media';

export interface RegistroAuditoria {
  id_auditoria: number;
  entidad: EntidadAuditoria;
  id_entidad: number;
  estado_anterior: string | null;
  estado_nuevo: string;
  id_usuario_accion: number | null;
  fecha: string;
  comentario: string | null;
}

export interface NuevaAuditoria {
  entidad: EntidadAuditoria;
  idEntidad: number;
  estadoAnterior: string | null;
  estadoNuevo: string;
  /** null cuando actua alguien sin sesion (p. ej. una solicitud de retiro). */
  idUsuario: number | null;
  comentario?: string | null;
}

export async function insertarAuditoria(a: NuevaAuditoria, client?: pg.PoolClient): Promise<void> {
  const db = client ?? pool;
  await db.query(
    `INSERT INTO vitrina_auditoria
       (entidad, id_entidad, estado_anterior, estado_nuevo, id_usuario_accion, comentario)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [a.entidad, a.idEntidad, a.estadoAnterior, a.estadoNuevo, a.idUsuario, a.comentario ?? null],
  );
}

export async function historialDe(
  entidad: EntidadAuditoria,
  idEntidad: number,
): Promise<RegistroAuditoria[]> {
  const res = await pool.query<RegistroAuditoria>(
    `SELECT * FROM vitrina_auditoria
     WHERE entidad = $1 AND id_entidad = $2
     ORDER BY fecha DESC, id_auditoria DESC`,
    [entidad, idEntidad],
  );
  return res.rows;
}
