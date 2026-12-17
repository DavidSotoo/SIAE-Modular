import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import app from '../src/app.js';
import pool, { withTransaction } from '../src/config/db.js';
import { obtenerConfigCorreo } from '../src/email/index.js';
import { FakeEmailProvider } from '../src/email/fake.provider.js';
import { esperarSegundoPlano } from '../src/utils/segundoPlano.js';
import { avisarValidado } from '../src/services/notificacion.service.js';
import {
  CODES,
  DESCRIPCION_VALIDA,
  PDF_BYTES,
  tokenFor,
  sembrarUsuarios,
  limpiarDatosDePrueba,
  cerrarPool,
} from './helpers.js';

/**
 * Los 6 eventos de la Fase 1: destinatario correcto y nadie más, quien actúa
 * no se notifica, sin duplicados, y un rollback no deja aviso ni correo.
 */

const correoDe = (codigo: string) => `${codigo}@prueba.invalid`;

interface AvisoFila {
  id_usuario: number;
  tipo: string;
  titulo: string;
  cuerpo: string;
  enlace: string;
  llave: string;
}

async function avisos(tipo: string): Promise<AvisoFila[]> {
  const res = await pool.query<AvisoFila>(
    `SELECT n.id_usuario, n.tipo, n.titulo, n.cuerpo, n.enlace, n.llave
     FROM notificaciones n JOIN users u ON u.id = n.id_usuario
     WHERE n.tipo = $1 AND u.codigo_cucei LIKE '99%'
     ORDER BY n.id`,
    [tipo],
  );
  return res.rows;
}

function fake(): FakeEmailProvider {
  const config = obtenerConfigCorreo();
  if (config.estado !== 'listo' || !(config.proveedor instanceof FakeEmailProvider)) {
    throw new Error('Las pruebas deben usar el proveedor fake');
  }
  return config.proveedor;
}

/** Destinatarios (direcciones) de los correos falsos de un tipo, por título. */
function enviadosA(titulo: string): string[] {
  return fake()
    .enviados.filter((c) => c.asunto.startsWith(titulo))
    .map((c) => c.para)
    .sort();
}

describe('Notificaciones: los 6 eventos de protocolo y asesoría', () => {
  let ids: Record<string, number>;
  let tk: Record<'A1' | 'A2' | 'A3' | 'M1' | 'M2' | 'AD', string>;
  let proyecto: number;
  let proyectoLegado: number;
  let adminEmailsOriginal: string | undefined;

  const id = (codigo: string) => ids[codigo];

  beforeAll(async () => {
    ids = (await sembrarUsuarios()).ids;
    // Direcciones de prueba (dominio .invalid: nunca existen).
    await pool.query(
      `UPDATE users SET email = codigo_cucei || '@prueba.invalid' WHERE codigo_cucei LIKE '99%'`,
    );
    adminEmailsOriginal = process.env.ADMIN_EMAILS;
    process.env.ADMIN_EMAILS = `otra-cuenta@ejemplo.invalid, ${correoDe(CODES.AD).toUpperCase()}`;
    fake().limpiar();

    tk = {
      A1: tokenFor(id(CODES.A1), CODES.A1, 'alumno'),
      A2: tokenFor(id(CODES.A2), CODES.A2, 'alumno'),
      A3: tokenFor(id(CODES.A3), CODES.A3, 'alumno'),
      M1: tokenFor(id(CODES.M1), CODES.M1, 'mentor'),
      M2: tokenFor(id(CODES.M2), CODES.M2, 'mentor'),
      AD: tokenFor(id(CODES.AD), CODES.AD, 'admin'),
    };

    // Proyecto principal: A1 (líder) y A2.
    const res = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${tk.A1}`)
      .send({ titulo: 'TEST-Avisos <b>principal</b>', descripcion: DESCRIPCION_VALIDA });
    proyecto = res.body.id_proyecto;
    await pool.query(
      `INSERT INTO project_members (id_proyecto, codigo_alumno, es_lider) VALUES ($1, $2, false)`,
      [proyecto, CODES.A2],
    );

    // Proyecto "legado": A3 y A4, con una solicitud anterior a la 011 (sin solicitante).
    const res2 = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${tk.A3}`)
      .send({ titulo: 'TEST-Avisos legado', descripcion: DESCRIPCION_VALIDA });
    proyectoLegado = res2.body.id_proyecto;
    await pool.query(
      `INSERT INTO project_members (id_proyecto, codigo_alumno, es_lider) VALUES ($1, $2, false)`,
      [proyectoLegado, CODES.A4],
    );
  });

  afterAll(async () => {
    process.env.ADMIN_EMAILS = adminEmailsOriginal;
    await limpiarDatosDePrueba();
    await cerrarPool();
  });

  it('5. solicitar asesoría avisa solo al mentor solicitado y guarda al solicitante', async () => {
    const res = await request(app)
      .post(`/api/projects/${proyecto}/advisor-requests`)
      .set('Authorization', `Bearer ${tk.A1}`)
      .send({ id_mentor: id(CODES.M1), mensaje: 'TEST asesoría' });
    expect(res.status).toBe(201);
    expect(res.body.id_alumno_solicitante).toBe(id(CODES.A1));

    const filas = await avisos('asesoria_solicitada');
    expect(filas.map((f) => f.id_usuario)).toEqual([id(CODES.M1)]);
    expect(filas[0].enlace).toBe('#/mentor');
    expect(filas[0].llave).toBe(
      `asesoria_solicitada:solicitud${res.body.id_solicitud}:u${id(CODES.M1)}`,
    );

    await esperarSegundoPlano();
    expect(enviadosA('Nueva solicitud de asesoría')).toEqual([correoDe(CODES.M1)]);
  });

  it('6. aceptar la asesoría avisa solo al alumno que la pidió (no al resto ni al mentor)', async () => {
    const { rows } = await pool.query<{ id_solicitud: number }>(
      `SELECT id_solicitud FROM advisor_requests WHERE id_proyecto = $1`,
      [proyecto],
    );
    const res = await request(app)
      .post(`/api/advisor-requests/${rows[0].id_solicitud}/accept`)
      .set('Authorization', `Bearer ${tk.M1}`);
    expect(res.status).toBe(200);

    const filas = await avisos('asesoria_respondida');
    expect(filas.map((f) => f.id_usuario)).toEqual([id(CODES.A1)]);
    expect(filas[0].titulo).toBe('Tu solicitud de asesoría fue aceptada');
    expect(filas[0].enlace).toBe('#/proyecto');
  });

  it('6. una solicitud anterior a la 011 (sin solicitante) avisa a todos los integrantes', async () => {
    const { rows } = await pool.query<{ id_solicitud: number }>(
      `INSERT INTO advisor_requests (id_proyecto, id_mentor, mensaje)
       VALUES ($1, $2, 'TEST legado') RETURNING id_solicitud`,
      [proyectoLegado, id(CODES.M2)],
    );
    const res = await request(app)
      .post(`/api/advisor-requests/${rows[0].id_solicitud}/reject`)
      .set('Authorization', `Bearer ${tk.M2}`);
    expect(res.status).toBe(200);

    const filas = (await avisos('asesoria_respondida')).filter((f) =>
      f.titulo.includes('rechazada'),
    );
    expect(filas.map((f) => f.id_usuario).sort((a, b) => a - b)).toEqual(
      [id(CODES.A3), id(CODES.A4)].sort((a, b) => a - b),
    );
    expect(filas.every((f) => f.enlace === '#/asesores')).toBe(true);
  });

  it('1. enviar el protocolo avisa solo al mentor asignado', async () => {
    const res = await request(app)
      .post(`/api/projects/${proyecto}/protocol`)
      .set('Authorization', `Bearer ${tk.A1}`)
      .attach('file', PDF_BYTES, { filename: 'protocolo.pdf', contentType: 'application/pdf' });
    expect(res.status).toBe(200);

    const filas = await avisos('protocolo_enviado');
    expect(filas.map((f) => f.id_usuario)).toEqual([id(CODES.M1)]);
    expect(filas[0].titulo).toContain('Protocolo por revisar');
  });

  it('2. pedir correcciones avisa a los integrantes con el comentario (no al mentor)', async () => {
    await request(app)
      .get(`/api/projects/${proyecto}/protocol`)
      .set('Authorization', `Bearer ${tk.M1}`);
    const comentario = 'TEST <script>alert(1)</script> falta el marco teórico. ' + 'x'.repeat(600);
    const res = await request(app)
      .post(`/api/projects/${proyecto}/reject`)
      .set('Authorization', `Bearer ${tk.M1}`)
      .send({ comentario });
    expect(res.status).toBe(200);

    const filas = await avisos('protocolo_correccion');
    expect(filas.map((f) => f.id_usuario).sort((a, b) => a - b)).toEqual(
      [id(CODES.A1), id(CODES.A2)].sort((a, b) => a - b),
    );
    expect(filas[0].cuerpo).toContain('falta el marco teórico');
    expect(filas[0].cuerpo.length).toBeLessThanOrEqual(500);
    expect(filas[0].cuerpo.endsWith('…')).toBe(true);
    // Sin códigos de alumno ni correos en el texto.
    expect(filas[0].cuerpo).not.toMatch(/99\d{7}|@/);

    await esperarSegundoPlano();
    const correo = fake().enviados.find((c) =>
      c.asunto.startsWith('Tu protocolo necesita correcciones'),
    );
    expect(correo).toBeDefined();
    // El comentario va escapado en el HTML (y el título del proyecto también).
    expect(correo!.html).not.toContain('<script>');
    expect(correo!.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(correo!.html).not.toContain('<b>principal</b>');
  });

  it('1. reenviar el protocolo genera un aviso nuevo (otro evento), no un duplicado', async () => {
    const res = await request(app)
      .post(`/api/projects/${proyecto}/protocol`)
      .set('Authorization', `Bearer ${tk.A2}`)
      .attach('file', PDF_BYTES, { filename: 'protocolo.pdf', contentType: 'application/pdf' });
    expect(res.status).toBe(200);
    const filas = await avisos('protocolo_enviado');
    expect(filas).toHaveLength(2);
    expect(new Set(filas.map((f) => f.llave)).size).toBe(2);
  });

  it('3. validar avisa a los integrantes y a la coordinación de ADMIN_EMAILS (no al mentor)', async () => {
    await request(app)
      .get(`/api/projects/${proyecto}/protocol`)
      .set('Authorization', `Bearer ${tk.M1}`);
    const res = await request(app)
      .post(`/api/projects/${proyecto}/validate`)
      .set('Authorization', `Bearer ${tk.M1}`);
    expect(res.status).toBe(200);

    const filas = await avisos('protocolo_validado');
    const porUsuario = new Map(filas.map((f) => [f.id_usuario, f]));
    expect([...porUsuario.keys()].sort((a, b) => a - b)).toEqual(
      [id(CODES.A1), id(CODES.A2), id(CODES.AD)].sort((a, b) => a - b),
    );
    expect(porUsuario.get(id(CODES.AD))!.enlace).toBe('#/admin');
    expect(porUsuario.get(id(CODES.A1))!.enlace).toBe('#/proyecto');

    await esperarSegundoPlano();
    expect(enviadosA('Tu protocolo fue validado')).toEqual(
      [correoDe(CODES.A1), correoDe(CODES.A2)].sort(),
    );
    expect(enviadosA('Protocolo validado')).toEqual([correoDe(CODES.AD)]);
  });

  it('4. registrar y emitir folio avisa a los integrantes (no a la coordinación)', async () => {
    const res = await request(app)
      .post(`/api/projects/${proyecto}/register`)
      .set('Authorization', `Bearer ${tk.AD}`);
    expect(res.status).toBe(200);

    const filas = await avisos('proyecto_registrado');
    expect(filas.map((f) => f.id_usuario).sort((a, b) => a - b)).toEqual(
      [id(CODES.A1), id(CODES.A2)].sort((a, b) => a - b),
    );
    expect(filas[0].cuerpo).toContain(res.body.codigo_folio);
  });

  it('nadie fuera del evento recibió avisos (A5-A8 sin nada) y quien actúa nunca se notifica', async () => {
    const { rows } = await pool.query<{ codigo_cucei: string; tipo: string }>(
      `SELECT u.codigo_cucei, n.tipo FROM notificaciones n JOIN users u ON u.id = n.id_usuario
       WHERE u.codigo_cucei = ANY($1::text[])`,
      [[CODES.A5, CODES.A6, CODES.A7, CODES.A8]],
    );
    expect(rows).toEqual([]);
    // El mentor M1 actuó en correcciones/validación: no recibió esos tipos.
    const m1 = await pool.query(
      `SELECT 1 FROM notificaciones WHERE id_usuario = $1
       AND tipo IN ('protocolo_correccion', 'protocolo_validado', 'asesoria_respondida')`,
      [id(CODES.M1)],
    );
    expect(m1.rowCount).toBe(0);
  });

  it('el mismo evento dos veces no duplica avisos ni correos (llave única)', async () => {
    const { rows } = await pool.query<{ id_log: number }>(
      `SELECT id_log FROM state_logs WHERE id_proyecto = $1 AND estado_nuevo = 'validado'`,
      [proyecto],
    );
    const antes = await pool.query(`SELECT count(*)::int AS n FROM correos_salida`);
    const ids2 = await withTransaction((client) =>
      avisarValidado(client, {
        id_proyecto: proyecto,
        id_log: rows[0].id_log,
        actor: id(CODES.M1),
      }),
    );
    expect(ids2).toEqual([]);
    const despues = await pool.query(`SELECT count(*)::int AS n FROM correos_salida`);
    expect(despues.rows[0].n).toBe(antes.rows[0].n);
    expect(await avisos('protocolo_validado')).toHaveLength(3);
  });

  it('si la transacción se revierte no queda aviso ni correo', async () => {
    const llave = 'protocolo_validado:log999999999:%';
    await expect(
      withTransaction(async (client) => {
        const creados = await avisarValidado(client, {
          id_proyecto: proyecto,
          id_log: 999999999,
          actor: id(CODES.M1),
        });
        expect(creados.length).toBeGreaterThan(0);
        throw new Error('TEST rollback');
      }),
    ).rejects.toThrow('TEST rollback');
    const n = await pool.query(`SELECT 1 FROM notificaciones WHERE llave LIKE $1`, [llave]);
    expect(n.rowCount).toBe(0);
    const c = await pool.query(
      `SELECT 1 FROM correos_salida c JOIN notificaciones n ON n.id = c.id_notificacion WHERE n.llave LIKE $1`,
      [llave],
    );
    expect(c.rowCount).toBe(0);
  });

  it('una transición rechazada (estado equivocado) no deja aviso', async () => {
    const antes = await pool.query(`SELECT count(*)::int AS n FROM notificaciones`);
    const res = await request(app)
      .post(`/api/projects/${proyectoLegado}/register`)
      .set('Authorization', `Bearer ${tk.AD}`);
    expect(res.status).toBe(409);
    const despues = await pool.query(`SELECT count(*)::int AS n FROM notificaciones`);
    expect(despues.rows[0].n).toBe(antes.rows[0].n);
  });
});
