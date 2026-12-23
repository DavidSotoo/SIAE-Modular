import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import request from 'supertest';
import app from '../src/app.js';
import pool, { withTransaction } from '../src/config/db.js';
import { insertNotificacion } from '../src/models/notificacion.model.js';
import { TIPOS_CON_CORREO, TIPOS_SOLO_APP } from '../src/config/notificaciones.js';
import { CODES, tokenFor, sembrarUsuarios, limpiarDatosDePrueba, cerrarPool } from './helpers.js';

let n = 0;
async function crearAviso(id_usuario: number, titulo = 'TEST aviso'): Promise<number> {
  n += 1;
  const id = await withTransaction((client) =>
    insertNotificacion(client, {
      id_usuario,
      tipo: 'protocolo_correccion',
      titulo: `${titulo} ${n}`,
      cuerpo: 'TEST cuerpo',
      enlace: '#/proyecto',
      llave: `TEST-rutas-${Date.now()}-${n}`,
    }),
  );
  return id!;
}

// Las dos suites comparten la base: se limpia y se cierra al final del archivo.
afterAll(async () => {
  await limpiarDatosDePrueba();
  await cerrarPool();
});

describe('API de notificaciones (solo avisos del usuario de la sesión)', () => {
  let ids: Record<string, number>;
  let a1: string;
  let a2: string;
  let deA2: number;

  beforeAll(async () => {
    ids = (await sembrarUsuarios()).ids;
    a1 = tokenFor(ids[CODES.A1], CODES.A1, 'alumno');
    a2 = tokenFor(ids[CODES.A2], CODES.A2, 'alumno');
    for (let i = 0; i < 22; i++) await crearAviso(ids[CODES.A1]);
    deA2 = await crearAviso(ids[CODES.A2], 'TEST ajeno');
  });

  it('sin sesión: 401', async () => {
    expect((await request(app).get('/api/notificaciones')).status).toBe(401);
    expect((await request(app).post('/api/notificaciones/leer-todas')).status).toBe(401);
    expect((await request(app).patch(`/api/notificaciones/${deA2}/leida`)).status).toBe(401);
    expect((await request(app).get('/api/notificaciones/preferencias')).status).toBe(401);
  });

  it('GET devuelve los últimos 20 avisos propios y el contador de no leídos', async () => {
    const res = await request(app).get('/api/notificaciones').set('Authorization', `Bearer ${a1}`);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.avisos).toHaveLength(20);
    expect(res.body.no_leidas).toBe(22);
    expect(res.body.avisos.some((a: { id: number }) => a.id === deA2)).toBe(false);
    // Más recientes primero.
    const fechas = res.body.avisos.map((a: { creada_en: string }) => Date.parse(a.creada_en));
    expect([...fechas].sort((x, y) => y - x)).toEqual(fechas);
    expect(Object.keys(res.body.avisos[0]).sort()).toEqual(
      ['creada_en', 'cuerpo', 'enlace', 'id', 'leida', 'tipo', 'titulo'].sort(),
    );
  });

  it('PATCH marca un aviso propio como leído', async () => {
    const id = await crearAviso(ids[CODES.A1]);
    const res = await request(app)
      .patch(`/api/notificaciones/${id}/leida`)
      .set('Authorization', `Bearer ${a1}`);
    expect(res.status).toBe(204);
    const lista = await request(app)
      .get('/api/notificaciones')
      .set('Authorization', `Bearer ${a1}`);
    expect(lista.body.no_leidas).toBe(22);
    expect(lista.body.avisos.find((a: { id: number }) => a.id === id).leida).toBe(true);
  });

  it('PATCH de un aviso ajeno da 404 y no lo toca', async () => {
    const res = await request(app)
      .patch(`/api/notificaciones/${deA2}/leida`)
      .set('Authorization', `Bearer ${a1}`);
    expect(res.status).toBe(404);
    const { rows } = await pool.query(`SELECT leida_en FROM notificaciones WHERE id = $1`, [deA2]);
    expect(rows[0].leida_en).toBeNull();
  });

  it('PATCH de un id inexistente da 404 y uno inválido 400', async () => {
    const r1 = await request(app)
      .patch('/api/notificaciones/2147483000/leida')
      .set('Authorization', `Bearer ${a1}`);
    expect(r1.status).toBe(404);
    const r2 = await request(app)
      .patch('/api/notificaciones/abc/leida')
      .set('Authorization', `Bearer ${a1}`);
    expect(r2.status).toBe(400);
  });

  it('POST leer-todas solo marca los avisos propios', async () => {
    const res = await request(app)
      .post('/api/notificaciones/leer-todas')
      .set('Authorization', `Bearer ${a1}`);
    expect(res.status).toBe(200);
    expect(res.body.actualizadas).toBe(22);
    const propia = await request(app)
      .get('/api/notificaciones')
      .set('Authorization', `Bearer ${a1}`);
    expect(propia.body.no_leidas).toBe(0);
    const ajena = await request(app)
      .get('/api/notificaciones')
      .set('Authorization', `Bearer ${a2}`);
    expect(ajena.body.no_leidas).toBe(1);
  });

  describe('preferencias de correo', () => {
    it('sin filas: los 11 tipos con correo, todos activos, y ninguno solo de app', async () => {
      const res = await request(app)
        .get('/api/notificaciones/preferencias')
        .set('Authorization', `Bearer ${a1}`);
      expect(res.status).toBe(200);
      expect(res.body.preferencias).toEqual(
        TIPOS_CON_CORREO.map((tipo) => ({ tipo, correo: true })),
      );
      expect(res.body.preferencias).toHaveLength(11);
      const tipos = res.body.preferencias.map((p: { tipo: string }) => p.tipo);
      for (const soloApp of TIPOS_SOLO_APP) expect(tipos).not.toContain(soloApp);
    });

    it('PUT apaga un tipo solo para el usuario de la sesión', async () => {
      const res = await request(app)
        .put('/api/notificaciones/preferencias/protocolo_correccion')
        .set('Authorization', `Bearer ${a1}`)
        .send({ correo: false });
      expect(res.status).toBe(200);
      const propia = await request(app)
        .get('/api/notificaciones/preferencias')
        .set('Authorization', `Bearer ${a1}`);
      expect(
        propia.body.preferencias.find((p: { tipo: string }) => p.tipo === 'protocolo_correccion')
          .correo,
      ).toBe(false);
      const ajena = await request(app)
        .get('/api/notificaciones/preferencias')
        .set('Authorization', `Bearer ${a2}`);
      expect(ajena.body.preferencias.every((p: { correo: boolean }) => p.correo)).toBe(true);
      // Se puede volver a encender.
      await request(app)
        .put('/api/notificaciones/preferencias/protocolo_correccion')
        .set('Authorization', `Bearer ${a1}`)
        .send({ correo: true });
    });

    it('PUT rechaza tipos solo de app, tipos inexistentes y cuerpos inválidos', async () => {
      const casos: [string, unknown][] = [
        ['ficha_revocada', { correo: false }],
        ['foto_por_moderar', { correo: false }],
        ['no_existe', { correo: false }],
        ['protocolo_validado', { correo: 'no' }],
        ['protocolo_validado', { correo: false, id_usuario: ids[CODES.A2] }],
        ['protocolo_validado', {}],
      ];
      for (const [tipo, cuerpo] of casos) {
        const res = await request(app)
          .put(`/api/notificaciones/preferencias/${tipo}`)
          .set('Authorization', `Bearer ${a1}`)
          .send(cuerpo as object);
        expect(res.status, `${tipo} ${JSON.stringify(cuerpo)}`).toBe(400);
      }
    });

    it('un tipo solo de app responde 400 con el motivo en español', async () => {
      const res = await request(app)
        .put('/api/notificaciones/preferencias/ficha_revocada')
        .set('Authorization', `Bearer ${a1}`)
        .send({ correo: false });
      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body)).toContain(
        'Ese tipo de aviso no tiene correo que configurar: solo se muestra en la campana',
      );
      const guardada = await pool.query(
        `SELECT 1 FROM preferencias_notificacion WHERE id_usuario = $1 AND tipo = 'ficha_revocada'`,
        [ids[CODES.A1]],
      );
      expect(guardada.rowCount).toBe(0);
    });

    it('PUT acepta los 5 tipos nuevos de la vitrina que llevan correo', async () => {
      for (const tipo of [
        'ficha_consentimiento_pendiente',
        'ficha_en_revision',
        'ficha_publicada',
        'ficha_cambios',
        'ficha_retirada',
      ]) {
        const res = await request(app)
          .put(`/api/notificaciones/preferencias/${tipo}`)
          .set('Authorization', `Bearer ${a1}`)
          .send({ correo: false });
        expect(res.status, tipo).toBe(200);
        await request(app)
          .put(`/api/notificaciones/preferencias/${tipo}`)
          .set('Authorization', `Bearer ${a1}`)
          .send({ correo: true });
      }
    });
  });
});

describe('Endpoints del proceso programado (CRON_SECRET)', () => {
  const original = process.env.CRON_SECRET;
  const SECRETO = 'TEST-secreto-cron-de-prueba-1234567890';

  afterEach(() => {
    process.env.CRON_SECRET = original;
  });

  const rutas: ['post' | 'get' | 'put' | 'delete', string][] = [
    ['post', '/api/interno/correos/procesar'],
    ['get', '/api/interno/correos/procesar'],
    ['get', '/api/interno/mantenimiento-diario'],
    ['post', '/api/interno/mantenimiento-diario'],
    ['delete', '/api/interno/correos/procesar'],
  ];

  it('sin secreto, con uno equivocado o sin CRON_SECRET configurado: 401', async () => {
    for (const [metodo, ruta] of rutas) {
      process.env.CRON_SECRET = SECRETO;
      expect((await request(app)[metodo](ruta)).status, `${metodo} ${ruta} sin cabecera`).toBe(401);
      expect(
        (await request(app)[metodo](ruta).set('Authorization', `Bearer ${SECRETO}x`)).status,
      ).toBe(401);
      expect((await request(app)[metodo](ruta).set('Authorization', SECRETO)).status).toBe(401);
      delete process.env.CRON_SECRET;
      expect((await request(app)[metodo](ruta).set('Authorization', 'Bearer ')).status).toBe(401);
      expect(
        (await request(app)[metodo](ruta).set('Authorization', 'Bearer undefined')).status,
      ).toBe(401);
    }
  });

  it('con el secreto: procesa la bandeja y responde solo conteos', async () => {
    process.env.CRON_SECRET = SECRETO;
    const res = await request(app)
      .post('/api/interno/correos/procesar')
      .set('Authorization', `Bearer ${SECRETO}`);
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual(
      [
        'enviados',
        'fallidos',
        'liberados',
        'omitidos',
        'pospuestosPorCuota',
        'reintentos',
        'sinConfigurar',
        'vencidos',
      ].sort(),
    );
    const diario = await request(app)
      .get('/api/interno/mantenimiento-diario')
      .set('Authorization', `Bearer ${SECRETO}`);
    expect(diario.status).toBe(200);
    expect(diario.body).toHaveProperty('avisosBorrados');
  });
});
