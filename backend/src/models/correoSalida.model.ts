// Bandeja de salida de correos. Cada fila pasa por:
//   pendiente → enviando → enviado | pendiente (reintento) | fallido
//   (u 'omitido' desde el alta, por preferencia o sin dirección)
// Tomar filas es un solo UPDATE con FOR UPDATE SKIP LOCKED: el envío
// inmediato y el proceso programado nunca toman la misma fila.
import type pg from 'pg';
import pool from '../config/db.js';
import type { TipoNotificacion } from '../config/notificaciones.js';

export interface CorreoTomado {
  id: number;
  intentos: number;
  tipo: TipoNotificacion;
  titulo: string;
  cuerpo: string;
  enlace: string;
  /** Se lee de users en el momento; puede ser NULL. Nunca se registra. */
  email: string | null;
  nombre: string;
}

/**
 * Toma hasta `limite` filas pendientes cuyo turno llegó (o solo las de `ids`
 * si se pasan) y las marca 'enviando'. Devuelve lo necesario para enviarlas.
 * Nunca toma una creada hace más de `diasVigencia` días: esas son avisos
 * vencidos (las marca omitirVencidos).
 */
export async function tomarPendientes(
  limite: number,
  diasVigencia: number,
  ids?: number[],
): Promise<CorreoTomado[]> {
  const res = await pool.query<CorreoTomado & { siguiente_intento_en: Date }>(
    `WITH tomadas AS (
       SELECT id FROM correos_salida
       WHERE estado = 'pendiente'
         AND siguiente_intento_en <= now()
         AND creado_en >= now() - make_interval(days => $3)
         AND ($2::int[] IS NULL OR id = ANY($2::int[]))
       ORDER BY siguiente_intento_en, id
       LIMIT $1
       FOR UPDATE SKIP LOCKED
     )
     UPDATE correos_salida c
     SET estado = 'enviando', tomado_en = now()
     FROM tomadas t, notificaciones n, users u
     WHERE c.id = t.id AND n.id = c.id_notificacion AND u.id = c.id_usuario
     RETURNING c.id, c.intentos, c.siguiente_intento_en, n.tipo, n.titulo, n.cuerpo, n.enlace, u.email, u.nombre`,
    [limite, ids ?? null, diasVigencia],
  );
  // RETURNING no garantiza orden: se envían primero las que llevan más esperando.
  return res.rows
    .sort(
      (a, b) => a.siguiente_intento_en.getTime() - b.siguiente_intento_en.getTime() || a.id - b.id,
    )
    .map(({ siguiente_intento_en: _orden, ...resto }) => resto);
}

export async function marcarEnviado(id: number, idProveedor: string): Promise<void> {
  await pool.query(
    `UPDATE correos_salida
     SET estado = 'enviado', enviado_en = now(), id_proveedor = $2, tomado_en = NULL
     WHERE id = $1 AND estado = 'enviando'`,
    [id, idProveedor.slice(0, 200)],
  );
}

/** Falla que cuenta como intento: vuelve a 'pendiente' con espera, o 'fallido'. */
export async function registrarFalla(
  id: number,
  intentos: number,
  fallido: boolean,
  esperaMinutos: number,
  codigo: string,
): Promise<void> {
  await pool.query(
    `UPDATE correos_salida
     SET estado = $3::estado_correo, intentos = $2,
         siguiente_intento_en = now() + make_interval(mins => $4),
         ultimo_error = $5, tomado_en = NULL
     WHERE id = $1 AND estado = 'enviando'`,
    [id, intentos, fallido ? 'fallido' : 'pendiente', esperaMinutos, codigo.slice(0, 500)],
  );
}

/** Cuota agotada: vuelve a 'pendiente' en `horas` sin contar intento. */
export async function posponerPorCuota(id: number, horas: number, codigo: string): Promise<void> {
  await pool.query(
    `UPDATE correos_salida
     SET estado = 'pendiente', siguiente_intento_en = now() + make_interval(hours => $2),
         ultimo_error = $3, tomado_en = NULL
     WHERE id = $1 AND estado = 'enviando'`,
    [id, horas, codigo.slice(0, 500)],
  );
}

/** Devuelve a 'pendiente' sin cambiar nada más (filas tomadas que no se alcanzaron a enviar). */
export async function liberar(ids: number[]): Promise<void> {
  if (ids.length === 0) return;
  await pool.query(
    `UPDATE correos_salida SET estado = 'pendiente', tomado_en = NULL
     WHERE id = ANY($1::int[]) AND estado = 'enviando'`,
    [ids],
  );
}

export async function marcarOmitido(id: number, motivo: string): Promise<void> {
  await pool.query(
    `UPDATE correos_salida SET estado = 'omitido', ultimo_error = $2, tomado_en = NULL
     WHERE id = $1 AND estado = 'enviando'`,
    [id, motivo],
  );
}

/**
 * Filas que se quedaron en 'enviando' más de `minutos` (la función murió a
 * medio envío): cuentan un intento y vuelven a 'pendiente', o 'fallido' si
 * era el último. Devuelve cuántas se recuperaron.
 */
export async function recuperarAtoradas(minutos: number, maxIntentos: number): Promise<number> {
  const res = await pool.query(
    `UPDATE correos_salida
     SET intentos = intentos + 1,
         estado = CASE WHEN intentos + 1 >= $2 THEN 'fallido' ELSE 'pendiente' END::estado_correo,
         siguiente_intento_en = now(),
         ultimo_error = 'atorado_en_enviando',
         tomado_en = NULL
     WHERE estado = 'enviando' AND tomado_en < now() - make_interval(mins => $1)`,
    [minutos, maxIntentos],
  );
  return res.rowCount ?? 0;
}

/** Borra los correos enviados, fallidos u omitidos de hace más de `dias` días. */
export async function deleteTerminadosAntiguos(dias: number): Promise<number> {
  const res = await pool.query(
    `DELETE FROM correos_salida
     WHERE estado IN ('enviado', 'fallido', 'omitido')
       AND COALESCE(enviado_en, creado_en) < now() - make_interval(days => $1)`,
    [dias],
  );
  return res.rowCount ?? 0;
}

/**
 * Correos atrasados: los 'pendiente' creados hace más de `dias` días pasan a
 * 'omitido' (motivo "vencido") y ya no se envían. No depende del proveedor:
 * así, cuando se configure, no salen avisos de hace semanas. El aviso de la
 * app no cambia.
 */
export async function omitirVencidos(dias: number): Promise<number> {
  const res = await pool.query(
    `UPDATE correos_salida
     SET estado = 'omitido', ultimo_error = 'vencido'
     WHERE estado = 'pendiente' AND creado_en < now() - make_interval(days => $1)`,
    [dias],
  );
  return res.rowCount ?? 0;
}

/**
 * Correos que ya no corresponden (p. ej. "tu ficha está publicada" cuando
 * alguien la regresó a borrador): los 'pendiente' cuyo aviso tiene una llave
 * que coincide con algún patrón LIKE pasan a 'omitido' (motivo "superado").
 * Va en la transacción del cambio. Nunca toca filas en 'enviando' (ya
 * salieron hacia el proveedor) ni el aviso de la app. Los patrones los arma
 * notificacion.service con los "_" y "%" ya escapados.
 */
export async function omitirSuperados(client: pg.PoolClient, patrones: string[]): Promise<number> {
  if (patrones.length === 0) return 0;
  const res = await client.query(
    `UPDATE correos_salida c
     SET estado = 'omitido', ultimo_error = 'superado'
     FROM notificaciones n
     WHERE n.id = c.id_notificacion
       AND c.estado = 'pendiente'
       AND n.llave LIKE ANY($1::text[])`,
    [patrones],
  );
  return res.rowCount ?? 0;
}
