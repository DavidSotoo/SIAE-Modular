// Limpieza del historial de consentimientos de PRUEBA.
//
// consentimiento_eventos es solo de inserción: un trigger impide UPDATE,
// DELETE y TRUNCATE. Las pruebas (backend y e2e) necesitan borrar lo que ellas
// mismas sembraron, así que este helper apaga el trigger de filas, borra y lo
// vuelve a encender, todo en UNA transacción: si algo falla, el ROLLBACK deja
// el trigger encendido, y ninguna otra sesión lo ve apagado (el ALTER TABLE
// bloquea la tabla hasta el COMMIT).
//
// Vive solo en backend/tests (e2e lo importa desde aquí). Nada en src/ puede
// apagar el trigger. Se niega a correr en producción o contra Neon.

/** Lo mínimo que se necesita de un pg.Client o pg.PoolClient. */
export interface ClienteSql {
  query(sql: string, params?: unknown[]): Promise<unknown>;
}

/**
 * Lanza si la base no es de pruebas: NODE_ENV=production, una URL vacía o
 * ilegible, o un host de Neon.
 */
export function asegurarBaseDePrueba(
  databaseUrl: string | undefined,
  nodeEnv: string | undefined = process.env.NODE_ENV,
): void {
  if (nodeEnv === 'production') {
    throw new Error('Limpieza del historial de consentimientos bloqueada: NODE_ENV=production.');
  }
  if (!databaseUrl) {
    throw new Error('Limpieza del historial de consentimientos bloqueada: no hay DATABASE_URL.');
  }
  let host: string;
  try {
    host = new URL(databaseUrl).hostname.toLowerCase();
  } catch {
    throw new Error('Limpieza del historial de consentimientos bloqueada: DATABASE_URL ilegible.');
  }
  if (host.includes('neon.tech')) {
    throw new Error(
      `Limpieza del historial de consentimientos bloqueada: ${host} es una base de Neon.`,
    );
  }
}

export interface OpcionesLimpiezaHistorial {
  /** URL a la que apunta el cliente; se valida con asegurarBaseDePrueba. */
  databaseUrl: string | undefined;
  /** Prefijo de los usuarios de prueba: 99 (backend y seeds) o 98 (e2e). */
  prefijoCodigo: '99' | '98';
  /** Prefijo de nombres de prueba: TEST- o E2E-. */
  prefijoNombre: 'TEST-' | 'E2E-';
  /** Subconsulta SQL (sin parámetros) con los id_ficha de prueba. */
  fichas: string;
}

/**
 * Borra los eventos del historial de las fichas de prueba y de los usuarios
 * de prueba. El cliente debe ser una conexión dedicada (no un Pool): la
 * transacción usa BEGIN/COMMIT sobre ella.
 */
export async function borrarHistorialDePrueba(
  db: ClienteSql,
  op: OpcionesLimpiezaHistorial,
): Promise<void> {
  asegurarBaseDePrueba(op.databaseUrl);
  const usuarios = `SELECT id FROM users
    WHERE codigo_cucei LIKE '${op.prefijoCodigo}%' OR nombre LIKE '${op.prefijoNombre}%'`;
  await db.query('BEGIN');
  try {
    await db.query(
      'ALTER TABLE consentimiento_eventos DISABLE TRIGGER consentimiento_eventos_sin_cambios',
    );
    await db.query(
      `DELETE FROM consentimiento_eventos
       WHERE id_ficha IN (${op.fichas}) OR id_usuario IN (${usuarios})`,
    );
    await db.query(
      'ALTER TABLE consentimiento_eventos ENABLE TRIGGER consentimiento_eventos_sin_cambios',
    );
    await db.query('COMMIT');
  } catch (err) {
    await db.query('ROLLBACK');
    throw err;
  }
}
