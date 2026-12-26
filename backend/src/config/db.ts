import pg from 'pg';
import 'dotenv/config';

const { Pool } = pg;

// Postgres gestionado (Neon) exige TLS; el de docker-compose en local no lo
// tiene configurado. Se decide por el host en vez de confiar en que pg
// interprete el sslmode de la cadena, que varia entre versiones.
const urlDb = process.env.DATABASE_URL ?? '';
const esLocal = /@(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(urlDb);

// Tope de espera por una conexion (libre del pool o nueva). Sin el, pg espera
// para siempre: si el pool se agota, las peticiones se quedan colgadas. Al
// vencer, pg lanza un error que el manejador global responde como 500 generico.
export const ESPERA_CONEXION_MS = 10_000;

const pool = new Pool({
  connectionString: urlDb,
  ssl: esLocal ? undefined : { rejectUnauthorized: true },
  connectionTimeoutMillis: ESPERA_CONEXION_MS,
});

pool.on('error', (err) => {
  console.error('[DB] Unexpected error on idle client', err);
  process.exit(-1);
});

/**
 * Ejecuta una función dentro de una transacción.
 * Hace ROLLBACK automático en caso de error y libera el cliente.
 * Dentro de `fn` (aquí y en withSnapshot) toda consulta usa `client`, nunca
 * `pool`: pedir una segunda conexión con la primera apartada bloquea el pool
 * cuando hay muchas peticiones a la vez, y lee fuera de la transacción.
 */
export async function withTransaction<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Lecturas que deben ver una sola foto de la base (REPEATABLE READ, solo
 * lectura): p. ej. el contenido de la ficha que se muestra y la referencia
 * que lo identifica salen del mismo instante, aunque alguien guarde en medio.
 */
export async function withSnapshot<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export default pool;
