// Vitrina de proyectos (Fase 2): el equipo arma y envía su ficha, el mentor
// la aprueba y un visitante la encuentra en el buscador (sin acentos) y la
// abre, en escritorio y en celular. Las pruebas dependen unas de otras: van
// en serie y en este orden.
import { E2E, VITRINA_E2E } from './entorno.js';
import { test, expect, esperarCarga, sesionDe } from './fixtures.js';
import type { Page } from '@playwright/test';

test.describe.configure({ mode: 'serial' });

/** La página no se desborda a lo ancho (nada obliga a hacer scroll lateral). */
async function sinDesbordeHorizontal(page: Page): Promise<void> {
  const desborde = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(desborde, 'scroll horizontal en la página').toBeLessThanOrEqual(0);
}

async function buscarYAbrir(page: Page): Promise<void> {
  await page.goto('/vitrina');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Vitrina de proyectos modulares' }),
  ).toBeVisible();
  await expect(page).toHaveTitle('Vitrina de proyectos · SIAE CUCEI');

  const buscador = page.getByRole('search', { name: 'Buscar proyectos' });
  // Sin acentos ni mayúsculas: el nombre dice "Gestión de préstamos".
  await buscador.getByLabel('Buscar por nombre, tema o problema').fill('GESTION prestamos');
  await buscador.getByRole('button', { name: 'Buscar' }).click();
  await expect(page).toHaveURL(/\/vitrina\?q=GESTION\+prestamos$/);

  const resultado = page
    .locator('#resultados')
    .getByRole('link', { name: VITRINA_E2E.ficha.nombre });
  await expect(resultado).toBeVisible();
  await expect(page.locator('#resultados')).toContainText('1 proyecto encontrado');
  await resultado.click();

  await expect(page).toHaveURL(new RegExp(`/vitrina/proyectos/${VITRINA_E2E.ficha.slug}$`));
  await expect(
    page.getByRole('heading', { level: 1, name: VITRINA_E2E.ficha.nombre }),
  ).toBeVisible();
  await expect(page).toHaveTitle(`${VITRINA_E2E.ficha.nombre} · Vitrina SIAE CUCEI`);
  await expect(page.locator('meta[name="description"]')).toHaveAttribute(
    'content',
    'Préstamo de equipo de laboratorio con código QR y registro de devoluciones.',
  );
  const datos = page.getByRole('complementary', { name: 'Datos del proyecto' });
  await expect(datos.getByText(VITRINA_E2E.proyecto.folio)).toBeVisible();
  await expect(datos.getByText('E2E-Vera Vitrina')).toBeVisible();
  await expect(datos.getByText('E2E-Mario Mentor')).toBeVisible();
  await expect(datos.getByRole('listitem').filter({ hasText: 'TypeScript' })).toBeVisible();
}

test('el alumno edita su ficha, da su consentimiento y la envía a revisión', async ({
  page,
  iniciarSesion,
  request,
}) => {
  await iniciarSesion('alumnaVitrina');
  await page.goto('/#/mi-vitrina');
  await esperarCarga(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Mi vitrina' })).toBeVisible();
  await expect(page).toHaveTitle('Mi vitrina · SIAE CUCEI');
  await expect(page.getByText(`Folio ${VITRINA_E2E.proyecto.folio}`)).toBeVisible();

  const editor = page.getByRole('region', { name: 'Contenido de la ficha' });
  await editor.getByLabel('Nombre del proyecto').fill(VITRINA_E2E.ficha.nombre);
  await editor
    .getByLabel('Resumen')
    .fill('Préstamo de equipo de laboratorio con código QR y registro de devoluciones.');
  await editor
    .getByLabel('¿Qué problema resuelve?')
    .fill('El equipo del laboratorio se pierde porque los préstamos se anotan en papel.');
  await editor
    .getByLabel('¿Cómo lo resuelve?')
    .fill('Cada equipo tiene un QR; al escanearlo se registra quién lo lleva y cuándo vuelve.');
  await editor.getByLabel('Área').selectOption({ label: 'Desarrollo Tecnológico' });
  await editor.getByLabel('Ciclo').fill('2026B');
  await editor.getByLabel('Tecnologías', { exact: true }).fill('TypeScript');
  await editor.getByRole('button', { name: 'Agregar' }).click();
  await expect(
    editor.getByRole('list', { name: 'Tecnologías elegidas' }).getByText('TypeScript'),
  ).toBeVisible();

  // La vista previa sigue lo que se escribe.
  const vista = page.getByRole('region', { name: 'Vista previa' });
  await expect(vista.getByRole('heading', { name: VITRINA_E2E.ficha.nombre })).toBeVisible();

  await editor.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByText('Ficha guardada.')).toBeVisible();

  // Consentimiento: aviso con su versión y estado de cada integrante.
  const consentimiento = page.getByRole('region', { name: 'Consentimiento del equipo' });
  await expect(consentimiento.getByText(/Versión del aviso: \d{4}-\d{2}-v\d+/)).toBeVisible();
  await expect(consentimiento.getByText('E2E-Carlos Compañero')).toBeVisible();
  await consentimiento.getByRole('button', { name: 'Acepto que se publique' }).click();
  await expect(page.getByText('Diste tu consentimiento.')).toBeVisible();

  // Sin el compañero no se puede enviar: el error dice quién falta (sin correos).
  await page.getByRole('button', { name: 'Enviar a revisión' }).click();
  await expect(page.getByText('Falta el consentimiento de: E2E-Carlos Compañero')).toBeVisible();

  // El compañero acepta desde su sesión.
  const res = await request.post(`${E2E.backendUrl}/api/vitrina/mi-ficha/consentimiento`, {
    headers: { Authorization: `Bearer ${sesionDe('companeroVitrina').token}` },
  });
  expect(res.status()).toBe(200);

  await page.getByRole('button', { name: 'Enviar a revisión' }).click();
  await expect(page.getByText('Ficha enviada a revisión.')).toBeVisible();
  await expect(page.getByRole('status').getByText('En revisión')).toBeVisible();
  await expect(editor.getByLabel('Nombre del proyecto')).toBeDisabled();
});

test('el mentor asignado la aprueba', async ({ page, iniciarSesion }) => {
  await iniciarSesion('mentor');
  await page.goto('/#/revisiones-vitrina');
  await esperarCarga(page);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Revisiones de vitrina' }),
  ).toBeVisible();

  const tarjeta = page
    .getByRole('listitem')
    .filter({ has: page.getByRole('heading', { name: VITRINA_E2E.ficha.nombre }) });
  await expect(tarjeta).toBeVisible();
  await expect(
    tarjeta.getByText('Al aprobar, tu nombre aparecerá como mentor en la ficha pública'),
  ).toBeVisible();

  await tarjeta.getByRole('button', { name: /^Aprobar/ }).click();
  const modal = page.getByRole('dialog', { name: 'Aprobar y publicar la ficha' });
  await expect(
    modal.getByText('Al aprobar, tu nombre aparecerá como mentor en la ficha pública'),
  ).toBeVisible();
  await modal.getByRole('button', { name: 'Aprobar y publicar' }).click();
  await expect(page.getByText('Ficha aprobada: ya es pública.')).toBeVisible();
  await expect(page.getByText('Nada por revisar')).toBeVisible();
});

for (const tema of ['light', 'dark'] as const) {
  test(`la coordinación ve el historial de consentimientos (axe, tema ${tema === 'light' ? 'claro' : 'oscuro'})`, async ({
    page,
    iniciarSesion,
    auditarAccesibilidad,
  }) => {
    await iniciarSesion('admin', { tema });
    await page.goto('/#/admin/fichas');
    await esperarCarga(page);

    await page
      .getByRole('button', { name: `Consentimientos de ${VITRINA_E2E.ficha.nombre}` })
      .click();
    const seccion = page.getByRole('region', { name: 'Historial de consentimientos' });
    await expect(
      seccion.getByRole('heading', { name: 'Historial de consentimientos' }),
    ).toBeFocused();

    const tabla = seccion.getByRole('table', {
      name: `Consentimientos de ${VITRINA_E2E.ficha.nombre}, del más antiguo al más reciente`,
    });
    await expect(tabla).toBeVisible();
    // Los dos integrantes otorgaron en la prueba del alumno, en ese orden.
    const filas = tabla.locator('tbody tr');
    await expect(filas).toHaveCount(2);
    await expect(filas.nth(0).getByRole('rowheader')).toHaveText('E2E-Vera Vitrina');
    await expect(filas.nth(1).getByRole('rowheader')).toHaveText('E2E-Carlos Compañero');
    await expect(filas.nth(0)).toContainText('Otorgó');
    await expect(seccion).not.toContainText('@');

    await auditarAccesibilidad();
  });
}

test('un visitante la encuentra en el buscador y la abre (escritorio)', async ({ page }) => {
  await buscarYAbrir(page);
});

test('el histórico sin consentimiento se publica sin nombres', async ({ page }) => {
  await page.goto(`/vitrina/proyectos/${VITRINA_E2E.historico.slug}`);
  await expect(
    page.getByRole('heading', { level: 1, name: VITRINA_E2E.historico.nombre }),
  ).toBeVisible();
  await expect(page.getByText(VITRINA_E2E.historico.integrantes)).toHaveCount(0);
  await expect(page.getByText('Mentora Oculta')).toHaveCount(0);
  // La galería reutiliza el visor.
  await page.locator('.galeria__abrir').first().click();
  await expect(page.getByRole('dialog').getByRole('heading')).toHaveText(/Foto 1 de 1/);
});

test('el buscador sin resultados sugiere quitar filtros', async ({ page }) => {
  await page.goto('/vitrina?q=zzzinexistente&ciclo=2019B');
  await esperarCarga(page);
  await expect(page.getByText('No encontramos proyectos')).toBeVisible();
  const filtros = page.getByRole('list', { name: 'Filtros aplicados' });
  await filtros.getByRole('button', { name: /Texto: “zzzinexistente”/ }).click();
  await expect(page).toHaveURL(/\/vitrina\?ciclo=2019B$/);
  await expect(
    page.locator('#resultados').getByRole('link', { name: VITRINA_E2E.historico.nombre }),
  ).toBeVisible();
});

test.describe('en celular', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('un visitante la encuentra en el buscador y la abre', async ({ page }) => {
    await page.goto('/vitrina');
    await esperarCarga(page);
    await sinDesbordeHorizontal(page);
    await buscarYAbrir(page);
    await sinDesbordeHorizontal(page);
  });

  test('el alumno usa su editor sin desbordes', async ({ page, iniciarSesion }) => {
    await iniciarSesion('alumnaVitrina');
    await page.goto('/#/mi-vitrina');
    await esperarCarga(page);
    await expect(page.getByRole('heading', { level: 1, name: 'Mi vitrina' })).toBeVisible();
    await sinDesbordeHorizontal(page);
  });
});
