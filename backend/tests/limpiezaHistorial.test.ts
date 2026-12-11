// El helper que borra el historial de consentimientos de prueba apaga un
// trigger: tiene que negarse a correr fuera de una base de pruebas y, si algo
// falla, dejar el trigger encendido.
import { describe, it, expect, afterAll } from 'vitest';
import pool from '../src/config/db.js';
import {
  asegurarBaseDePrueba,
  borrarHistorialDePrueba,
  type ClienteSql,
} from './limpiezaHistorial.js';

const LOCAL = 'postgresql://siae_admin:x@localhost:5432/siae_modular';
const NEON =
  'postgresql://neondb_owner:x@ep-algo-123-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require';

/** Cliente falso que anota cada consulta. */
function clienteEspia(): ClienteSql & { consultas: string[] } {
  const consultas: string[] = [];
  return {
    consultas,
    query: async (sql: string) => {
      consultas.push(sql);
      return { rows: [] };
    },
  };
}

const opciones = (databaseUrl: string | undefined) => ({
  databaseUrl,
  prefijoCodigo: '99' as const,
  prefijoNombre: 'TEST-' as const,
  fichas: 'SELECT NULL::int',
});

async function estadoDelTrigger(): Promise<string> {
  const r = await pool.query<{ tgenabled: string }>(
    `SELECT tgenabled FROM pg_trigger WHERE tgname = 'consentimiento_eventos_sin_cambios'`,
  );
  return r.rows[0].tgenabled;
}

afterAll(async () => {
  await pool.end();
});

describe('Candado de la limpieza del historial', () => {
  it('se niega con NODE_ENV=production', () => {
    expect(() => asegurarBaseDePrueba(LOCAL, 'production')).toThrow(/NODE_ENV=production/);
  });

  it('se niega si el host es de Neon (aunque NODE_ENV sea test)', () => {
    expect(() => asegurarBaseDePrueba(NEON, 'test')).toThrow(/Neon/);
    expect(() => asegurarBaseDePrueba('postgres://u:p@EP-X.NEON.TECH/db', 'test')).toThrow(/Neon/);
  });

  it('se niega sin URL o con una URL ilegible', () => {
    expect(() => asegurarBaseDePrueba(undefined, 'test')).toThrow(/DATABASE_URL/);
    expect(() => asegurarBaseDePrueba('no es una url', 'test')).toThrow(/ilegible/);
  });

  it('acepta el Postgres local', () => {
    expect(() => asegurarBaseDePrueba(LOCAL, 'test')).not.toThrow();
  });

  it('contra Neon no manda ni una consulta: ni BEGIN, ni DISABLE, ni DELETE', async () => {
    const espia = clienteEspia();
    await expect(borrarHistorialDePrueba(espia, opciones(NEON))).rejects.toThrow(/Neon/);
    expect(espia.consultas).toEqual([]);
  });

  it('en local: DISABLE, DELETE y ENABLE van dentro de una sola transacción', async () => {
    const espia = clienteEspia();
    await borrarHistorialDePrueba(espia, opciones(LOCAL));
    expect(espia.consultas[0]).toBe('BEGIN');
    expect(espia.consultas[1]).toMatch(/DISABLE TRIGGER consentimiento_eventos_sin_cambios/);
    expect(espia.consultas[2]).toMatch(/DELETE FROM consentimiento_eventos/);
    expect(espia.consultas[3]).toMatch(/ENABLE TRIGGER consentimiento_eventos_sin_cambios/);
    expect(espia.consultas[4]).toBe('COMMIT');
  });

  it('si el DELETE falla, el ROLLBACK deja el trigger encendido', async () => {
    const conexion = await pool.connect();
    try {
      await expect(
        borrarHistorialDePrueba(conexion, {
          ...opciones(process.env.DATABASE_URL),
          fichas: 'SELECT columna_que_no_existe FROM vitrina_fichas',
        }),
      ).rejects.toThrow();
    } finally {
      conexion.release();
    }
    // 'O' = trigger habilitado (origin); 'D' sería deshabilitado.
    expect(await estadoDelTrigger()).toBe('O');
  });
});
