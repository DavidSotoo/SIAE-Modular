// Agotamiento del pool: GET mi-ficha usa una sola conexión por petición, y
// esperar una conexión tiene un tope que responde un error genérico.
import type pg from 'pg';
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import request from 'supertest';
import app from '../src/app.js';
import pool, { ESPERA_CONEXION_MS } from '../src/config/db.js';
import { guardarMiFicha, obtenerMiFicha } from '../src/services/ficha.service.js';
import {
  CODES,
  auth,
  cerrarPool,
  crearProyecto,
  fichaCompleta,
  limpiarDatosDePrueba,
  sembrarUsuarios,
  tokenFor,
} from './helpers.js';

let ids: Record<string, number>;

beforeEach(async () => {
  ({ ids } = await sembrarUsuarios());
  await crearProyecto('TEST-Equipo pool', [CODES.A1, CODES.A2], ids[CODES.M1]);
  await guardarMiFicha(ids[CODES.A1], await fichaCompleta());
});

afterEach(() => {
  pool.options.connectionTimeoutMillis = ESPERA_CONEXION_MS;
  vi.restoreAllMocks();
});

afterAll(async () => {
  await limpiarDatosDePrueba();
  await cerrarPool();
});

describe('Pool de conexiones', () => {
  it('25 lecturas simultáneas de mi ficha (con área) terminan bien', async () => {
    const simultaneas = 25;
    // Más peticiones que conexiones: si cada una pidiera dos, se bloquearían.
    expect(simultaneas).toBeGreaterThan(pool.options.max);
    const vistas = await Promise.all(
      Array.from({ length: simultaneas }, () => obtenerMiFicha(ids[CODES.A1])),
    );
    expect(vistas.map((v) => v.ficha?.area)).toEqual(
      Array(simultaneas).fill('Desarrollo Tecnológico'),
    );
  });

  it('con el pool agotado responde 500 genérico en español y luego se recupera', async () => {
    expect(ESPERA_CONEXION_MS).toBe(10_000);
    expect(pool.options.connectionTimeoutMillis).toBe(ESPERA_CONEXION_MS);
    // El pool lee este valor en cada connect: se acorta para no esperar 10 s.
    pool.options.connectionTimeoutMillis = 300;
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const token = tokenFor(ids[CODES.A1], CODES.A1, 'alumno');
    const miFicha = () =>
      request(app)
        .get('/api/vitrina/mi-ficha')
        .set(...auth(token));

    const apartadas: pg.PoolClient[] = [];
    try {
      for (let i = 0; i < pool.options.max; i++) apartadas.push(await pool.connect());
      // Una ruta que aparta conexión (withSnapshot) y otra que usa pool.query.
      for (const res of [await miFicha(), await request(app).get('/api/public/fichas/filtros')]) {
        expect(res.status).toBe(500);
        expect(res.body).toEqual({ error: 'Error interno del servidor' });
      }
    } finally {
      for (const c of apartadas) c.release();
    }
    // El detalle queda solo en el log del servidor.
    expect(log).toHaveBeenCalledTimes(2);
    expect(String(log.mock.calls[0][1])).toContain('timeout exceeded when trying to connect');

    expect((await miFicha()).status).toBe(200);
  });
});
