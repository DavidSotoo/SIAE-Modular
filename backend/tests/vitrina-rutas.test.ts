import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import request from 'supertest';
import app from '../src/app.js';
import pool from '../src/config/db.js';
import { limpiarSolicitudesDeRetiro, solicitarRetiro } from '../src/services/media.service.js';
import {
  LIMITE_RETIROS_POR_EVENTO,
  activarLimitesRetiro,
  hashDeIp,
} from '../src/services/retiroLimites.service.js';
import {
  CODES,
  PNG_1X1,
  cerrarPool,
  limpiarDatosDePrueba,
  sembrarUsuarios,
  tokenFor,
} from './helpers.js';

let admin: string;
let alumno: string;
let mentor: string;

const EMAIL_ADMIN = 'test.coordinacion@academicos.udg.mx';

function cuerpoEvento(titulo: string, diasDesdeHoy = 10) {
  const inicio = new Date(Date.now() + diasDesdeHoy * 24 * 3600 * 1000);
  return {
    titulo,
    tipo: 'feria',
    ciclo: '2026B',
    descripcion: 'Feria de proyectos modulares.',
    inicio: inicio.toISOString(),
    fin: new Date(inicio.getTime() + 2 * 3600 * 1000).toISOString(),
    lugar: 'Módulo X',
  };
}

async function crearEvento(titulo: string, publicar: boolean, dias = 10) {
  const res = await request(app)
    .post('/api/admin/eventos')
    .set('Authorization', `Bearer ${admin}`)
    .send(cuerpoEvento(titulo, dias));
  expect(res.status).toBe(201);
  if (publicar) {
    const pub = await request(app)
      .post(`/api/admin/eventos/${res.body.id_evento}/publicar`)
      .set('Authorization', `Bearer ${admin}`);
    expect(pub.status).toBe(200);
  }
  return res.body as { id_evento: number; slug: string };
}

/** Flujo completo por HTTP: firma -> subida al proveedor -> registro. */
async function subirFotoHttp(idEvento: number, alt: string) {
  const firma = await request(app)
    .post('/api/media/firma')
    .set('Authorization', `Bearer ${admin}`)
    .send({ id_evento: idEvento, tipo_mime: 'image/png', bytes: PNG_1X1.length });
  expect(firma.status).toBe(201);

  const url = new URL(firma.body.url);
  let subida = request(app).post(url.pathname);
  for (const [k, v] of Object.entries(firma.body.campos as Record<string, string>)) {
    subida = subida.field(k, v);
  }
  const resSubida = await subida.attach('file', PNG_1X1, 'foto.png');
  expect(resSubida.status).toBe(201);

  const reg = await request(app)
    .post('/api/media')
    .set('Authorization', `Bearer ${admin}`)
    // El cliente intenta colar una URL: se ignora (no esta en el esquema).
    .send({ public_id: firma.body.public_id, texto_alt: alt, url: 'https://malicioso.test/x.png' });
  expect(reg.status).toBe(201);
  expect(reg.body.url).not.toContain('malicioso');
  return reg.body as { id_media: number; url: string };
}

/** Recorre el JSON y junta todas las llaves. */
function llaves(valor: unknown, acc = new Set<string>()): Set<string> {
  if (Array.isArray(valor)) valor.forEach((v) => llaves(v, acc));
  else if (valor && typeof valor === 'object') {
    for (const [k, v] of Object.entries(valor)) {
      acc.add(k);
      llaves(v, acc);
    }
  }
  return acc;
}

const LLAVES_PROHIBIDAS = [
  'email',
  'creado_por',
  'subido_por',
  'id_usuario',
  'id_usuario_accion',
  'proveedor_id',
  'estado',
  'id_portada',
  'votacion_abierta',
];

beforeAll(async () => {
  const { ids } = await sembrarUsuarios();
  admin = tokenFor(ids[CODES.AD], CODES.AD, 'admin');
  alumno = tokenFor(ids[CODES.A1], CODES.A1, 'alumno');
  mentor = tokenFor(ids[CODES.M1], CODES.M1, 'mentor');
  await pool.query(`UPDATE users SET email = $1 WHERE id = $2`, [EMAIL_ADMIN, ids[CODES.AD]]);
});

afterAll(async () => {
  await limpiarDatosDePrueba();
  await cerrarPool();
});

describe('RBAC de la vitrina', () => {
  const rutasAdmin: Array<[string, string, object?]> = [
    ['get', '/api/admin/eventos'],
    ['post', '/api/admin/eventos', cuerpoEvento('TEST-No deberia crearse')],
    ['get', '/api/admin/eventos/1'],
    ['put', '/api/admin/eventos/1', cuerpoEvento('TEST-No deberia editarse')],
    ['delete', '/api/admin/eventos/1'],
    ['post', '/api/admin/eventos/1/publicar'],
    ['post', '/api/admin/eventos/1/eliminar'],
    ['get', '/api/admin/media?estado=pendiente'],
    ['patch', '/api/admin/media/1', { accion: 'aprobar' }],
  ];

  for (const [quien, token] of [
    ['alumno', () => alumno],
    ['mentor', () => mentor],
  ] as const) {
    it.each(rutasAdmin)(`${quien}: %s %s responde 403`, async (metodo, ruta, cuerpo) => {
      const req = request(app)[metodo as 'get'](ruta).set('Authorization', `Bearer ${token()}`);
      const res = cuerpo ? await req.send(cuerpo) : await req;
      expect(res.status).toBe(403);
    });
  }

  it.each(rutasAdmin)('sin sesion: %s %s responde 401', async (metodo, ruta) => {
    const res = await request(app)[metodo as 'get'](ruta);
    expect(res.status).toBe(401);
  });

  it.each([
    ['alumno', () => alumno],
    ['mentor', () => mentor],
  ])('%s no puede pedir firma ni registrar fotos', async (_q, token) => {
    const firma = await request(app)
      .post('/api/media/firma')
      .set('Authorization', `Bearer ${token()}`)
      .send({ id_evento: 1, tipo_mime: 'image/png', bytes: 100 });
    expect(firma.status).toBe(403);
    const reg = await request(app)
      .post('/api/media')
      .set('Authorization', `Bearer ${token()}`)
      .send({ public_id: 'x', texto_alt: 'x' });
    expect(reg.status).toBe(403);
  });

  // Fase 2: la subida se abrio a proposito al alumno (solo para la ficha de su
  // equipo; lo cubre tests/fichas-rutas.test.ts). El mentor sigue fuera.
  it('mentor: la subida se corta en requireRole, antes de validar o llegar al service', async () => {
    // Cuerpo invalido a proposito: si el rol no se revisara en la ruta, la
    // validacion responderia 400 (o el service su propio 403).
    for (const ruta of ['/api/media/firma', '/api/media']) {
      const res = await request(app)
        .post(ruta)
        .set('Authorization', `Bearer ${mentor}`)
        .send({ basura: true });
      expect(res.status).toBe(403);
      expect(res.body.error).toBe('Se requiere rol: admin o alumno');
    }
  });

  it('pedir firma sin sesion responde 401', async () => {
    const res = await request(app)
      .post('/api/media/firma')
      .send({ id_evento: 1, tipo_mime: 'image/png', bytes: 100 });
    expect(res.status).toBe(401);
  });
});

describe('Rutas publicas: no exponen nada que no deban', () => {
  let publicado: { id_evento: number; slug: string };
  let borrador: { id_evento: number; slug: string };
  let archivado: { id_evento: number; slug: string };
  let aprobada: { id_media: number };
  const noVisibles: number[] = [];

  beforeAll(async () => {
    publicado = await crearEvento('TEST-Expo publica', true);
    borrador = await crearEvento('TEST-Expo en borrador', false);
    archivado = await crearEvento('TEST-Expo archivada', true);
    await request(app)
      .delete(`/api/admin/eventos/${archivado.id_evento}`)
      .set('Authorization', `Bearer ${admin}`)
      .expect(200);

    aprobada = await subirFotoHttp(publicado.id_evento, 'Stand del equipo ganador');
    // Portada del evento publico (prueba que no se filtre id_portada).
    await request(app)
      .put(`/api/admin/eventos/${publicado.id_evento}`)
      .set('Authorization', `Bearer ${admin}`)
      .send({ ...cuerpoEvento('TEST-Expo publica'), id_portada: aprobada.id_media })
      .expect(200);

    for (const estado of ['pendiente', 'rechazada', 'retirada']) {
      const r = await pool.query<{ id_media: number }>(
        `INSERT INTO media (url, tipo, texto_alt, id_evento, estado, subido_por)
         SELECT 'https://ejemplo.test/' || $2, 'foto', 'Foto ' || $2, $1, $2::estado_media, creado_por
         FROM eventos WHERE id_evento = $1
         RETURNING id_media`,
        [publicado.id_evento, estado],
      );
      noVisibles.push(r.rows[0].id_media);
    }
  });

  it('el listado solo trae eventos publicados, paginados de 12 en 12', async () => {
    const res = await request(app).get('/api/public/eventos');
    expect(res.status).toBe(200);
    expect(res.body.por_pagina).toBe(12);
    const slugs = (res.body.eventos as { slug: string }[]).map((e) => e.slug);
    expect(slugs).toContain(publicado.slug);
    expect(slugs).not.toContain(borrador.slug);
    expect(slugs).not.toContain(archivado.slug);
  });

  it('el detalle de un borrador o archivado responde 404', async () => {
    await request(app).get(`/api/public/eventos/${borrador.slug}`).expect(404);
    await request(app).get(`/api/public/eventos/${archivado.slug}`).expect(404);
  });

  it('el detalle solo trae fotos aprobadas', async () => {
    const res = await request(app).get(`/api/public/eventos/${publicado.slug}`);
    expect(res.status).toBe(200);
    const ids = (res.body.fotos as { id_media: number }[]).map((f) => f.id_media);
    expect(ids).toEqual([aprobada.id_media]);
    expect(res.body.portada).toMatchObject({ texto_alt: 'Stand del equipo ganador' });
    for (const id of noVisibles) expect(ids).not.toContain(id);
  });

  it('ni el listado ni el detalle exponen correos, ids de usuario ni datos internos', async () => {
    const respuestas = [
      await request(app).get('/api/public/eventos'),
      await request(app).get('/api/public/eventos?cuando=proximos'),
      await request(app).get(`/api/public/eventos/${publicado.slug}`),
    ];
    for (const res of respuestas) {
      const texto = JSON.stringify(res.body);
      expect(texto).not.toContain('@');
      expect(texto).not.toContain(EMAIL_ADMIN);
      const presentes = llaves(res.body);
      for (const k of LLAVES_PROHIBIDAS) expect(presentes.has(k), `llave ${k}`).toBe(false);
      // El id interno del evento tampoco sale: lo publico se identifica por slug.
      expect(presentes.has('id_evento')).toBe(false);
    }
  });

  it('rechaza fechas sin zona horaria explicita', async () => {
    const res = await request(app)
      .post('/api/admin/eventos')
      .set('Authorization', `Bearer ${admin}`)
      .send({
        ...cuerpoEvento('TEST-Sin zona'),
        inicio: '2027-03-20T10:00',
        fin: '2027-03-20T12:00',
      });
    expect(res.status).toBe(400);
    const conOffset = await request(app)
      .post('/api/admin/eventos')
      .set('Authorization', `Bearer ${admin}`)
      .send({
        ...cuerpoEvento('TEST-Con offset'),
        inicio: '2027-03-20T10:00:00-06:00',
        fin: '2027-03-20T12:00:00-06:00',
      });
    expect(conOffset.status).toBe(201);
    expect(conOffset.body.inicio).toBe('2027-03-20T16:00:00.000Z');
  });

  it('valida los filtros', async () => {
    await request(app).get('/api/public/eventos?page=abc').expect(400);
    await request(app).get('/api/public/eventos?tipo=concierto').expect(400);
    await request(app).get('/api/public/eventos?cuando=ayer').expect(400);
    const filtrado = await request(app).get('/api/public/eventos?tipo=taller&ciclo=2026B');
    expect(filtrado.status).toBe(200);
    expect((filtrado.body.eventos as { slug: string }[]).map((e) => e.slug)).not.toContain(
      publicado.slug,
    );
  });

  it('solicitar retiro sin sesion oculta la foto de inmediato', async () => {
    const otra = await subirFotoHttp(publicado.id_evento, 'Público en la feria');
    const res = await request(app)
      .post(`/api/media/${otra.id_media}/solicitar-retiro`)
      .send({ motivo: 'Aparezco en la foto' });
    expect(res.status).toBe(202);

    const detalle = await request(app).get(`/api/public/eventos/${publicado.slug}`);
    const ids = (detalle.body.fotos as { id_media: number }[]).map((f) => f.id_media);
    expect(ids).not.toContain(otra.id_media);

    // Aparece en la cola de retiradas de la coordinacion, con su motivo.
    const cola = await request(app)
      .get('/api/admin/media?estado=retirada')
      .set('Authorization', `Bearer ${admin}`);
    const fila = (cola.body as { id_media: number; motivo_retiro: string }[]).find(
      (f) => f.id_media === otra.id_media,
    );
    expect(fila?.motivo_retiro).toBe('Solicitud de retiro: Aparezco en la foto');

    // Y la coordinacion la restaura.
    await request(app)
      .patch(`/api/admin/media/${otra.id_media}`)
      .set('Authorization', `Bearer ${admin}`)
      .send({ accion: 'aprobar' })
      .expect(200);
  });

  it('solicitar retiro de una foto no visible responde 404', async () => {
    await request(app).post(`/api/media/${noVisibles[0]}/solicitar-retiro`).send({}).expect(404);
  });

  it('la foto subida se sirve desde el proveedor falso', async () => {
    const url = new URL(aprobada.url);
    const res = await request(app).get(url.pathname);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.headers['cross-origin-resource-policy']).toBe('cross-origin');
  });
});

// ─── Limites de retiro en Postgres ─────────────────────────────────────────
// Con NODE_ENV=test los limites vienen apagados; aqui se encienden. El conteo
// vive en la base (retiro_solicitudes), no en memoria: es el mismo para todas
// las instancias sin servidor de Vercel.

/** IPs que usan estas pruebas: la de supertest (loopback) y unas ficticias. */
const IPS_LOOPBACK = ['::ffff:127.0.0.1', '127.0.0.1', '::1'];
const ipFicticia = (n: number) => `203.0.113.${n}`;
const IPS_DE_PRUEBA = [...IPS_LOOPBACK, ...Array.from({ length: 20 }, (_, i) => ipFicticia(i + 1))];

async function borrarSolicitudesDePrueba() {
  await pool.query(`DELETE FROM retiro_solicitudes WHERE ip_hash = ANY($1)`, [
    IPS_DE_PRUEBA.map((ip) => hashDeIp(ip)),
  ]);
}

async function fotosVisibles(slug: string): Promise<number[]> {
  const res = await request(app).get(`/api/public/eventos/${slug}`);
  expect(res.status).toBe(200);
  return (res.body.fotos as { id_media: number }[]).map((f) => f.id_media);
}

describe('Limites de solicitudes de retiro (Postgres, encendidos en esta prueba)', () => {
  beforeAll(() => activarLimitesRetiro(true));
  afterAll(async () => {
    activarLimitesRetiro(false);
    await borrarSolicitudesDePrueba();
  });
  beforeEach(borrarSolicitudesDePrueba);

  it('por IP: la sexta solicitud en 15 minutos responde 429 y no oculta la foto', async () => {
    // Fotos repartidas en dos eventos para no tocar el freno por evento.
    const a = await crearEvento('TEST-Limite IP A', true);
    const b = await crearEvento('TEST-Limite IP B', true);
    const fotos = [];
    for (let i = 0; i < 3; i++) fotos.push(await subirFotoHttp(a.id_evento, `Foto A${i}`));
    for (let i = 0; i < 3; i++) fotos.push(await subirFotoHttp(b.id_evento, `Foto B${i}`));

    for (const f of fotos.slice(0, 5)) {
      const res = await request(app).post(`/api/media/${f.id_media}/solicitar-retiro`).send({});
      expect(res.status).toBe(202);
      expect(res.body.resultado).toBe('oculta');
    }
    const sexta = fotos[5];
    const res = await request(app).post(`/api/media/${sexta.id_media}/solicitar-retiro`).send({});
    expect(res.status).toBe(429);
    expect(res.body.code).toBe('RATE_LIMITED');
    expect(await fotosVisibles(b.slug)).toContain(sexta.id_media);

    // El conteo esta en la base, con la IP en hash: nunca la IP en claro.
    const filas = await pool.query<{ ip_hash: string }>(
      `SELECT ip_hash FROM retiro_solicitudes WHERE id_media = ANY($1)`,
      [fotos.map((f) => f.id_media)],
    );
    expect(filas.rows).toHaveLength(5);
    for (const f of filas.rows) {
      expect(f.ip_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(f.ip_hash).not.toContain('127');
    }

    // Otra IP no esta limitada por las solicitudes de esta.
    await expect(solicitarRetiro(sexta.id_media, null, null, ipFicticia(1))).resolves.toBe(
      'oculta',
    );
  });

  it('por IP: las solicitudes sobre fotos no visibles (404) tambien cuentan', async () => {
    const ev = await crearEvento('TEST-Limite IP 404', true);
    const foto = await subirFotoHttp(ev.id_evento, 'Foto visible');
    for (let i = 0; i < 5; i++) {
      await request(app).post('/api/media/999999999/solicitar-retiro').send({}).expect(404);
    }
    await request(app).post(`/api/media/${foto.id_media}/solicitar-retiro`).send({}).expect(429);
  });

  it('freno por evento: desde la sexta solicitud en una hora, la foto sigue visible y queda como "retiro solicitado"', async () => {
    const ev = await crearEvento('TEST-Freno global', true);
    const fotos = [];
    for (let i = 0; i <= LIMITE_RETIROS_POR_EVENTO + 1; i++) {
      fotos.push(await subirFotoHttp(ev.id_evento, `Foto del freno ${i}`));
    }

    // Cinco IPs distintas: cada una oculta su foto al instante.
    for (let i = 0; i < LIMITE_RETIROS_POR_EVENTO; i++) {
      expect(await solicitarRetiro(fotos[i].id_media, `Motivo ${i}`, null, ipFicticia(i + 1))).toBe(
        'oculta',
      );
    }

    // La sexta (otra IP, por HTTP): se acepta pero la foto NO se oculta.
    const sexta = fotos[LIMITE_RETIROS_POR_EVENTO];
    const res = await request(app)
      .post(`/api/media/${sexta.id_media}/solicitar-retiro`)
      .send({ motivo: 'Soy yo' });
    expect(res.status).toBe(202);
    expect(res.body.resultado).toBe('en_revision');
    expect(res.body.message).toMatch(/sigue visible/);
    const visibles = await fotosVisibles(ev.slug);
    expect(visibles).toContain(sexta.id_media);

    // Y la septima, tambien frenada.
    const septima = fotos[LIMITE_RETIROS_POR_EVENTO + 1];
    expect(await solicitarRetiro(septima.id_media, null, null, ipFicticia(15))).toBe('en_revision');

    // La coordinacion las ve en su propia cola, con el motivo.
    const cola = await request(app)
      .get('/api/admin/media?estado=retiro_solicitado')
      .set('Authorization', `Bearer ${admin}`);
    expect(cola.status).toBe(200);
    const filas = cola.body as { id_media: number; estado: string; motivo_retiro: string }[];
    const fila = filas.find((f) => f.id_media === sexta.id_media);
    expect(fila).toMatchObject({
      estado: 'aprobada',
      motivo_retiro: 'Solicitud de retiro: Soy yo',
    });
    expect(filas.map((f) => f.id_media)).toContain(septima.id_media);

    // Decide: mantener una (sigue visible, sale de la cola) y retirar la otra.
    await request(app)
      .patch(`/api/admin/media/${sexta.id_media}`)
      .set('Authorization', `Bearer ${admin}`)
      .send({ accion: 'mantener' })
      .expect(200);
    await request(app)
      .patch(`/api/admin/media/${septima.id_media}`)
      .set('Authorization', `Bearer ${admin}`)
      .send({ accion: 'retirar' })
      .expect(200);

    const despues = await fotosVisibles(ev.slug);
    expect(despues).toContain(sexta.id_media);
    expect(despues).not.toContain(septima.id_media);
    const colaDespues = await request(app)
      .get('/api/admin/media?estado=retiro_solicitado')
      .set('Authorization', `Bearer ${admin}`);
    const ids = (colaDespues.body as { id_media: number }[]).map((f) => f.id_media);
    expect(ids).not.toContain(sexta.id_media);
    expect(ids).not.toContain(septima.id_media);

    // "mantener" sin solicitud pendiente es un conflicto.
    await request(app)
      .patch(`/api/admin/media/${sexta.id_media}`)
      .set('Authorization', `Bearer ${admin}`)
      .send({ accion: 'mantener' })
      .expect(409);
  });

  it('la limpieza borra las solicitudes de mas de 24 h y conserva las recientes', async () => {
    const vieja = hashDeIp(ipFicticia(20));
    const reciente = hashDeIp(ipFicticia(19));
    await pool.query(
      `INSERT INTO retiro_solicitudes (ip_hash, id_media, id_evento, fecha)
       VALUES ($1, 1, NULL, now() - interval '25 hours'), ($2, 1, NULL, now() - interval '23 hours')`,
      [vieja, reciente],
    );
    expect(await limpiarSolicitudesDeRetiro()).toBeGreaterThanOrEqual(1);
    const quedan = await pool.query<{ ip_hash: string }>(
      `SELECT ip_hash FROM retiro_solicitudes WHERE ip_hash = ANY($1)`,
      [[vieja, reciente]],
    );
    expect(quedan.rows.map((r) => r.ip_hash)).toEqual([reciente]);
  });
});

describe('GET /public/eventos: ciclo y página', () => {
  it('un ciclo inválido responde 400 en español, igual que /public/fichas', async () => {
    for (const ruta of ['/api/public/eventos', '/api/public/fichas']) {
      for (const ciclo of ['2026C', '26B', 'abcde', '2026BB', '2026B; DROP']) {
        const res = await request(app).get(ruta).query({ ciclo });
        expect(res.status, `${ruta}?ciclo=${ciclo}`).toBe(400);
        expect(res.body.error).toContain('El ciclo debe tener el formato 2026A o 2026B');
      }
    }
  });

  it('un ciclo en minúsculas o con espacios se normaliza', async () => {
    const res = await request(app).get('/api/public/eventos').query({ ciclo: ' 2026b ' });
    expect(res.status).toBe(200);
  });

  it('una página que no es número responde 400 con un mensaje claro', async () => {
    for (const page of ['abc', '0', '-1', '1.5', '1234567890']) {
      const res = await request(app).get('/api/public/eventos').query({ page });
      expect(res.status, `page=${page}`).toBe(400);
      expect(res.body.error).toContain('la página debe ser un número entero mayor que 0');
    }
  });

  it('una página mayor que la última, habiendo resultados, responde 404 y dice cuántas hay', async () => {
    await crearEvento('TEST-Evento para paginar', true);
    let probadas = 0;
    for (const ruta of ['/api/public/eventos', '/api/public/fichas']) {
      const primera = await request(app).get(ruta);
      expect(primera.status).toBe(200);
      if (primera.body.total === 0) continue; // sin resultados no hay última página que rebasar
      probadas++;
      const paginas = primera.body.total_paginas as number;
      expect(
        (
          await request(app)
            .get(ruta)
            .query({ page: String(paginas) })
        ).status,
      ).toBe(200);
      for (const page of [paginas + 1, 99999]) {
        const res = await request(app)
          .get(ruta)
          .query({ page: String(page) });
        expect(res.status, `${ruta}?page=${page}`).toBe(404);
        expect(res.body.code).toBe('PAGINA_INEXISTENTE');
        expect(res.body.error).toBe(
          `La página ${page} no existe; hay ${paginas} ${paginas === 1 ? 'página' : 'páginas'}`,
        );
      }
    }
    expect(probadas).toBeGreaterThan(0);
  });

  it('sin resultados: 200 con la lista vacía y total_paginas = 1, en eventos y fichas', async () => {
    // Ningún evento ni ficha es del ciclo 1990A: la consulta no trae nada.
    for (const [ruta, lista] of [
      ['/api/public/eventos', 'eventos'],
      ['/api/public/fichas', 'fichas'],
    ] as const) {
      for (const page of ['1', '5']) {
        const res = await request(app).get(ruta).query({ ciclo: '1990A', page });
        expect(res.status, `${ruta}?page=${page}`).toBe(200);
        expect(res.body[lista]).toEqual([]);
        expect(res.body.total).toBe(0);
        expect(res.body.total_paginas).toBe(1);
      }
    }
  });
});

describe('Mensajes de validación en español en toda la API', () => {
  // Palabras que delatan un mensaje de zod (u otro) sin traducir.
  const INGLES =
    /\b(Invalid|expected|received|Required|must|Too (big|small)|Unrecognized|characters|string|number|boolean|undefined|array|object|int)\b/;

  const casos: [string, 'get' | 'post' | 'put' | 'patch', string, boolean, object | undefined][] = [
    ['cuerpo vacío al crear evento', 'post', '/api/admin/eventos', true, {}],
    [
      'tipos equivocados al crear evento',
      'post',
      '/api/admin/eventos',
      true,
      { titulo: 5, tipo: 'congreso', ciclo: ['2026B'], inicio: 3, fin: true, id_portada: -1.5 },
    ],
    [
      'agenda con tipos equivocados',
      'put',
      '/api/admin/eventos/1/proyectos',
      true,
      { proyectos: [{ id_ficha: 'x' }] },
    ],
    [
      'moderación con acción desconocida',
      'patch',
      '/api/admin/media/1',
      true,
      { accion: 'borrar' },
    ],
    [
      'firma con tipos equivocados',
      'post',
      '/api/media/firma',
      true,
      { id_evento: 'uno', bytes: -1 },
    ],
    ['id no numérico', 'get', '/api/admin/eventos/abc', true, undefined],
    ['slug inválido', 'get', '/api/public/eventos/NO_VALIDO', false, undefined],
    [
      'query de fichas inválida',
      'get',
      '/api/public/fichas?area=abc&orden=x&destacados=talvez',
      false,
      undefined,
    ],
  ];

  it.each(casos)('%s: 400 sin inglés', async (_nombre, metodo, ruta, conSesion, cuerpo) => {
    let req = request(app)[metodo](ruta);
    if (conSesion) req = req.set('Authorization', `Bearer ${admin}`);
    const res = cuerpo ? await req.send(cuerpo) : await req;
    expect(res.status).toBe(400);
    expect(typeof res.body.error).toBe('string');
    expect(res.body.error, res.body.error).not.toMatch(INGLES);
  });
});

describe('Eliminar un evento que nunca se publicó', () => {
  const eliminar = (id: number, token = admin) =>
    request(app).post(`/api/admin/eventos/${id}/eliminar`).set('Authorization', `Bearer ${token}`);

  async function filaDeLista(id: number) {
    const lista = await request(app)
      .get('/api/admin/eventos')
      .set('Authorization', `Bearer ${admin}`);
    return (lista.body as { id_evento: number; publicado_alguna_vez: boolean }[]).find(
      (e) => e.id_evento === id,
    );
  }

  it('un borrador se elimina con sus fotos, portada y firmas, y queda en la auditoría', async () => {
    const ev = await crearEvento('TEST-Borrador para eliminar', false);
    const foto = await subirFotoHttp(ev.id_evento, 'Foto de un borrador');
    await pool.query(`UPDATE eventos SET id_portada = $2 WHERE id_evento = $1`, [
      ev.id_evento,
      foto.id_media,
    ]);
    expect((await filaDeLista(ev.id_evento))?.publicado_alguna_vez).toBe(false);

    expect((await eliminar(ev.id_evento)).status).toBe(204);

    await request(app)
      .get(`/api/admin/eventos/${ev.id_evento}`)
      .set('Authorization', `Bearer ${admin}`)
      .expect(404);
    const quedan = await pool.query(
      `SELECT (SELECT COUNT(*) FROM media WHERE id_evento = $1)::int AS media,
              (SELECT COUNT(*) FROM media_firmas WHERE id_evento = $1)::int AS firmas`,
      [ev.id_evento],
    );
    expect(quedan.rows[0]).toEqual({ media: 0, firmas: 0 });

    const aud = await pool.query<{
      estado_anterior: string;
      estado_nuevo: string;
      comentario: string;
    }>(
      `SELECT estado_anterior, estado_nuevo, comentario FROM vitrina_auditoria
       WHERE entidad = 'evento' AND id_entidad = $1 ORDER BY id_auditoria DESC LIMIT 1`,
      [ev.id_evento],
    );
    expect(aud.rows[0]).toMatchObject({ estado_anterior: 'borrador', estado_nuevo: 'eliminado' });
    expect(aud.rows[0].comentario).toContain('TEST-Borrador para eliminar');
  });

  it('un borrador archivado sin publicarse también se elimina', async () => {
    const ev = await crearEvento('TEST-Archivado sin publicar', false);
    await request(app)
      .delete(`/api/admin/eventos/${ev.id_evento}`)
      .set('Authorization', `Bearer ${admin}`)
      .expect(200);
    expect((await eliminar(ev.id_evento)).status).toBe(204);
  });

  it('un evento publicado, o publicado y luego archivado, responde 409 y no se toca', async () => {
    const pub = await crearEvento('TEST-Publicado no se elimina', true);
    const res = await eliminar(pub.id_evento);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('EVENTO_PUBLICADO_ANTES');

    const arch = await crearEvento('TEST-Publicado y archivado', true);
    await request(app)
      .delete(`/api/admin/eventos/${arch.id_evento}`)
      .set('Authorization', `Bearer ${admin}`)
      .expect(200);
    expect((await eliminar(arch.id_evento)).status).toBe(409);

    for (const id of [pub.id_evento, arch.id_evento]) {
      expect((await filaDeLista(id))?.publicado_alguna_vez).toBe(true);
      await request(app)
        .get(`/api/admin/eventos/${id}`)
        .set('Authorization', `Bearer ${admin}`)
        .expect(200);
    }
  });

  it('basta una de las dos señales para negarse: estado publicado o auditoría de publicación', async () => {
    // Estado publicado sin fila de auditoría (p. ej. un dato cargado a mano).
    const sinAuditoria = await crearEvento('TEST-Publicado sin auditoria', false);
    await pool.query(`UPDATE eventos SET estado = 'publicado' WHERE id_evento = $1`, [
      sinAuditoria.id_evento,
    ]);
    expect((await eliminar(sinAuditoria.id_evento)).status).toBe(409);
    expect((await filaDeLista(sinAuditoria.id_evento))?.publicado_alguna_vez).toBe(true);

    // Borrador cuya auditoría dice que estuvo publicado.
    const conAuditoria = await crearEvento('TEST-Borrador con auditoria de publicacion', false);
    await pool.query(
      `INSERT INTO vitrina_auditoria (entidad, id_entidad, estado_anterior, estado_nuevo, comentario)
       VALUES ('evento', $1, 'borrador', 'publicado', 'TEST-publicación previa')`,
      [conAuditoria.id_evento],
    );
    expect((await eliminar(conAuditoria.id_evento)).status).toBe(409);
    expect((await filaDeLista(conAuditoria.id_evento))?.publicado_alguna_vez).toBe(true);
  });

  it('un evento que no existe responde 404; alumno y mentor 403; sin sesión 401', async () => {
    expect((await eliminar(2147483000)).status).toBe(404);
    const ev = await crearEvento('TEST-Solo coordinacion elimina', false);
    expect((await eliminar(ev.id_evento, alumno)).status).toBe(403);
    expect((await eliminar(ev.id_evento, mentor)).status).toBe(403);
    await request(app).post(`/api/admin/eventos/${ev.id_evento}/eliminar`).expect(401);
  });
});
