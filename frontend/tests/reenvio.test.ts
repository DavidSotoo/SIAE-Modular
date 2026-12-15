// Pruebas de la función de reenvío de /api en Preview (api/reenvio.ts).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  crearReenvio,
  destinoDelBackend,
  validarRuta,
  urlDeDestino,
  ID_PROYECTO_BACKEND,
  LIMITE_JSON,
  LIMITE_OTROS,
  TIEMPO_LIMITE_MS,
  type Dependencias,
} from '../api/reenvio.ts';

// ─── Utilidades ─────────────────────────────────────────────────────────

const HOST_BACKEND = 'siae-modular-git-fix-pre-a1b2c3-angelstoodelgado-8481s-projects.vercel.app';
const TOKEN = 'token-oidc-de-prueba-NO-DEBE-SALIR';
const FRONT =
  'https://siae-modular-front-git-fix-pre-d4e5f6-angelstoodelgado-8481s-projects.vercel.app';

function relacionados(branch: string, id = ID_PROYECTO_BACKEND): string {
  return JSON.stringify([
    {
      project: { id, name: 'siae-modular' },
      production: { alias: 'siae-modular.vercel.app' },
      preview: { branch },
    },
  ]);
}

interface Llamada {
  url: string;
  init: RequestInit;
}

function preparar(
  opciones: {
    env?: Record<string, string | undefined>;
    respuesta?: (url: string, init: RequestInit) => Promise<Response> | Response;
    tiempoLimiteMs?: number;
  } = {},
) {
  const llamadas: Llamada[] = [];
  const avisos: string[] = [];
  const deps: Dependencias = {
    env: opciones.env ?? {
      VERCEL_ENV: 'preview',
      VERCEL_RELATED_PROJECTS: relacionados(HOST_BACKEND),
    },
    fetch: (async (entrada: string | URL | Request, init?: RequestInit) => {
      const url = String(entrada);
      llamadas.push({ url, init: init ?? {} });
      return opciones.respuesta
        ? opciones.respuesta(url, init ?? {})
        : Response.json({ ok: true }, { status: 200 });
    }) as typeof fetch,
    avisar: (m) => avisos.push(m),
    tiempoLimiteMs: opciones.tiempoLimiteMs,
  };
  return { reenviar: crearReenvio(deps), llamadas, avisos };
}

function peticion(ruta: string, init: RequestInit = {}): Request {
  const headers = new Headers(init.headers);
  if (!headers.has('x-vercel-oidc-token')) headers.set('x-vercel-oidc-token', TOKEN);
  return new Request(`${FRONT}${ruta}`, { ...init, headers });
}

async function cuerpoJson(r: Response): Promise<{ error?: string; code?: string }> {
  return (await r.json()) as { error?: string; code?: string };
}

// ─── Entorno ────────────────────────────────────────────────────────────

describe('solo existe en Preview', () => {
  for (const VERCEL_ENV of ['production', 'development', undefined]) {
    test(`con VERCEL_ENV=${String(VERCEL_ENV)} responde 404 sin tocar el backend`, async () => {
      const { reenviar, llamadas } = preparar({
        env: { VERCEL_ENV, VERCEL_RELATED_PROJECTS: relacionados(HOST_BACKEND) },
      });
      const r = await reenviar(peticion('/api/public/fichas'));
      assert.equal(r.status, 404);
      assert.equal(llamadas.length, 0);
    });
  }

  test('en Preview reenvía al alias de rama del backend', async () => {
    const { reenviar, llamadas } = preparar();
    const r = await reenviar(peticion('/api/public/fichas?q=robot&pagina=2'));
    assert.equal(r.status, 200);
    assert.equal(llamadas.length, 1);
    assert.equal(llamadas[0]?.url, `https://${HOST_BACKEND}/api/public/fichas?q=robot&pagina=2`);
  });
});

// ─── Destino ────────────────────────────────────────────────────────────

describe('destino: solo de VERCEL_RELATED_PROJECTS', () => {
  test('acepta los alias reales recortados por Vercel', () => {
    for (const host of [
      'siae-modular-git-feat-vi-58cae0-angelstoodelgado-8481s-projects.vercel.app',
      'siae-modular-git-fix-jwt-208103-angelstoodelgado-8481s-projects.vercel.app',
    ]) {
      assert.deepEqual(destinoDelBackend({ VERCEL_RELATED_PROJECTS: relacionados(host) }), {
        ok: true,
        host,
      });
    }
  });

  const hostsAjenos = [
    'siae-modular-git-x-angelstoodelgado-8481s-projects.vercel.app.evil.com',
    'siae-modular-git-x-otro-equipo.vercel.app',
    'evil-siae-modular-git-x-angelstoodelgado-8481s-projects.vercel.app',
    'siae-modular-front-git-x-angelstoodelgado-8481s-projects.vercel.app',
    'siae-modular-git-x-angelstoodelgado-8481s-projects.vercel.app:8443',
    'evil.com/siae-modular-git-x-angelstoodelgado-8481s-projects.vercel.app',
    'siae-modular-git--angelstoodelgado-8481s-projects.vercel.app',
    // Etiqueta de más de 63 caracteres: no es un alias que Vercel genere.
    `siae-modular-git-${'a'.repeat(20)}-angelstoodelgado-8481s-projects.vercel.app`,
  ];
  for (const host of hostsAjenos) {
    test(`rechaza el host ${host}`, () => {
      assert.equal(destinoDelBackend({ VERCEL_RELATED_PROJECTS: relacionados(host) }).ok, false);
    });
  }

  test('busca el backend por ID de proyecto, no por nombre', () => {
    const env = { VERCEL_RELATED_PROJECTS: relacionados(HOST_BACKEND, 'prj_otro') };
    assert.equal(destinoDelBackend(env).ok, false);
  });

  test('sin VERCEL_RELATED_PROJECTS, o inválida, no hay destino', () => {
    assert.equal(destinoDelBackend({}).ok, false);
    assert.equal(destinoDelBackend({ VERCEL_RELATED_PROJECTS: '{no json' }).ok, false);
    assert.equal(destinoDelBackend({ VERCEL_RELATED_PROJECTS: '{}' }).ok, false);
    assert.equal(destinoDelBackend({ VERCEL_RELATED_PROJECTS: '[null, 3]' }).ok, false);
  });

  test('sin destino responde 503 en español sin tocar el backend', async () => {
    const { reenviar, llamadas, avisos } = preparar({ env: { VERCEL_ENV: 'preview' } });
    const r = await reenviar(peticion('/api/public/fichas'));
    assert.equal(r.status, 503);
    assert.match((await cuerpoJson(r)).error ?? '', /vista previa/);
    assert.equal(llamadas.length, 0);
    assert.equal(avisos.length, 1);
  });

  test('ignora Host, X-Forwarded-Host y la query para elegir destino', async () => {
    const { reenviar, llamadas } = preparar();
    const r = await reenviar(
      new Request('https://evil.com/api/public/fichas?host=evil.com&url=https://evil.com', {
        headers: {
          host: 'evil.com',
          'x-forwarded-host': 'evil.com',
          'x-vercel-oidc-token': TOKEN,
        },
      }),
    );
    assert.equal(r.status, 200);
    const destino = new URL(llamadas[0]?.url ?? '');
    assert.equal(destino.host, HOST_BACKEND);
    assert.equal(destino.pathname, '/api/public/fichas');
  });
});

// ─── Ruta ───────────────────────────────────────────────────────────────

describe('ruta', () => {
  test('acepta rutas normales de /api/ con su query', () => {
    assert.deepEqual(validarRuta(`${FRONT}/api/public/fichas?q=a%2Fb&x=1`), {
      ok: true,
      rutaYQuery: '/api/public/fichas?q=a%2Fb&x=1',
    });
    assert.deepEqual(validarRuta('/api/proyectos/12'), {
      ok: true,
      rutaYQuery: '/api/proyectos/12',
    });
  });

  test('descarta el fragmento', () => {
    assert.deepEqual(validarRuta('/api/x?a=1#frag'), { ok: true, rutaYQuery: '/api/x?a=1' });
    assert.deepEqual(validarRuta('/api/x#frag'), { ok: true, rutaYQuery: '/api/x' });
  });

  for (const ruta of ['/', '/index.html', '/apix/a', '/api', '/API/x', `${FRONT}/vitrina`]) {
    test(`fuera de /api/ (${ruta}) es 404`, () => {
      const r = validarRuta(ruta);
      assert.equal(r.ok, false);
      assert.equal(!r.ok && r.status, 404);
    });
  }

  const maliciosas = [
    '/api/../admin',
    '/api/x/../../etc',
    '/api/..',
    '/api/x\\..\\y',
    '/api\\evil',
    '/api/%2e%2e/x',
    '/api/%2E%2e/x',
    '/api/x%2fy',
    '/api/%2F%2Fevil.com',
    '/api/x%5cy',
    '/api/%252e%252e/x',
    '/api/x%00',
    '/api/https://evil.com',
    '/api/http:%2f%2fevil.com',
    '/api/https%3A%2F%2Fevil.com',
    '/api/user@evil.com',
    '/api/x y',
    '/api/x\ty',
  ];
  for (const ruta of maliciosas) {
    test(`rechaza con 400: ${JSON.stringify(ruta)}`, () => {
      const r = validarRuta(ruta);
      assert.equal(r.ok, false);
      assert.equal(!r.ok && r.status, 400);
    });
  }

  // En Vercel la doble barra no llega a la función: la plataforma la colapsa
  // antes (GET /api//public/fichas queda como /api/public/fichas en los
  // Request Logs). Aquí solo se prueba el filtro con la ruta tal como
  // llegaría si no estuviera normalizada.
  for (const ruta of ['/api//public/fichas', '/api//evil.com/x', '/api/x//y']) {
    test(`validarRuta, ruta sin normalizar con "//": 400 (${ruta})`, () => {
      const r = validarRuta(ruta);
      assert.equal(r.ok, false);
      assert.equal(!r.ok && r.status, 400);
    });
  }

  test('ninguna ruta maliciosa llega al backend desde el manejador', async () => {
    const { reenviar, llamadas } = preparar();
    for (const ruta of maliciosas.filter((r) => !/[\s\\]/.test(r))) {
      const r = await reenviar(peticion(ruta));
      assert.ok(r.status === 400 || r.status === 404, `${ruta} → ${r.status}`);
    }
    assert.equal(llamadas.length, 0);
  });

  test('urlDeDestino no deja cambiar de host ni de ruta', () => {
    assert.equal(
      urlDeDestino(HOST_BACKEND, '/api/x?y=1')?.href,
      `https://${HOST_BACKEND}/api/x?y=1`,
    );
    assert.equal(urlDeDestino(HOST_BACKEND, '@evil.com/api/x'), null);
    assert.equal(urlDeDestino(HOST_BACKEND, '.evil.com/api/x'), null);
    assert.equal(urlDeDestino(HOST_BACKEND, ':8443/api/x'), null);
    assert.equal(urlDeDestino(HOST_BACKEND, '/api/../x'), null);
    assert.equal(urlDeDestino(HOST_BACKEND, '/otra'), null);
  });
});

// ─── Cabeceras ──────────────────────────────────────────────────────────

describe('cabeceras', () => {
  test('reenvía método, cuerpo, Content-Type y Authorization; nada más', async () => {
    const { reenviar, llamadas } = preparar();
    const cuerpo = JSON.stringify({ nombre: 'TEST-x' });
    await reenviar(
      peticion('/api/proyectos', {
        method: 'POST',
        body: cuerpo,
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer jwt-de-la-app',
          cookie: '_vercel_jwt=sesion-de-vercel',
          host: 'evil.com',
          'x-forwarded-for': '1.2.3.4',
          'x-forwarded-host': 'evil.com',
          'x-forwarded-proto': 'http',
          'x-real-ip': '1.2.3.4',
          connection: 'keep-alive, x-secreta',
          'keep-alive': 'timeout=5',
          te: 'trailers',
          upgrade: 'websocket',
          'proxy-authorization': 'Basic abc',
          'x-vercel-protection-bypass': 'nunca',
          'x-secreta': 'no',
        },
      }),
    );
    const { init } = llamadas[0] ?? { init: {} };
    assert.equal(init.method, 'POST');
    assert.equal(new TextDecoder().decode(init.body as ArrayBuffer), cuerpo);
    assert.equal(init.redirect, 'manual');
    const enviadas = new Headers(init.headers);
    assert.deepEqual([...enviadas.keys()].sort(), [
      'authorization',
      'content-type',
      'x-vercel-trusted-oidc-idp-token',
    ]);
    assert.equal(enviadas.get('authorization'), 'Bearer jwt-de-la-app');
    assert.equal(enviadas.get('x-vercel-trusted-oidc-idp-token'), TOKEN);
  });

  test('a la respuesta le quita Set-Cookie y las hop-by-hop; conserva el resto', async () => {
    const { reenviar } = preparar({
      respuesta: () =>
        new Response('{"ok":true}', {
          status: 201,
          headers: [
            ['content-type', 'application/json'],
            ['set-cookie', 'a=1'],
            ['set-cookie', 'b=2'],
            ['connection', 'x-propia'],
            ['x-propia', 'hop'],
            ['keep-alive', 'timeout=5'],
            ['x-request-id', 'abc'],
            ['x-vercel-trusted-oidc-idp-token', TOKEN],
          ],
        }),
    });
    const r = await reenviar(peticion('/api/x'));
    assert.equal(r.status, 201);
    assert.equal(r.headers.get('set-cookie'), null);
    assert.equal(r.headers.get('connection'), null);
    assert.equal(r.headers.get('keep-alive'), null);
    assert.equal(r.headers.get('x-propia'), null);
    assert.equal(r.headers.get('x-vercel-trusted-oidc-idp-token'), null);
    assert.equal(r.headers.get('x-request-id'), 'abc');
    assert.equal(r.headers.get('content-type'), 'application/json');
    assert.deepEqual(await r.json(), { ok: true });
  });

  test('pasa tal cual los errores del backend (401, 500)', async () => {
    for (const status of [401, 403, 404, 500]) {
      const { reenviar } = preparar({
        respuesta: () => Response.json({ error: 'x', code: 'Y' }, { status }),
      });
      const r = await reenviar(peticion('/api/x'));
      assert.equal(r.status, status);
      assert.deepEqual(await r.json(), { error: 'x', code: 'Y' });
    }
  });

  test('una redirección del backend no se sigue ni se pasa: 502', async () => {
    const { reenviar } = preparar({
      respuesta: () =>
        new Response(null, { status: 302, headers: { location: 'https://vercel.com/sso' } }),
    });
    const r = await reenviar(peticion('/api/x'));
    assert.equal(r.status, 502);
    assert.equal(r.headers.get('location'), null);
  });

  test('métodos raros: 405 sin tocar el backend', async () => {
    const { reenviar, llamadas } = preparar();
    const r = await reenviar(peticion('/api/x', { method: 'PROPFIND' }));
    assert.equal(r.status, 405);
    assert.equal(llamadas.length, 0);
  });
});

// ─── Cuerpo ─────────────────────────────────────────────────────────────

describe('límite de cuerpo', () => {
  test('JSON: el mismo tope que el backend (100 KB)', async () => {
    const { reenviar, llamadas } = preparar();
    const justo = await reenviar(
      peticion('/api/x', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: 'a'.repeat(LIMITE_JSON),
      }),
    );
    assert.equal(justo.status, 200);
    const grande = await reenviar(
      peticion('/api/x', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: 'a'.repeat(LIMITE_JSON + 1),
      }),
    );
    assert.equal(grande.status, 413);
    assert.match((await cuerpoJson(grande)).error ?? '', /demasiado grande/);
    assert.equal(llamadas.length, 1);
  });

  test('corta un cuerpo sin Content-Length en cuanto pasa del tope', async () => {
    const { reenviar, llamadas } = preparar();
    let enviados = 0;
    const flujo = new ReadableStream<Uint8Array>({
      pull(c) {
        enviados += 1;
        c.enqueue(new Uint8Array(32 * 1024));
        if (enviados > 1000) c.close();
      },
    });
    const r = await reenviar(
      peticion('/api/x', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: flujo,
        duplex: 'half',
      } as RequestInit),
    );
    assert.equal(r.status, 413);
    assert.ok(enviados < 10, `leyó ${enviados} trozos`);
    assert.equal(llamadas.length, 0);
  });

  test('un Content-Length declarado mayor al tope se rechaza antes de leer', async () => {
    const { reenviar, llamadas } = preparar();
    const r = await reenviar(
      peticion('/api/x', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'content-length': String(LIMITE_JSON + 1) },
        body: '{}',
      }),
    );
    assert.equal(r.status, 413);
    assert.equal(llamadas.length, 0);
  });

  test('un PDF de 4 MB (tope de multer) pasa; más de 4.5 MB no', async () => {
    const { reenviar } = preparar();
    const tipo = 'multipart/form-data; boundary=x';
    const pdf = await reenviar(
      peticion('/api/proyectos/1/protocolo', {
        method: 'POST',
        headers: { 'content-type': tipo },
        body: new Uint8Array(4 * 1024 * 1024 + 500),
      }),
    );
    assert.equal(pdf.status, 200);
    const enorme = await reenviar(
      peticion('/api/proyectos/1/protocolo', {
        method: 'POST',
        headers: { 'content-type': tipo },
        body: new Uint8Array(LIMITE_OTROS + 1),
      }),
    );
    assert.equal(enorme.status, 413);
  });
});

// ─── Tiempo límite y errores ────────────────────────────────────────────

describe('tiempo límite', () => {
  test('el tope es de 10 s', () => {
    assert.equal(TIEMPO_LIMITE_MS, 10_000);
  });

  test('si el backend no responde a tiempo: 504 en español', async () => {
    const { reenviar } = preparar({
      tiempoLimiteMs: 20,
      respuesta: (_url, init) =>
        new Promise((_resolver, rechazar) => {
          init.signal?.addEventListener('abort', () => rechazar(init.signal?.reason));
        }),
    });
    const r = await reenviar(peticion('/api/x'));
    assert.equal(r.status, 504);
    const cuerpo = await cuerpoJson(r);
    assert.equal(cuerpo.code, 'TIEMPO_AGOTADO');
    assert.match(cuerpo.error ?? '', /tardó demasiado/);
  });

  test('si el backend no contesta: 502 en español', async () => {
    const { reenviar } = preparar({
      respuesta: () => {
        throw new TypeError('fetch failed');
      },
    });
    const r = await reenviar(peticion('/api/x'));
    assert.equal(r.status, 502);
    assert.match((await cuerpoJson(r)).error ?? '', /No se pudo contactar/);
  });
});

// ─── Token OIDC ─────────────────────────────────────────────────────────

describe('token OIDC', () => {
  test('sin token de Vercel: 503 sin tocar el backend', async () => {
    const { reenviar, llamadas } = preparar();
    const r = await reenviar(
      new Request(`${FRONT}/api/x`, { headers: { authorization: 'Bearer y' } }),
    );
    assert.equal(r.status, 503);
    assert.equal(llamadas.length, 0);
  });

  test('nunca aparece en los avisos ni vuelve al cliente', async () => {
    const casos: Array<(url: string, init: RequestInit) => Promise<Response> | Response> = [
      // El backend lo devuelve en cabeceras.
      () => new Response('ok', { headers: { 'x-vercel-trusted-oidc-idp-token': TOKEN } }),
      // El error de red lo incluye en su mensaje.
      () => {
        throw new Error(`fallo con ${TOKEN}`);
      },
      // Redirección.
      () => new Response(null, { status: 307, headers: { location: `https://x/?t=${TOKEN}` } }),
    ];
    for (const respuesta of casos) {
      const { reenviar, avisos } = preparar({ respuesta });
      const r = await reenviar(peticion('/api/x'));
      const todo = [
        await r.text(),
        ...[...r.headers].map(([k, v]) => `${k}: ${v}`),
        ...avisos,
      ].join('\n');
      assert.ok(!todo.includes(TOKEN), todo);
    }
  });
});
