// Auditoria automatica con axe de cada vista, en tema claro y oscuro. Protege
// lo logrado en la Fase 2 (0 violaciones en todas las vistas).
import { EVENTOS_E2E } from './entorno.js';
import { test, expect, esperarCarga } from './fixtures.js';
import { VISTAS, VISTAS_PUBLICAS } from './vistas.js';

for (const tema of ['light', 'dark'] as const) {
  test.describe(`tema ${tema === 'light' ? 'claro' : 'oscuro'}`, () => {
    test('login', async ({ page, auditarAccesibilidad }) => {
      await page.emulateMedia({ colorScheme: tema });
      await page.goto('/#/login');
      await expect(page.getByRole('heading', { name: 'Iniciar sesión' })).toBeVisible();
      await auditarAccesibilidad();
    });

    for (const vista of VISTAS_PUBLICAS) {
      test(vista.nombre, async ({ page, auditarAccesibilidad }) => {
        await page.emulateMedia({ colorScheme: tema });
        await page.goto(vista.ruta);
        await esperarCarga(page);
        await auditarAccesibilidad();
      });
    }

    test('visor de fotos abierto', async ({ page, auditarAccesibilidad }) => {
      await page.emulateMedia({ colorScheme: tema });
      await page.goto(`/eventos/${EVENTOS_E2E.pasado.slug}`);
      await esperarCarga(page);
      await page.locator('.galeria__abrir').first().click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await auditarAccesibilidad();
    });

    for (const vista of VISTAS) {
      test(vista.nombre, async ({ page, iniciarSesion, auditarAccesibilidad }) => {
        await iniciarSesion(vista.usuario, { tema });
        await page.goto(vista.ruta);
        await esperarCarga(page);
        await auditarAccesibilidad();
      });
    }
  });
}
