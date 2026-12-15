// Nombres accesibles sin íconos (issue #28). Los íconos son una fuente con
// ligaduras: el texto "close" se dibuja como una X. Si el span del ícono no
// lleva aria-hidden, la palabra entra en el nombre del botón o enlace y el
// lector de pantalla dice "light_mode Cambiar a modo claro" o "star Destacado".
//
// La prueba recorre las vistas de cada rol (y las públicas), con un modal
// abierto y en celular, y revisa el nombre de cada botón y enlace contra las
// palabras de los íconos que hay en la página.
import type { Page } from '@playwright/test';
import { test, expect, esperarCarga } from './fixtures.js';
import { VISTAS, VISTAS_PUBLICAS } from './vistas.js';

/** Los que menciona el issue, por si una vista dejara de pintarlos. */
const SIEMPRE = ['light_mode', 'dark_mode', 'check_circle', 'star', 'event', 'close', 'menu'];

/**
 * Nombres de los botones y enlaces que ve un lector de pantalla, y palabras de
 * los íconos de la página. Antes se marca la fuente como cargada: la app oculta
 * los íconos (visibility: hidden) mientras la fuente no carga, y en las pruebas
 * nunca carga; un ícono oculto así no entraría al árbol de accesibilidad y la
 * prueba no vería a los que les falta aria-hidden.
 */
async function nombresEIconos(page: Page): Promise<{ nombres: string[]; iconos: string[] }> {
  const iconos = await page.evaluate(() => {
    document.documentElement.classList.add('iconos-listos');
    return [
      ...new Set(
        [...document.querySelectorAll('.material-symbols-outlined')]
          .map((el) => el.textContent?.trim() ?? '')
          .filter(Boolean),
      ),
    ];
  });
  const arbol = await page.locator('body').ariaSnapshot();
  const nombres = [...arbol.matchAll(/^\s*- (?:button|link) "((?:[^"\\]|\\.)*)"/gm)].map((m) =>
    JSON.parse(`"${m[1]}"`),
  );
  return { nombres, iconos: [...new Set([...iconos, ...SIEMPRE])] };
}

async function revisar(page: Page): Promise<void> {
  const { nombres, iconos } = await nombresEIconos(page);
  expect(nombres.length, 'botones y enlaces en la vista').toBeGreaterThan(0);
  const conIcono = nombres.filter((n) =>
    iconos.some((i) => new RegExp(`(^|[^\\p{L}_])${i}([^\\p{L}_]|$)`, 'u').test(n)),
  );
  expect(conIcono, 'nombres accesibles con la palabra de un ícono').toEqual([]);
}

for (const vista of VISTAS) {
  test(`${vista.nombre}: ningún botón ni enlace lee su ícono`, async ({ page, iniciarSesion }) => {
    // Tema oscuro: el botón de tema muestra "light_mode".
    await iniciarSesion(vista.usuario, { tema: 'dark' });
    await page.goto(vista.ruta);
    await esperarCarga(page);
    await revisar(page);
  });
}

for (const vista of VISTAS_PUBLICAS) {
  test(`${vista.nombre}: ningún botón ni enlace lee su ícono`, async ({ page }) => {
    await page.goto(vista.ruta);
    await esperarCarga(page);
    await revisar(page);
  });
}

test('modal abierto (botón de cerrar de solo ícono)', async ({ page, iniciarSesion }) => {
  await iniciarSesion('admin');
  await page.goto('/#/admin/eventos');
  await esperarCarga(page);
  await page.getByRole('button', { name: 'Nuevo evento' }).click();
  const modal = page.getByRole('dialog', { name: 'Nuevo evento' });
  await expect(modal).toBeVisible();
  await expect(modal.getByRole('button', { name: 'Cerrar', exact: true })).toBeVisible();
  await revisar(page);
});

test.describe('en celular', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('menú de solo ícono y cajón abierto', async ({ page, iniciarSesion }) => {
    await iniciarSesion('alumnaVitrina');
    await page.goto('/#/mi-vitrina');
    await esperarCarga(page);
    const menu = page.getByRole('button', { name: 'Abrir menú', exact: true });
    await expect(menu).toBeVisible();
    await revisar(page);
    await menu.click();
    await expect(page.getByRole('link', { name: 'Cerrar sesión', exact: true })).toBeVisible();
    await revisar(page);
  });
});
