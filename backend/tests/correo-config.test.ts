import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  resolverConfigCorreo,
  normalizarAppUrl,
  iniciarCorreo,
  reemplazarConfigCorreo,
  VARIABLES_GMAIL,
} from '../src/email/index.js';
import { FakeEmailProvider } from '../src/email/fake.provider.js';
import {
  GmailEmailProvider,
  URL_ENVIO,
  URL_TOKEN,
  construirMime,
} from '../src/email/gmail.provider.js';
import { armarCorreo, urlAbsoluta, escaparHtml } from '../src/email/plantillas.js';
import { esRutaInterna } from '../src/config/notificaciones.js';

// Credenciales inventadas: nunca se llama a Google en estas pruebas.
const GMAIL = {
  EMAIL_PROVIDER: 'gmail',
  GMAIL_CLIENT_ID: 'TEST-cliente.apps.googleusercontent.com',
  GMAIL_CLIENT_SECRET: 'TEST-secreto-no-real',
  GMAIL_REFRESH_TOKEN: 'TEST-refresh-no-real',
  EMAIL_FROM: 'Avisos SIAE <avisos.siae@ejemplo.invalid>',
  APP_URL: 'https://siae.ejemplo.invalid/',
};

describe('Elección del proveedor de correo (EMAIL_PROVIDER y VERCEL_ENV)', () => {
  afterEach(() => reemplazarConfigCorreo(null));

  it('local y CI: fake por defecto, con APP_URL local', () => {
    const c = resolverConfigCorreo({});
    expect(c.estado).toBe('listo');
    if (c.estado === 'listo') {
      expect(c.proveedor).toBeInstanceOf(FakeEmailProvider);
      expect(c.appUrl).toBe('http://localhost:5173');
    }
  });

  it('Preview sin EMAIL_PROVIDER (o con fake): fake, nunca un correo real', () => {
    for (const EMAIL_PROVIDER of [undefined, 'fake']) {
      const c = resolverConfigCorreo({
        VERCEL_ENV: 'preview',
        EMAIL_PROVIDER,
        APP_URL: GMAIL.APP_URL,
      });
      expect(c.estado === 'listo' && c.proveedor.nombre).toBe('fake');
    }
  });

  it('Preview con EMAIL_PROVIDER=gmail: el backend NO arranca', () => {
    expect(() => resolverConfigCorreo({ ...GMAIL, VERCEL_ENV: 'preview' })).toThrow(
      /no está permitido en Preview/,
    );
  });

  it('Producción con Gmail completo: listo con Gmail y APP_URL sin barra final', () => {
    const c = resolverConfigCorreo({ ...GMAIL, VERCEL_ENV: 'production' });
    expect(c.estado).toBe('listo');
    if (c.estado === 'listo') {
      expect(c.proveedor).toBeInstanceOf(GmailEmailProvider);
      expect(c.appUrl).toBe('https://siae.ejemplo.invalid');
    }
  });

  it('Producción sin EMAIL_PROVIDER: arranca "sin configurar" (no lanza)', () => {
    const c = resolverConfigCorreo({ VERCEL_ENV: 'production' });
    expect(c).toMatchObject({ estado: 'sin_configurar', motivo: 'falta EMAIL_PROVIDER' });
  });

  it('Producción con fake o un valor inválido: sin configurar (no "envía" a nadie)', () => {
    expect(resolverConfigCorreo({ VERCEL_ENV: 'production', EMAIL_PROVIDER: 'fake' }).estado).toBe(
      'sin_configurar',
    );
    expect(resolverConfigCorreo({ VERCEL_ENV: 'production', EMAIL_PROVIDER: 'gmial' }).estado).toBe(
      'sin_configurar',
    );
  });

  it('Producción con Gmail sin credenciales: sin configurar; el motivo nombra variables, nunca valores', () => {
    for (const falta of VARIABLES_GMAIL) {
      const env: Record<string, string | undefined> = { ...GMAIL, VERCEL_ENV: 'production' };
      delete env[falta];
      const c = resolverConfigCorreo(env);
      expect(c.estado).toBe('sin_configurar');
      if (c.estado === 'sin_configurar') {
        expect(c.motivo).toContain(falta);
        for (const valor of Object.values(GMAIL)) expect(c.motivo).not.toContain(valor);
      }
    }
  });

  it('Producción con APP_URL http o con ruta: sin configurar', () => {
    for (const APP_URL of [
      'http://siae.ejemplo.invalid',
      'https://siae.ejemplo.invalid/app',
      undefined,
    ]) {
      expect(resolverConfigCorreo({ ...GMAIL, APP_URL, VERCEL_ENV: 'production' }).estado).toBe(
        'sin_configurar',
      );
    }
  });

  it('Local con EMAIL_PROVIDER=gmail incompleto o un valor inválido: lanza (error de configuración)', () => {
    expect(() => resolverConfigCorreo({ EMAIL_PROVIDER: 'gmail' })).toThrow(/GMAIL_CLIENT_ID/);
    expect(() => resolverConfigCorreo({ EMAIL_PROVIDER: 'sendgrid' })).toThrow(/no válido/);
  });

  it('al arrancar en producción sin Gmail: avisa en el log sin valores y no lanza', () => {
    reemplazarConfigCorreo(
      resolverConfigCorreo({ ...GMAIL, GMAIL_REFRESH_TOKEN: '', VERCEL_ENV: 'production' }),
    );
    const avisar = vi.fn();
    expect(() => iniciarCorreo(avisar)).not.toThrow();
    expect(avisar).toHaveBeenCalledTimes(1);
    const mensaje = String(avisar.mock.calls[0][0]);
    expect(mensaje).toContain('sin configurar');
    expect(mensaje).toContain('GMAIL_REFRESH_TOKEN');
    for (const valor of Object.values(GMAIL)) expect(mensaje).not.toContain(valor);
  });

  it('la app arranca con VERCEL_ENV=production sin Gmail y responde /health', async () => {
    vi.resetModules();
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('EMAIL_PROVIDER', '');
    const aviso = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const { default: appProduccion } = await import('../src/app.js');
      const { default: request } = await import('supertest');
      expect((await request(appProduccion).get('/health')).status).toBe(200);
      expect(aviso).toHaveBeenCalledWith(
        expect.stringContaining('[correo] Envío de correos sin configurar'),
      );
      const { default: poolNuevo } = await import('../src/config/db.js');
      await poolNuevo.end();
    } finally {
      aviso.mockRestore();
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it('la app NO arranca con VERCEL_ENV=preview y EMAIL_PROVIDER=gmail', async () => {
    vi.resetModules();
    for (const [k, v] of Object.entries(GMAIL)) vi.stubEnv(k, v);
    vi.stubEnv('VERCEL_ENV', 'preview');
    try {
      await expect(import('../src/app.js')).rejects.toThrow(/no está permitido en Preview/);
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it('normalizarAppUrl acepta solo el origen', () => {
    expect(normalizarAppUrl('https://a.b/', true)).toBe('https://a.b');
    expect(normalizarAppUrl('http://localhost:5173', false)).toBe('http://localhost:5173');
    expect(normalizarAppUrl('http://localhost:5173', true)).toBeNull();
    expect(normalizarAppUrl('javascript:alert(1)', false)).toBeNull();
    expect(normalizarAppUrl('https://a.b/?x=1', true)).toBeNull();
    expect(normalizarAppUrl('https://u:p@a.b', true)).toBeNull();
  });
});

describe('Enlaces internos', () => {
  it('solo rutas internas: "#/..." o "/..." sin "//" ni "/\\"', () => {
    for (const ok of ['#/proyecto', '#/admin', '/perfil']) expect(esRutaInterna(ok)).toBe(true);
    for (const mal of [
      '//evil.example',
      '/\\evil.example',
      'https://evil.example',
      'javascript:alert(1)',
      '#/a b',
      'proyecto',
      '',
    ]) {
      expect(esRutaInterna(mal), mal).toBe(false);
      expect(() => urlAbsoluta('https://siae.ejemplo.invalid', mal)).toThrow();
    }
  });

  it('el enlace absoluto sale de APP_URL más la ruta', () => {
    expect(urlAbsoluta('https://siae.ejemplo.invalid', '#/proyecto')).toBe(
      'https://siae.ejemplo.invalid/#/proyecto',
    );
    expect(urlAbsoluta('https://siae.ejemplo.invalid/', '/perfil')).toBe(
      'https://siae.ejemplo.invalid/perfil',
    );
  });
});

describe('Plantillas de correo', () => {
  const base = {
    tipo: 'protocolo_correccion' as const,
    titulo: 'Tu protocolo necesita correcciones',
    cuerpo:
      'Tu mentor pidió correcciones a «<img src=x onerror=alert(1)>».\n\nComentario:\n"a" & \'b\'',
    enlace: '#/proyecto',
    nombre: 'Ana <b>López</b>',
  };

  it('escapa todo el texto de usuario en el HTML', () => {
    const { html, texto } = armarCorreo(base, 'https://siae.ejemplo.invalid');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<b>López</b>');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('&quot;a&quot; &amp; &#39;b&#39;');
    // El texto plano no lleva HTML: va tal cual.
    expect(texto).toContain('<img src=x onerror=alert(1)>');
    expect(escaparHtml('<>&"\'')).toBe('&lt;&gt;&amp;&quot;&#39;');
  });

  it('un solo botón, el enlace escrito, 600 px máximo y el pie con "Correos que recibo"', () => {
    const { asunto, html, texto } = armarCorreo(base, 'https://siae.ejemplo.invalid');
    expect(asunto).toBe('Tu protocolo necesita correcciones · SIAE');
    expect(html).toContain('<html lang="es"');
    expect(html).toContain('max-width:600px');
    expect(html.match(/display:inline-block;padding:12px/g)).toHaveLength(1);
    expect(html).toContain('>Ver las correcciones</a>');
    expect(html).toContain('>https://siae.ejemplo.invalid/#/proyecto</a>');
    expect(html).toContain('Correos que recibo');
    expect(html).toContain('correo automático');
    expect(html).toContain('href="https://siae.ejemplo.invalid/#/perfil"');
    // Todos los href salen de APP_URL.
    for (const [, href] of html.matchAll(/href="([^"]+)"/g)) {
      expect(href.startsWith('https://siae.ejemplo.invalid/#/')).toBe(true);
    }
    expect(texto).toContain('Ver las correcciones: https://siae.ejemplo.invalid/#/proyecto');
    expect(texto).toContain('https://siae.ejemplo.invalid/#/perfil');
  });

  it('rechaza armar un correo con un enlace externo', () => {
    expect(() =>
      armarCorreo({ ...base, enlace: '//evil.example' }, 'https://siae.ejemplo.invalid'),
    ).toThrow();
  });
});

describe('Proveedor Gmail (fetch simulado)', () => {
  type Llamada = { url: string; init: RequestInit };

  function simular(respuestas: { status: number; json: unknown }[]) {
    const llamadas: Llamada[] = [];
    const fetchFalso = (async (url: string | URL | Request, init?: RequestInit) => {
      llamadas.push({ url: String(url), init: init ?? {} });
      const r = respuestas.shift();
      if (!r) throw new Error('sin respuesta simulada');
      return new Response(JSON.stringify(r.json), { status: r.status });
    }) as typeof fetch;
    const proveedor = new GmailEmailProvider(
      {
        clientId: GMAIL.GMAIL_CLIENT_ID,
        clientSecret: GMAIL.GMAIL_CLIENT_SECRET,
        refreshToken: GMAIL.GMAIL_REFRESH_TOKEN,
        remitente: 'Avisos SIAE Cucéi <avisos.siae@ejemplo.invalid>',
      },
      fetchFalso,
    );
    return { proveedor, llamadas };
  }

  const TOKEN_OK = { status: 200, json: { access_token: 'ya29.TEST', expires_in: 3599 } };
  const mensaje = {
    para: 'destino@ejemplo.invalid',
    asunto: 'Tu protocolo fue validado · SIAE',
    html: '<p>hola</p>',
    texto: 'hola',
  };

  it('pide el token con el refresh token y envía el MIME en base64url', async () => {
    const { proveedor, llamadas } = simular([TOKEN_OK, { status: 200, json: { id: 'msg-123' } }]);
    expect(await proveedor.enviar(mensaje)).toEqual({ ok: true, idProveedor: 'msg-123' });
    expect(llamadas[0].url).toBe(URL_TOKEN);
    const cuerpoToken = new URLSearchParams(String(llamadas[0].init.body));
    expect(cuerpoToken.get('grant_type')).toBe('refresh_token');
    expect(cuerpoToken.get('refresh_token')).toBe(GMAIL.GMAIL_REFRESH_TOKEN);
    expect(llamadas[1].url).toBe(URL_ENVIO);
    expect((llamadas[1].init.headers as Record<string, string>).Authorization).toBe(
      'Bearer ya29.TEST',
    );
    const { raw } = JSON.parse(String(llamadas[1].init.body)) as { raw: string };
    const mime = Buffer.from(raw, 'base64url').toString('utf8');
    expect(mime).toContain('To: destino@ejemplo.invalid\r\n');
    expect(mime).toMatch(/Subject: =\?UTF-8\?B\?/);
    expect(mime).toMatch(/From: =\?UTF-8\?B\?[^?]+\?= <avisos\.siae@ejemplo\.invalid>/);
    expect(mime).toContain('Auto-Submitted: auto-generated');
    expect(mime).toContain('multipart/alternative');
  });

  it('reutiliza el access token mientras no vence', async () => {
    const { proveedor, llamadas } = simular([
      TOKEN_OK,
      { status: 200, json: { id: 'a' } },
      { status: 200, json: { id: 'b' } },
    ]);
    await proveedor.enviar(mensaje);
    await proveedor.enviar(mensaje);
    expect(llamadas.filter((l) => l.url === URL_TOKEN)).toHaveLength(1);
  });

  it('clasifica las fallas: cuota, transitoria y permanente', async () => {
    const casos: [{ status: number; json: unknown }, string][] = [
      [{ status: 429, json: { error: { code: 429, message: 'Too many' } } }, 'cuota'],
      [
        {
          status: 403,
          json: { error: { errors: [{ reason: 'dailyLimitExceeded' }], message: 'x' } },
        },
        'cuota',
      ],
      [
        {
          status: 400,
          json: {
            error: { status: 'FAILED_PRECONDITION', message: 'Mail sending limit exceeded' },
          },
        },
        'cuota',
      ],
      [{ status: 500, json: { error: { message: 'backend' } } }, 'transitorio'],
      [{ status: 401, json: { error: { status: 'UNAUTHENTICATED' } } }, 'transitorio'],
      [
        {
          status: 400,
          json: { error: { errors: [{ reason: 'invalidArgument' }], message: 'Invalid To' } },
        },
        'permanente',
      ],
    ];
    for (const [respuesta, tipo] of casos) {
      const { proveedor } = simular([TOKEN_OK, respuesta]);
      const r = await proveedor.enviar(mensaje);
      expect(r.ok, JSON.stringify(respuesta)).toBe(false);
      if (!r.ok) {
        expect(r.tipo, JSON.stringify(respuesta)).toBe(tipo);
        expect(r.codigo).toMatch(/^[A-Za-z0-9_]+$/);
      }
    }
  });

  it('refresh token revocado (invalid_grant): falla transitoria con código, y lo detecta la verificación', async () => {
    const revocado = {
      status: 400,
      json: { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' },
    };
    const { proveedor } = simular([revocado, revocado]);
    expect(await proveedor.enviar(mensaje)).toEqual({
      ok: false,
      tipo: 'transitorio',
      codigo: 'token_invalid_grant',
    });
    expect(await proveedor.verificarCredenciales()).toBe('token_invalid_grant');
  });

  it('un error de red es transitorio', async () => {
    const llamadas: string[] = [];
    const proveedor = new GmailEmailProvider(
      { clientId: 'x', clientSecret: 'y', refreshToken: 'z', remitente: 'a@b.invalid' },
      (async (url: string | URL | Request) => {
        llamadas.push(String(url));
        throw new TypeError('fetch failed');
      }) as typeof fetch,
    );
    expect(await proveedor.enviar(mensaje)).toMatchObject({
      ok: false,
      tipo: 'transitorio',
      codigo: 'token_red',
    });
  });

  it('una dirección con saltos de línea no llega al proveedor (sin inyección de encabezados)', async () => {
    const { proveedor, llamadas } = simular([]);
    const r = await proveedor.enviar({ ...mensaje, para: 'a@b.invalid\r\nBcc: otro@c.invalid' });
    expect(r).toEqual({ ok: false, tipo: 'permanente', codigo: 'direccion_invalida' });
    expect(llamadas).toHaveLength(0);
  });

  it('el MIME codifica asunto y cuerpos (sin texto crudo que rompa encabezados)', () => {
    const mime = construirMime('a@b.invalid', {
      ...mensaje,
      asunto: 'Asunto\r\nBcc: x@y.invalid',
    });
    expect(mime).not.toContain('Bcc:');
  });
});
