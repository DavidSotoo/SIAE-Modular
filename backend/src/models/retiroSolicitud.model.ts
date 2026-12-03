// Registro de solicitudes de retiro, solo para hacer cumplir los limites en
// Postgres (el backend corre en funciones sin servidor: un contador en memoria
// no se comparte entre instancias). Nunca se guarda la IP, solo su hash.
import type pg from 'pg';
import pool from '../config/db.js';

/**
 * Serializa las solicitudes de una misma IP dentro de la transaccion, para
 * que dos peticiones simultaneas no lean el mismo conteo y pasen las dos.
 */
export async function bloquearIp(ipHash: string, client: pg.PoolClient): Promise<void> {
  await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`retiro:${ipHash}`]);
}

/** Solicitudes de esta IP en los ultimos `minutos`. */
export async function contarSolicitudesDeIp(
  ipHash: string,
  minutos: number,
  client: pg.PoolClient,
): Promise<number> {
  const res = await client.query<{ total: number }>(
    `SELECT COUNT(*)::int AS total FROM retiro_solicitudes
     WHERE ip_hash = $1 AND fecha > now() - make_interval(mins => $2)`,
    [ipHash, minutos],
  );
  return res.rows[0].total;
}

/**
 * Solicitudes sobre fotos visibles de este evento en los ultimos `minutos`,
 * entre todas las IPs. Se llama con la fila del evento bloqueada.
 */
export async function contarSolicitudesDeEvento(
  idEvento: number,
  minutos: number,
  client: pg.PoolClient,
): Promise<number> {
  const res = await client.query<{ total: number }>(
    `SELECT COUNT(*)::int AS total FROM retiro_solicitudes
     WHERE id_evento = $1 AND fecha > now() - make_interval(mins => $2)`,
    [idEvento, minutos],
  );
  return res.rows[0].total;
}

export async function insertarSolicitud(
  ipHash: string,
  idMedia: number,
  idEvento: number | null,
  client: pg.PoolClient,
): Promise<void> {
  await client.query(
    `INSERT INTO retiro_solicitudes (ip_hash, id_media, id_evento) VALUES ($1, $2, $3)`,
    [ipHash, idMedia, idEvento],
  );
}

/** Borra las solicitudes de mas de `horas` (ya no cuentan para ningun limite). */
export async function borrarSolicitudesViejas(horas: number): Promise<number> {
  const res = await pool.query(
    `DELETE FROM retiro_solicitudes WHERE fecha < now() - make_interval(hours => $1)`,
    [horas],
  );
  return res.rowCount ?? 0;
}
