// Restos de la antigua solicitud publica de retiro de fotos (se quito con la
// aprobacion por mayoria). La tabla retiro_solicitudes sigue en la base sin
// uso; solo se borran las filas que queden, que traen el hash de una IP.
import pool from '../config/db.js';

/** Borra las solicitudes de mas de `horas`. */
export async function borrarSolicitudesViejas(horas: number): Promise<number> {
  const res = await pool.query(
    `DELETE FROM retiro_solicitudes WHERE fecha < now() - make_interval(hours => $1)`,
    [horas],
  );
  return res.rowCount ?? 0;
}
