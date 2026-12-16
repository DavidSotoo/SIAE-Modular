// Estructura de cada vista interna: título de pestaña "<Vista> · SIAE CUCEI",
// un solo H1 y tablas con caption y th con scope (hallazgos 8 y 9 de la
// auditoría QA). Recorre las rutas de cada rol.
import { readFileSync } from 'node:fs';
import { EVENTOS_E2E } from './entorno.js';
import { test, expect, esperarCarga, revisarTablas } from './fixtures.js';
import { VISTAS } from './vistas.js';

const SUFIJO = ' · SIAE CUCEI';

// Vistas que siempre tienen al menos una tabla con los datos sembrados: si
// la prueba no encontrara ninguna, revisaría nada y pasaría en falso.
const CON_TABLA = new Set(['/#/admin', '/#/admin/eventos', '/#/admin/fichas', '/#/mentor']);

test('VISTAS cubre todas las rutas internas de frontend/src/rutas.ts', () => {
  const fuente = readFileSync('frontend/src/rutas.ts', 'utf8');
  const bloque = /const RUTAS[^{]*\{([\s\S]*?)\n\};/.exec(fuente)?.[1] ?? '';
  const rutas = [...bloque.matchAll(/'(\/[^']*)'\s*:/g)].map((m) => m[1]).sort();
  expect(rutas.length).toBeGreaterThan(0);
  const cubiertas = new Set(VISTAS.map((v) => v.ruta.replace('/#', '')));
  expect(rutas.filter((r) => !cubiertas.has(r))).toEqual([]);
});

test('login: título y un solo H1', async ({ page }) => {
  await page.goto('/#/login');
  await expect(page.getByRole('heading', { name: 'Iniciar sesión' })).toBeVisible();
  await expect(page).toHaveTitle(`Iniciar sesión${SUFIJO}`);
  await expect(page.locator('h1')).toHaveCount(1);
});

for (const vista of VISTAS) {
  test(`${vista.nombre}: título, un solo H1 y tablas accesibles`, async ({
    page,
    iniciarSesion,
  }) => {
    await iniciarSesion(vista.usuario);
    await page.goto(vista.ruta);
    await esperarCarga(page);
    await expect(page).toHaveTitle(`${vista.titulo}${SUFIJO}`);
    await expect(page.locator('h1')).toHaveCount(1);
    const tablas = await revisarTablas(page);
    if (CON_TABLA.has(vista.ruta)) expect(tablas, 'tablas revisadas').toBeGreaterThan(0);
  });
}

test('el título cambia al navegar entre vistas sin recargar', async ({ page, iniciarSesion }) => {
  await iniciarSesion('admin');
  await page.goto('/#/admin/eventos');
  await esperarCarga(page);
  await expect(page).toHaveTitle(`Eventos${SUFIJO}`);
  await page.getByRole('navigation', { name: 'Menú lateral' }).locator('a[href="#/admin"]').click();
  await esperarCarga(page);
  await expect(page).toHaveTitle(`Panel administrativo${SUFIJO}`);
  await expect(page.locator('h1')).toHaveCount(1);
});

test('una ruta desconocida dice "Página no encontrada" en la pestaña', async ({
  page,
  iniciarSesion,
}) => {
  await iniciarSesion('alumnaConProyecto');
  await page.goto('/#/no-existe');
  await expect(page).toHaveTitle(`Página no encontrada${SUFIJO}`);
});

test('la tabla de la agenda (en un modal) también tiene caption y scope', async ({
  page,
  iniciarSesion,
}) => {
  await iniciarSesion('admin');
  await page.goto('/#/admin/eventos');
  await esperarCarga(page);
  await page
    .getByRole('button', { name: `Agenda ${EVENTOS_E2E.proximo.titulo}`, exact: true })
    .click();
  const modal = page.getByRole('dialog', { name: `Agenda de “${EVENTOS_E2E.proximo.titulo}”` });
  await expect(modal.getByRole('table')).toBeVisible();
  expect(await revisarTablas(page)).toBeGreaterThanOrEqual(2);
});
