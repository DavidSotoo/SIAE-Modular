import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import app from '../src/app.js';
import pool from '../src/config/db.js';
import { obtenerStorage } from '../src/storage/index.js';
import { FakeStorageProvider } from '../src/storage/fake.provider.js';
import {
  CODES,
  PNG_1X1,
  cerrarPool,
  limpiarDatosDePrueba,
  sembrarUsuarios,
  tokenFor,
} from './helpers.js';

const fake = obtenerStorage() as FakeStorageProvider;

let ids: Record<string, number>;
let admin: string;
let mentor: string;
let otroMentor: string;
let alumno1: string;
let alumno2: string;
let alumnoOtroEquipo: string;
let idFichaEquipo: number;
let idFichaOtroEquipo: number;
let slugPublicada: string;
let slugBorrador: string;
let idEvento: number;

const bearer = (t: string) => ['Authorization', `Bearer ${t}`] as const;
const pedir = (metodo: string, ruta: string) => request(app)[metodo as 'get'](ruta);

async function crearProyecto(titulo: string, codigos: string[], idMentor: number): Promise<void> {
  const p = await pool.query<{ id_proyecto: number }>(
    `INSERT INTO projects (titulo, descripcion, estado_actual, id_mentor)
     VALUES ($1, 'Proyecto de prueba.', 'registrado', $2) RETURNING id_proyecto`,
    [titulo, idMentor],
  );
  const id = p.rows[0].id_proyecto;
  for (const [i, c] of codigos.entries()) {
    await pool.query(
      `INSERT INTO project_members (id_proyecto, codigo_alumno, es_lider) VALUES ($1, $2, $3)`,
      [id, c, i === 0],
    );
  }
  await pool.query(`INSERT INTO folios (codigo_folio, id_proyecto) VALUES ($1, $2)`, [
    `TEST-R${id}`,
    id,
  ]);
}

async function areaId(): Promise<number> {
  const r = await pool.query<{ id_area: number }>(
    `INSERT INTO areas_interes (nombre) VALUES ('Desarrollo Tecnológico')
     ON CONFLICT (nombre) DO UPDATE SET nombre = EXCLUDED.nombre RETURNING id_area`,
  );
  return r.rows[0].id_area;
}

async function cuerpoFicha(nombre: string) {
  return {
    nombre,
    resumen: 'Resumen de la ficha de rutas.',
    problema: 'Problema real de gestión escolar.',
    solucion: 'Solución web accesible.',
    id_area: await areaId(),
    ciclo: '2026B',
  };
}

beforeAll(async () => {
  ({ ids } = await sembrarUsuarios());
  admin = tokenFor(ids[CODES.AD], null, 'admin');
  mentor = tokenFor(ids[CODES.M1], null, 'mentor');
  otroMentor = tokenFor(ids[CODES.M2], null, 'mentor');
  alumno1 = tokenFor(ids[CODES.A1], CODES.A1, 'alumno');
  alumno2 = tokenFor(ids[CODES.A2], CODES.A2, 'alumno');
  alumnoOtroEquipo = tokenFor(ids[CODES.A3], CODES.A3, 'alumno');

  await crearProyecto('TEST-Equipo rutas', [CODES.A1, CODES.A2], ids[CODES.M1]);
  await crearProyecto('TEST-Otro equipo rutas', [CODES.A3], ids[CODES.M1]);

  // Ficha del equipo: editada, consentida, enviada y aprobada por HTTP.
  const put = await request(app)
    .put('/api/vitrina/mi-ficha')
    .set(...bearer(alumno1))
    .send(await cuerpoFicha('TEST-Ficha de rutas publicada'));
  expect(put.status).toBe(200);
  idFichaEquipo = put.body.ficha.id_ficha;

  const otra = await request(app)
    .put('/api/vitrina/mi-ficha')
    .set(...bearer(alumnoOtroEquipo))
    .send(await cuerpoFicha('TEST-Ficha de rutas en borrador'));
  idFichaOtroEquipo = otra.body.ficha.id_ficha;
  slugBorrador = otra.body.ficha.slug;

  const inicio = new Date(Date.now() + 3 * 24 * 3600 * 1000);
  const ev = await request(app)
    .post('/api/admin/eventos')
    .set(...bearer(admin))
    .send({
      titulo: 'TEST-Evento de rutas',
      tipo: 'feria',
      ciclo: '2026B',
      inicio: inicio.toISOString(),
      fin: new Date(inicio.getTime() + 3600 * 1000).toISOString(),
    });
  idEvento = ev.body.id_evento;
});

/** Acepta como la página: GET mi-ficha y POST con su referencia. */
async function aceptarPorHttp(token: string) {
  const vista = await request(app)
    .get('/api/vitrina/mi-ficha')
    .set(...bearer(token));
  return request(app)
    .post('/api/vitrina/mi-ficha/consentimiento')
    .set(...bearer(token))
    .send({ referencia: vista.body.referencia_contenido });
}

afterAll(async () => {
  await limpiarDatosDePrueba();
  await cerrarPool();
});

describe('Flujo por HTTP', () => {
  it('enviar sin la mayoría responde 409 con el avance, sin nombres ni correos', async () => {
    expect((await aceptarPorHttp(alumno1)).status).toBe(200);
    const res = await request(app)
      .post('/api/vitrina/mi-ficha/enviar')
      .set(...bearer(alumno1));
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({
      code: 'CONSENTIMIENTO_INCOMPLETO',
      error: 'Faltan aprobaciones del equipo: van 1 de 2 y se necesitan 2.',
      aprobacion: { aprobadas: 1, integrantes: 2, necesarias: 2, suficiente: false },
    });
    expect(JSON.stringify(res.body)).not.toMatch(/@|TEST-/);
  });

  it('con la mayoría, el mentor asignado aprueba', async () => {
    const c = await aceptarPorHttp(alumno2);
    expect(c.status).toBe(200);
    expect(c.body.aprobacion).toEqual({
      aprobadas: 2,
      integrantes: 2,
      necesarias: 2,
      suficiente: true,
    });
    expect(c.body).not.toHaveProperty('consentimiento_completo');
    const env = await request(app)
      .post('/api/vitrina/mi-ficha/enviar')
      .set(...bearer(alumno1));
    expect(env.status).toBe(200);
    expect(env.body.ficha.estado_publicacion).toBe('en_revision');

    const rev = await request(app)
      .get('/api/vitrina/revisiones')
      .set(...bearer(mentor));
    expect(rev.body.map((f: { id_ficha: number }) => f.id_ficha)).toContain(idFichaEquipo);

    const ajeno = await request(app)
      .post(`/api/vitrina/fichas/${idFichaEquipo}/aprobar`)
      .set(...bearer(otroMentor));
    expect(ajeno.status).toBe(403);

    const sinMotivo = await request(app)
      .post(`/api/vitrina/fichas/${idFichaEquipo}/rechazar`)
      .set(...bearer(mentor))
      .send({});
    expect(sinMotivo.status).toBe(400);
    expect(sinMotivo.body.code).toBe('MOTIVO_REQUERIDO');

    const ok = await request(app)
      .post(`/api/vitrina/fichas/${idFichaEquipo}/aprobar`)
      .set(...bearer(mentor));
    expect(ok.status).toBe(200);
    slugPublicada = ok.body.slug;
  });
});

describe('El equipo ya no retira la ficha directamente', () => {
  it('POST /vitrina/mi-ficha/retirar no existe (404) y no cambia nada', async () => {
    const res = await request(app)
      .post('/api/vitrina/mi-ficha/retirar')
      .set(...bearer(alumno1))
      .send({ motivo: 'Ya no la queremos' });
    expect(res.status).toBe(404);
    const publica = await request(app).get(`/api/public/fichas/${slugPublicada}`);
    expect(publica.status).toBe(200);
  });
});

describe('RBAC de fichas', () => {
  const rutasAlumno: Array<[string, string]> = [
    ['get', '/api/vitrina/mi-ficha'],
    ['put', '/api/vitrina/mi-ficha'],
    ['post', '/api/vitrina/mi-ficha/enviar'],
    ['post', '/api/vitrina/mi-ficha/consentimiento'],
    ['delete', '/api/vitrina/mi-ficha/consentimiento'],
  ];
  const rutasRevision: Array<[string, string]> = [
    ['get', '/api/vitrina/revisiones'],
    ['post', '/api/vitrina/fichas/1/aprobar'],
    ['post', '/api/vitrina/fichas/1/rechazar'],
  ];
  const rutasAdmin: Array<[string, string]> = [
    ['get', '/api/admin/fichas'],
    ['post', '/api/admin/fichas'],
    ['patch', '/api/admin/fichas/1'],
    ['get', '/api/admin/fichas/1/consentimientos'],
    ['put', '/api/admin/eventos/1/proyectos'],
  ];

  it.each(rutasAlumno)('mentor y admin: %s %s responde 403', async (metodo, ruta) => {
    for (const t of [mentor, admin]) {
      const res = await pedir(metodo, ruta).set(...bearer(t));
      expect(res.status).toBe(403);
    }
  });

  it.each(rutasRevision)('alumno: %s %s responde 403', async (metodo, ruta) => {
    const res = await pedir(metodo, ruta).set(...bearer(alumno1));
    expect(res.status).toBe(403);
  });

  it.each(rutasAdmin)('alumno y mentor: %s %s responde 403', async (metodo, ruta) => {
    for (const t of [alumno1, mentor]) {
      const res = await pedir(metodo, ruta).set(...bearer(t));
      expect(res.status).toBe(403);
    }
  });

  it.each([...rutasAlumno, ...rutasRevision, ...rutasAdmin])(
    'sin sesión: %s %s responde 401',
    async (metodo, ruta) => {
      const res = await pedir(metodo, ruta);
      expect(res.status).toBe(401);
    },
  );
});

describe('Historial de consentimientos (coordinación)', () => {
  it('la coordinación lo ve en orden, con nombre, acción, versión y fecha; sin correos', async () => {
    const res = await request(app)
      .get(`/api/admin/fichas/${idFichaEquipo}/consentimientos`)
      .set(...bearer(admin));
    expect(res.status).toBe(200);
    expect(res.body.map((e: { nombre: string; accion: string }) => [e.nombre, e.accion])).toEqual([
      ['TEST-Alumno A1', 'otorgado'],
      ['TEST-Alumno A2', 'otorgado'],
    ]);
    for (const e of res.body) {
      expect(Object.keys(e).sort()).toEqual([
        'accion',
        'creado_en',
        'id',
        'nombre',
        'version_texto',
      ]);
    }
    const fechas = res.body.map((e: { creado_en: string }) => Date.parse(e.creado_en));
    expect(fechas).toEqual([...fechas].sort((a, b) => a - b));
    const texto = JSON.stringify(res.body);
    expect(texto).not.toMatch(/@/);
    expect(texto).not.toMatch(/"99\d{7}"/);
  });

  it('404 si la ficha no existe y 400 si el id no es válido', async () => {
    const no = await request(app)
      .get('/api/admin/fichas/999999999/consentimientos')
      .set(...bearer(admin));
    expect(no.status).toBe(404);
    const mal = await request(app)
      .get('/api/admin/fichas/abc/consentimientos')
      .set(...bearer(admin));
    expect(mal.status).toBe(400);
  });

  it('alumno y mentor del equipo reciben 403', async () => {
    for (const t of [alumno1, alumno2, mentor]) {
      const res = await request(app)
        .get(`/api/admin/fichas/${idFichaEquipo}/consentimientos`)
        .set(...bearer(t));
      expect(res.status).toBe(403);
    }
  });

  it('ni las rutas públicas ni las del alumno exponen el historial', async () => {
    const respuestas = [
      await request(app).get(`/api/public/fichas/${slugPublicada}`),
      await request(app).get('/api/public/fichas').query({ q: 'rutas' }),
      await request(app).get('/api/public/destacados'),
      await request(app)
        .get('/api/vitrina/mi-ficha')
        .set(...bearer(alumno1)),
    ];
    for (const r of respuestas) {
      expect(r.status).toBe(200);
      const texto = JSON.stringify(r.body);
      expect(texto).not.toContain('"accion"');
      expect(texto).not.toMatch(/"(otorgado|revocado)"/);
      expect(texto).not.toContain('consentimiento_eventos');
    }
    for (const ruta of [
      `/api/public/fichas/${slugPublicada}/consentimientos`,
      `/api/public/fichas/${idFichaEquipo}/consentimientos`,
    ]) {
      expect((await request(app).get(ruta)).status).toBe(404);
    }
    const alumno = await request(app)
      .get('/api/vitrina/mi-ficha/consentimientos')
      .set(...bearer(alumno1));
    // No existe: según el router que la atrape responde 404 o 403, nunca datos.
    expect([403, 404]).toContain(alumno.status);
    expect(JSON.stringify(alumno.body)).not.toMatch(/"(otorgado|revocado)"/);
  });
});

describe('Fotos: el alumno solo sube a la ficha de su equipo', () => {
  it('403 si pide firma para un evento', async () => {
    const res = await request(app)
      .post('/api/media/firma')
      .set(...bearer(alumno1))
      .send({ id_evento: idEvento, tipo_mime: 'image/png', bytes: PNG_1X1.length });
    expect(res.status).toBe(403);
  });

  it('403 si pide firma para la ficha de otro equipo', async () => {
    const res = await request(app)
      .post('/api/media/firma')
      .set(...bearer(alumno1))
      .send({ id_ficha: idFichaOtroEquipo, tipo_mime: 'image/png', bytes: PNG_1X1.length });
    expect(res.status).toBe(403);
  });

  it('403 si intenta registrar con la firma de otra persona', async () => {
    const firma = await request(app)
      .post('/api/media/firma')
      .set(...bearer(alumnoOtroEquipo))
      .send({ id_ficha: idFichaOtroEquipo, tipo_mime: 'image/png', bytes: PNG_1X1.length });
    expect(firma.status).toBe(201);
    fake.recibirSubida(firma.body.campos, PNG_1X1);
    const res = await request(app)
      .post('/api/media')
      .set(...bearer(alumno1))
      .send({ public_id: firma.body.public_id, texto_alt: 'Intento ajeno' });
    expect(res.status).toBe(403);

    // El dueño sí puede, y la foto nace pendiente.
    const propia = await request(app)
      .post('/api/media')
      .set(...bearer(alumnoOtroEquipo))
      .send({ public_id: firma.body.public_id, texto_alt: 'Nuestro prototipo' });
    expect(propia.status).toBe(201);
    expect(propia.body.estado).toBe('pendiente');
  });

  it('pedir firma sin decir evento ni ficha (o ambos) responde 400 en español', async () => {
    const res = await request(app)
      .post('/api/media/firma')
      .set(...bearer(admin))
      .send({ id_evento: idEvento, id_ficha: 1, tipo_mime: 'image/png', bytes: 10 });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Indica el evento o la ficha/);
  });
});

describe('Rutas públicas', () => {
  /** Claves que nunca deben salir en una respuesta pública. */
  const PROHIBIDAS = [
    'id_usuario',
    'id_proyecto',
    'aprobada_por',
    'subido_por',
    'email',
    'codigo_cucei',
    'id_mentor',
    'motivo_rechazo',
    'integrantes_texto',
    'mentor_texto',
  ];

  function revisarSinDatosPrivados(cuerpo: unknown): void {
    const texto = JSON.stringify(cuerpo);
    for (const clave of PROHIBIDAS) expect(texto).not.toContain(`"${clave}"`);
    expect(texto).not.toMatch(/@(alumnos|academicos)\.udg\.mx/);
    expect(texto).not.toMatch(/"99\d{7}"/);
  }

  it('el buscador solo lista publicadas y no filtra datos privados', async () => {
    const res = await request(app).get('/api/public/fichas').query({ q: 'rutas' });
    expect(res.status).toBe(200);
    const slugs = res.body.fichas.map((f: { slug: string }) => f.slug);
    expect(slugs).toContain(slugPublicada);
    expect(slugs).not.toContain(slugBorrador);
    revisarSinDatosPrivados(res.body);
  });

  it('el detalle de una publicada no filtra datos privados; una sin publicar da 404', async () => {
    const res = await request(app).get(`/api/public/fichas/${slugPublicada}`);
    expect(res.status).toBe(200);
    expect(res.body.integrantes).toEqual(['TEST-Alumno A1', 'TEST-Alumno A2']);
    expect(res.body.mentor).toBe('TEST-Mentor M1');
    revisarSinDatosPrivados(res.body);

    const borrador = await request(app).get(`/api/public/fichas/${slugBorrador}`);
    expect(borrador.status).toBe(404);
  });

  it('destacados, filtros y eventos tampoco filtran datos privados', async () => {
    for (const ruta of ['/api/public/destacados', '/api/public/fichas/filtros']) {
      const res = await request(app).get(ruta);
      expect(res.status).toBe(200);
      revisarSinDatosPrivados(res.body);
    }
  });

  it('valida los filtros con mensajes en español', async () => {
    const ciclo = await request(app).get('/api/public/fichas').query({ ciclo: '2026C' });
    expect(ciclo.status).toBe(400);
    expect(ciclo.body.error).toMatch(/El ciclo debe tener el formato 2026A o 2026B/);

    const orden = await request(app).get('/api/public/fichas').query({ orden: 'alfabetico' });
    expect(orden.status).toBe(400);
    expect(orden.body.error).toMatch(/el orden debe ser relevancia o reciente/);

    const area = await request(app).get('/api/public/fichas').query({ area: 'abc' });
    expect(area.status).toBe(400);
    expect(area.body.error).toMatch(/número de catálogo válido/);

    const pagina = await request(app).get('/api/public/fichas').query({ page: '0' });
    expect(pagina.status).toBe(400);

    const ok = await request(app).get('/api/public/fichas').query({ ciclo: '2026b' });
    expect(ok.status).toBe(200);
  });

  it('la agenda pública del evento solo lista fichas publicadas', async () => {
    const pub = await request(app)
      .post(`/api/admin/eventos/${idEvento}/publicar`)
      .set(...bearer(admin));
    expect(pub.status).toBe(200);
    const noPublicada = await request(app)
      .put(`/api/admin/eventos/${idEvento}/proyectos`)
      .set(...bearer(admin))
      .send({ proyectos: [{ id_ficha: idFichaOtroEquipo }] });
    expect(noPublicada.status).toBe(409);

    const ok = await request(app)
      .put(`/api/admin/eventos/${idEvento}/proyectos`)
      .set(...bearer(admin))
      .send({ proyectos: [{ id_ficha: idFichaEquipo, sala: 'Sala A' }] });
    expect(ok.status).toBe(200);

    const evento = await request(app).get('/api/public/eventos/test-evento-de-rutas');
    expect(evento.status).toBe(200);
    expect(evento.body.agenda).toEqual([
      expect.objectContaining({ slug: slugPublicada, sala: 'Sala A' }),
    ]);
    revisarSinDatosPrivados(evento.body.agenda);
  });

  it('coordinación: carga un histórico sin nombres y lo puede retirar', async () => {
    const h = await request(app)
      .post('/api/admin/fichas')
      .set(...bearer(admin))
      .send({
        ...(await cuerpoFicha('TEST-Histórico por HTTP')),
        integrantes_texto: 'Nombre Oculto',
        historico_con_nombres: false,
      });
    expect(h.status).toBe(201);
    const pub = await request(app).get(`/api/public/fichas/${h.body.slug}`);
    expect(pub.body.integrantes).toEqual([]);
    expect(JSON.stringify(pub.body)).not.toContain('Nombre Oculto');

    const ret = await request(app)
      .patch(`/api/admin/fichas/${h.body.id_ficha}`)
      .set(...bearer(admin))
      .send({ accion: 'retirar' });
    expect(ret.status).toBe(200);
    expect(ret.body.estado_publicacion).toBe('retirada');
    expect((await request(app).get(`/api/public/fichas/${h.body.slug}`)).status).toBe(404);
  });
});
