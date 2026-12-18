// Login, sesion vencida y regreso a la ruta pedida (auditoria QA, hallazgo 1).
//
// El cliente de Google se sustituye por uno falso: pinta un boton y, al
// pulsarlo, entrega una credencial cualquiera. El backend no la ve: la
// respuesta de /api/auth/google tambien se simula con la sesion sembrada.
import type { Page, Request } from '@playwright/test';
import { test, expect, sesionDe } from './fixtures.js';
import type { ClaveUsuario } from './entorno.js';

const GSI_FALSO = `
  window.google = { accounts: { id: {
    initialize(cfg) { window.__gsiCallback = cfg.callback; },
    renderButton(el) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = 'Iniciar sesión con Google';
      b.addEventListener('click', () => window.__gsiCallback({ credential: 'credencial-e2e' }));
      el.appendChild(b);
    },
  } } };`;

async function googleFalso(page: Page): Promise<void> {
  // Registrada despues que el bloqueo de fixtures.ts, asi que gana.
  await page.route(/accounts\.google\.com\/gsi\/client/, (route) =>
    route.fulfill({ contentType: 'text/javascript', body: GSI_FALSO }),
  );
}

async function backendDeLoginComo(page: Page, clave: ClaveUsuario): Promise<void> {
  const { token, user } = sesionDe(clave);
  await page.route('**/api/auth/google', (route) =>
    route.fulfill({ json: { token, user, needsOnboarding: false } }),
  );
}

const botonGoogle = (page: Page) => page.getByRole('button', { name: 'Iniciar sesión con Google' });
const aviso = (page: Page) => page.locator('.login-aviso__texto');

/** Token con firma invalida y vencimiento lejano: el frontend lo acepta y el backend responde 401. */
function tokenConFirmaInvalida(clave: ClaveUsuario): string {
  const [cabecera, cuerpo] = sesionDe(clave).token.split('.');
  return `${cabecera}.${cuerpo}.firma-invalida`;
}

async function sembrarSesion(
  page: Page,
  token: string,
  clave: ClaveUsuario = 'admin',
): Promise<void> {
  await page.addInitScript(
    ({ token, user }) => {
      if (sessionStorage.getItem('e2e_sembrado')) return;
      sessionStorage.setItem('e2e_sembrado', '1');
      localStorage.setItem('siae_token', token);
      localStorage.setItem('siae_user', JSON.stringify(user));
    },
    { token, user: sesionDe(clave).user },
  );
}

test('sin sesion, una ruta interna muestra el login con aviso y boton de Google', async ({
  page,
  auditarAccesibilidad,
}) => {
  await googleFalso(page);
  await page.goto('/#/admin/eventos');
  await expect(page).toHaveURL(/#\/login$/);
  await expect(aviso(page)).toHaveText('Inicia sesión para continuar.');
  await expect(botonGoogle(page)).toBeVisible();
  await auditarAccesibilidad();
});

test('al iniciar sesion regresa a la ruta pedida si el rol tiene permiso', async ({ page }) => {
  await googleFalso(page);
  await backendDeLoginComo(page, 'admin');
  await page.goto('/#/admin/eventos');
  await botonGoogle(page).click();
  await expect(page).toHaveURL(/#\/admin\/eventos$/);
  await expect(page.getByRole('heading', { name: 'Eventos', level: 1 })).toBeVisible();
});

test('si el rol no tiene permiso para la ruta pedida, va a su inicio', async ({ page }) => {
  await googleFalso(page);
  await backendDeLoginComo(page, 'alumnaConProyecto');
  await page.goto('/#/admin/eventos');
  await botonGoogle(page).click();
  await expect(page).toHaveURL(/#\/perfil$/);
});

// sessionStorage lo puede editar cualquiera: solo vale una ruta interna conocida.
for (const manipulado of [
  'https://sitio-malicioso.example/#/admin/eventos',
  '//sitio-malicioso.example',
  'javascript:alert(1)',
  '#/no-existe',
  '#//sitio-malicioso.example',
]) {
  test(`descarta una ruta de regreso manipulada: ${manipulado}`, async ({ page }) => {
    await googleFalso(page);
    await backendDeLoginComo(page, 'admin');
    await page.goto('/#/login');
    await page.evaluate(
      (valor) => sessionStorage.setItem('siae_login_volver_a', valor),
      manipulado,
    );
    await botonGoogle(page).click();
    await expect(page).toHaveURL(/localhost:\d+\/#\/admin$/);
  });
}

test('un 401 lleva al login una sola vez, sin toasts ni error encima del login', async ({
  page,
}) => {
  await googleFalso(page);
  await sembrarSesion(page, tokenConFirmaInvalida('alumnaConProyecto'), 'alumnaConProyecto');
  // "Buscar equipo" pide cuatro cosas a la vez. Se retienen hasta que estan
  // las cuatro en vuelo y se responden todas con 401 al mismo tiempo. Tras la
  // primera, la app manda al login y cancela las demas: cada una termina en
  // 401 o abortada, y ninguna debe dar una segunda redireccion ni un toast.
  const retenidas: (() => void)[] = [];
  // Una peticion puede recibir su 401 y luego abortarse al leer el cuerpo:
  // se cuentan peticiones distintas.
  const terminadas = new Set<Request>();
  let con401 = 0;
  // La campana de avisos de la barra lateral pide /api/notificaciones por su
  // cuenta (sin redirigir al login): se responde 401 aparte y no se cuenta.
  const esDeVista = (url: string) => url.includes('/api/') && !url.includes('/api/notificaciones');
  page.on('response', (r) => {
    if (!esDeVista(r.url())) return;
    terminadas.add(r.request());
    if (r.status() === 401) con401 += 1;
  });
  page.on('requestfailed', (r) => {
    if (esDeVista(r.url())) terminadas.add(r);
  });
  await page.route(/\/api\/notificaciones/, (route) =>
    route.fulfill({ status: 401, json: { error: 'Token inválido', code: 'UNAUTHORIZED' } }),
  );
  await page.route(/\/api\/(?!auth\/google|notificaciones)/, async (route) => {
    await new Promise<void>((soltar) => {
      retenidas.push(soltar);
      if (retenidas.length === 4) retenidas.forEach((s) => s());
    });
    await route
      .fulfill({ status: 401, json: { error: 'Token inválido', code: 'UNAUTHORIZED' } })
      .catch(() => {});
  });
  await page.addInitScript(() => {
    const w = window as unknown as { __hashes: string[] };
    w.__hashes = [];
    window.addEventListener('hashchange', () => w.__hashes.push(location.hash));
  });
  await page.goto('/#/equipo');
  await expect(page).toHaveURL(/#\/login$/);
  await expect(aviso(page)).toHaveText('Tu sesión expiró. Por favor inicia sesión nuevamente.');
  await expect(botonGoogle(page)).toBeVisible();
  await page.waitForLoadState('networkidle');

  await expect(page.locator('#main-content')).not.toContainText('Error');
  await expect(page.locator('#toast-container > *')).toHaveCount(0);
  const hashes = await page.evaluate(() => (window as unknown as { __hashes: string[] }).__hashes);
  expect(hashes.filter((h) => h === '#/login')).toHaveLength(1);
  expect(await page.evaluate(() => localStorage.getItem('siae_token'))).toBeNull();
  expect(retenidas).toHaveLength(4);
  await expect.poll(() => terminadas.size).toBe(4);
  expect(con401).toBeGreaterThan(0);
});

test('un token vencido manda al login sin pintar la pagina', async ({ page }) => {
  await googleFalso(page);
  const cabecera = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  await sembrarSesion(page, `${cabecera}.${btoa(JSON.stringify({ exp: 1 }))}.x`);
  const peticionesApi: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/api/')) peticionesApi.push(r.url());
  });
  await page.goto('/#/admin/eventos');
  await expect(aviso(page)).toHaveText('Tu sesión expiró. Por favor inicia sesión nuevamente.');
  expect(peticionesApi).toEqual([]);
});

test('el boton Reintentar vuelve a cargar Google si fallo', async ({ page }) => {
  // fixtures.ts bloquea accounts.google.com: la primera carga falla.
  await page.goto('/#/login');
  const reintentar = page.getByRole('button', { name: 'Reintentar' });
  await expect(reintentar).toBeVisible();
  await expect(page.getByText('No se pudo cargar Google')).toBeVisible();

  await googleFalso(page);
  await reintentar.click();
  await expect(botonGoogle(page)).toBeVisible();
  await expect(reintentar).toBeHidden();
});

test('cerrar sesion lleva al login sin aviso', async ({ page, iniciarSesion }) => {
  await iniciarSesion('admin');
  await page.goto('/#/admin');
  await page.getByRole('link', { name: 'Cerrar sesión' }).click();
  await expect(page).toHaveURL(/#\/login$/);
  await expect(page.getByRole('heading', { name: 'Iniciar sesión' })).toBeVisible();
  await expect(aviso(page)).toHaveCount(0);
});

test.describe('cambio de ruta', () => {
  test('solo queda el contenedor de la ruta actual y el foco va al titulo de la vista', async ({
    page,
    iniciarSesion,
  }) => {
    await iniciarSesion('admin');
    await page.goto('/#/admin');
    await expect(page.getByRole('heading', { name: 'Panel Administrativo' })).toBeVisible();
    const menu = page.getByRole('navigation', { name: 'Menú lateral' });
    await menu.locator('a[href="#/admin/eventos"]').click();
    const titulo = page.getByRole('heading', { name: 'Eventos', level: 1 });
    await expect(titulo).toBeVisible();
    await expect(page.locator('#main-content > *')).toHaveCount(1);
    // Cada vista tiene su h1: el router le pasa el foco (antes el h1 era el
    // logo del menu y el foco caia en el contenedor).
    await expect(titulo).toBeFocused();
  });

  test('las lecturas de la ruta anterior se cancelan, sin toasts', async ({
    page,
    iniciarSesion,
  }) => {
    await iniciarSesion('admin');
    // La estadistica del panel tarda: se sale de la ruta antes de que llegue.
    await page.route('**/api/admin/stats', async (route) => {
      await new Promise((r) => setTimeout(r, 1500));
      await route.continue().catch(() => {});
    });
    const abortadas: string[] = [];
    page.on('requestfailed', (r) => {
      if (r.url().includes('/api/admin/stats')) abortadas.push(r.failure()?.errorText ?? '');
    });
    await page.goto('/#/admin');
    await page.evaluate(() => (location.hash = '#/admin/eventos'));
    await expect(page.getByRole('heading', { name: 'Eventos', level: 1 })).toBeVisible();
    await expect.poll(() => abortadas).toEqual([expect.stringMatching(/ABORTED/)]);
    await expect(page.locator('#toast-container > *')).toHaveCount(0);
  });

  test('"Saltar al contenido" enfoca el contenido sin cambiar la ruta', async ({
    page,
    iniciarSesion,
  }) => {
    await iniciarSesion('admin');
    await page.goto('/#/admin');
    await expect(page.getByRole('heading', { name: 'Panel Administrativo' })).toBeVisible();
    await page.keyboard.press('Tab');
    const saltar = page.getByRole('link', { name: 'Saltar al contenido' });
    await expect(saltar).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#main-content')).toBeFocused();
    await expect(page).toHaveURL(/#\/admin$/);
    await expect(page.getByRole('heading', { name: 'Panel Administrativo' })).toBeVisible();
  });
});
