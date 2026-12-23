// Issue #36 por HTTP: qué ven de un consentimiento la propia persona, un
// compañero y el mentor, y las respuestas 400/409 al aceptar.
// "Revocó" solo lo ve la propia persona: la API no manda a otros el estado
// 'revocado', ni una fecha o motivo que permita deducirlo.
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import request from 'supertest';
import app from '../src/app.js';
import pool from '../src/config/db.js';
import { enviarMiFicha, guardarMiFicha } from '../src/services/ficha.service.js';
import {
  CODES,
  aceptar,
  cerrarPool,
  crearProyecto,
  fichaCompleta,
  limpiarDatosDePrueba,
  sembrarUsuarios,
  tokenFor,
} from './helpers.js';

let ids: Record<string, number>;
const bearer = (t: string) => ['Authorization', `Bearer ${t}`] as const;
const alumno = (c: string) => tokenFor(ids[c], c, 'alumno');
const mentor = () => tokenFor(ids[CODES.M1], null, 'mentor');

beforeEach(async () => {
  ({ ids } = await sembrarUsuarios());
});

afterAll(async () => {
  await limpiarDatosDePrueba();
  await cerrarPool();
});

async function fichaDeEquipo(): Promise<number> {
  await crearProyecto('TEST-Equipo rutas consentimiento', [CODES.A1, CODES.A2], ids[CODES.M1]);
  const mia = await guardarMiFicha(ids[CODES.A1], await fichaCompleta());
  return mia.ficha!.id_ficha;
}

async function miFicha(token: string) {
  const res = await request(app)
    .get('/api/vitrina/mi-ficha')
    .set(...bearer(token));
  expect(res.status).toBe(200);
  return res.body as {
    integrantes: {
      nombre: string;
      estado: string;
      otorgado_en: string | null;
      motivos: string[];
      es_yo: boolean;
    }[];
    referencia_contenido: string;
  };
}

async function revocarPorHttp(token: string): Promise<void> {
  const res = await request(app)
    .delete('/api/vitrina/mi-ficha/consentimiento')
    .set(...bearer(token));
  expect(res.status).toBe(200);
}

describe('Quién ve "revocó"', () => {
  it('la propia persona ve "revocado"; su compañero, "pendiente" sin fecha ni motivo', async () => {
    await fichaDeEquipo();
    await aceptar(ids[CODES.A1]);
    await revocarPorHttp(alumno(CODES.A1));

    const propia = await miFicha(alumno(CODES.A1));
    expect(propia.integrantes.find((i) => i.es_yo)!.estado).toBe('revocado');

    const companero = await miFicha(alumno(CODES.A2));
    const a1 = companero.integrantes.find((i) => i.nombre === 'TEST-Alumno A1')!;
    expect(a1).toEqual({
      nombre: 'TEST-Alumno A1',
      es_lider: true,
      es_yo: false,
      estado: 'pendiente',
      vigente: false,
      otorgado_en: null,
      motivos: [],
    });
    // Igual que quien nunca respondió (A2 visto por A1 antes de responder).
    const a2VistoPorA1 = propia.integrantes.find((i) => i.nombre === 'TEST-Alumno A2')!;
    const { nombre: _n, es_lider: _l, ...resto } = a1;
    const { nombre: _n2, es_lider: _l2, ...restoA2 } = a2VistoPorA1;
    expect(resto).toEqual(restoA2);
    // (El texto del aviso sí dice "revocar": aquí se revisa lo de las personas.)
    expect(JSON.stringify(companero.integrantes)).not.toMatch(/revoc/i);
  });

  it('el mentor tampoco recibe "revocado" ni fechas en sus revisiones', async () => {
    const idFicha = await fichaDeEquipo();
    await aceptar(ids[CODES.A1]);
    await aceptar(ids[CODES.A2]);
    await enviarMiFicha(ids[CODES.A1]);
    // Estado forzado para la prueba: un consentimiento revocado con la ficha
    // en revisión (en la app, revocar la regresa a borrador). Así se revisa
    // que la API no lo deja ver aunque exista.
    await pool.query(
      `UPDATE consentimientos SET revocado_en = now() WHERE id_ficha = $1 AND id_usuario = $2`,
      [idFicha, ids[CODES.A1]],
    );
    const res = await request(app)
      .get('/api/vitrina/revisiones')
      .set(...bearer(mentor()));
    expect(res.status).toBe(200);
    const ficha = (
      res.body as {
        id_ficha: number;
        integrantes: Record<string, unknown>[];
        consentimiento_completo: boolean;
      }[]
    ).find((f) => f.id_ficha === idFicha)!;
    expect(ficha.integrantes).toEqual([
      { nombre: 'TEST-Alumno A1', estado: 'pendiente', vigente: false },
      { nombre: 'TEST-Alumno A2', estado: 'aceptado', vigente: true },
    ]);
    expect(ficha.consentimiento_completo).toBe(false);
    expect(JSON.stringify(ficha)).not.toMatch(/revoc/i);
  });

  it('a un compañero no le llegan los motivos de otro integrante', async () => {
    await fichaDeEquipo();
    await aceptar(ids[CODES.A1]);
    await aceptar(ids[CODES.A2]);
    await guardarMiFicha(ids[CODES.A1], await fichaCompleta({ resumen: 'Otro resumen.' }));
    const vista = await miFicha(alumno(CODES.A2));
    const yo = vista.integrantes.find((i) => i.es_yo)!;
    const otro = vista.integrantes.find((i) => !i.es_yo)!;
    expect(yo).toMatchObject({ estado: 'desactualizado', motivos: ['contenido'] });
    expect(otro).toMatchObject({ estado: 'desactualizado', motivos: [] });
  });
});

describe('Aceptar por HTTP', () => {
  it('sin referencia responde 400 en español', async () => {
    await fichaDeEquipo();
    const res = await request(app)
      .post('/api/vitrina/mi-ficha/consentimiento')
      .set(...bearer(alumno(CODES.A1)))
      .send({});
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('REFERENCIA_REQUERIDA');
  });

  it('con una referencia vieja responde 409 con el mensaje en español y no guarda nada', async () => {
    const idFicha = await fichaDeEquipo();
    const vista = await miFicha(alumno(CODES.A2));
    await guardarMiFicha(ids[CODES.A1], await fichaCompleta({ solucion: 'Otra solución.' }));
    const res = await request(app)
      .post('/api/vitrina/mi-ficha/consentimiento')
      .set(...bearer(alumno(CODES.A2)))
      .send({ referencia: vista.referencia_contenido });
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({
      code: 'FICHA_CAMBIO_AL_ACEPTAR',
      error:
        'La ficha o el aviso de consentimiento cambió mientras lo revisabas. Revísalo de nuevo antes de aceptar.',
    });
    const eventos = await pool.query(`SELECT 1 FROM consentimiento_eventos WHERE id_ficha = $1`, [
      idFicha,
    ]);
    expect(eventos.rowCount).toBe(0);
  });
});
