// Vitrina de proyectos (Fase 2): el equipo arma y envía su ficha, el mentor
// la aprueba y un visitante la encuentra en el buscador (sin acentos) y la
// abre, en escritorio y en celular. Las pruebas dependen unas de otras: van
// en serie y en este orden.
import { E2E, EVENTOS_E2E, VITRINA_E2E } from './entorno.js';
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

  // Enlaces que no son https: el error sale junto al campo (no solo en un
  // aviso), el campo queda marcado y el foco va al primero con error.
  const demo = editor.getByLabel('Enlace a la demo');
  const video = editor.getByLabel('Enlace al video');
  await demo.fill('http://demo.example.com');
  await video.fill('no es un enlace');
  await editor.getByRole('button', { name: 'Guardar' }).click();
  await expect(demo).toBeFocused();
  for (const [campo, id] of [
    [demo, 'fi-demo'],
    [video, 'fi-video'],
  ] as const) {
    await expect(campo).toHaveAttribute('aria-invalid', 'true');
    await expect(campo).toHaveAttribute('aria-describedby', `${id}-error`);
    await expect(page.locator(`#${id}-error`)).toBeVisible();
    await expect(page.locator(`#${id}-error`)).toContainText('https://');
  }
  await expect(demo).toHaveAccessibleDescription(
    /El enlace de la demo debe ser una dirección https:\/\//,
  );
  await expect(editor.getByLabel('Enlace al repositorio')).not.toHaveAttribute('aria-invalid');
  // Al corregirlo, el error se quita en cuanto el valor es válido.
  await demo.fill('https://demo.example.com');
  await expect(demo).not.toHaveAttribute('aria-invalid');
  await expect(page.locator('#fi-demo-error')).toBeHidden();
  await demo.fill('');
  await video.fill('');
  await expect(video).not.toHaveAttribute('aria-invalid');

  await editor.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByText('Ficha guardada.')).toBeVisible();

  // Consentimiento: aviso con su versión y estado de cada integrante.
  const consentimiento = page.getByRole('region', { name: 'Consentimiento del equipo' });
  await expect(consentimiento.getByText(/Versión del aviso: \d{4}-\d{2}-v\d+/)).toBeVisible();
  await expect(consentimiento.getByText('E2E-Carlos Compañero')).toBeVisible();
  await consentimiento.getByRole('button', { name: 'Acepto que se publique' }).click();
  await expect(page.getByText('Diste tu consentimiento.')).toBeVisible();

  // Con su consentimiento no basta: mientras falte el compañero, el botón
  // sigue deshabilitado y la ayuda dice quién falta (sin correos).
  const enviar = page.getByRole('button', { name: 'Enviar a revisión' });
  await expect(enviar).toBeDisabled();
  await expect(enviar).toHaveAccessibleDescription(
    'Para enviarla falta el consentimiento de: E2E-Carlos Compañero.',
  );

  // El compañero acepta desde su sesión; al recargar, ya se puede enviar.
  // Como la página: acepta lo que acaba de ver (referencia de GET mi-ficha, #36).
  const cabecera = { Authorization: `Bearer ${sesionDe('companeroVitrina').token}` };
  const vistaCompanero = await request.get(`${E2E.backendUrl}/api/vitrina/mi-ficha`, {
    headers: cabecera,
  });
  const res = await request.post(`${E2E.backendUrl}/api/vitrina/mi-ficha/consentimiento`, {
    headers: cabecera,
    data: { referencia: (await vistaCompanero.json()).referencia_contenido },
  });
  expect(res.status()).toBe(200);
  await page.reload();
  await esperarCarga(page);
  await expect(enviar).toBeEnabled();
  await expect(enviar).toHaveAccessibleDescription(/Todo el equipo ya dio su consentimiento/);

  await enviar.click();
  await expect(page.getByText('Ficha enviada a revisión.')).toBeVisible();
  await expect(page.getByRole('status').getByText('En revisión')).toBeVisible();

  // En revisión nada del editor es editable, y un texto explica por qué.
  const motivo = 'No puedes editar la ficha mientras tu mentor la revisa.';
  await expect(editor.getByText(motivo)).toBeVisible();
  const controles = editor.locator('input, textarea, select');
  expect(await controles.count()).toBeGreaterThan(8);
  for (const control of await controles.all()) await expect(control).not.toBeEditable();
  await expect(editor.getByRole('button', { name: 'Agregar' })).toBeDisabled();
  await expect(editor.getByRole('button', { name: 'Guardar' })).toBeDisabled();
  await expect(editor.getByRole('button', { name: /^TypeScript/ })).toBeDisabled();
  await expect(enviar).toBeDisabled();
  await expect(
    editor.getByRole('group', { name: 'Datos de la ficha' }),
  ).toHaveAccessibleDescription(new RegExp(motivo));
});

test('una vista vieja se pone al día si la ficha cambió en otra sesión', async ({
  page,
  iniciarSesion,
}) => {
  // El compañero abrió la página antes del envío: su vista dice "Borrador" y
  // deja editar. Se simula cambiando el estado en la primera carga.
  await iniciarSesion('companeroVitrina');
  let primera = true;
  await page.route('**/api/vitrina/mi-ficha', async (route) => {
    if (route.request().method() !== 'GET' || !primera) return route.fallback();
    primera = false;
    const res = await route.fetch();
    const datos = await res.json();
    datos.ficha.estado_publicacion = 'borrador';
    await route.fulfill({ response: res, json: datos });
  });
  await page.goto('/#/mi-vitrina');
  await esperarCarga(page);
  const editor = page.getByRole('region', { name: 'Contenido de la ficha' });
  await expect(editor.getByLabel('Nombre del proyecto')).toBeEditable();

  // Al guardar, el servidor responde 409 y la vista se recarga con el estado real.
  await editor.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByRole('status').getByText('En revisión')).toBeVisible();
  await expect(editor.getByLabel('Nombre del proyecto')).not.toBeEditable();
  await expect(
    editor.getByText('No puedes editar la ficha mientras tu mentor la revisa.'),
  ).toBeVisible();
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

/**
 * Abre la agenda del evento próximo y comprueba que la tabla cabe: ni la
 * página ni la tabla piden scroll lateral, y Horario y Sala se ven completos
 * dentro del modal.
 */
async function agendaSinScrollLateral(page: Page): Promise<void> {
  await page.goto('/#/admin/eventos');
  await esperarCarga(page);
  await page
    .getByRole('button', { name: `Agenda ${EVENTOS_E2E.proximo.titulo}`, exact: true })
    .click();
  const modal = page.getByRole('dialog', { name: `Agenda de “${EVENTOS_E2E.proximo.titulo}”` });
  await expect(modal).toBeVisible();
  // El nombre del proyecto se parte en líneas. Se revisa aparte porque que
  // quepa o no depende de la fuente: en Windows cabía aunque no se partiera,
  // y en el CI (Linux) se salía 29 px.
  await expect(modal.getByRole('rowheader').first()).toHaveCSS('white-space', 'normal');
  const tabla = modal.getByRole('region', { name: 'Proyectos que se pueden agendar' });
  const desborde = await tabla.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(desborde, 'scroll horizontal en la tabla de la agenda').toBeLessThanOrEqual(0);
  await sinDesbordeHorizontal(page);

  const caja = (await modal.boundingBox())!;
  for (const campo of [
    modal.getByLabel(`Horario de ${VITRINA_E2E.historico.nombre}`, { exact: false }),
    modal.getByLabel(`Sala de ${VITRINA_E2E.historico.nombre}`),
  ]) {
    const b = (await campo.boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(caja.x);
    expect(b.x + b.width).toBeLessThanOrEqual(caja.x + caja.width);
  }
  await modal.getByRole('button', { name: 'Cancelar' }).click();
}

test.describe('agenda del evento en escritorio (1568 px)', () => {
  test.use({ viewport: { width: 1568, height: 900 } });

  test('Horario y Sala se ven sin scroll horizontal', async ({ page, iniciarSesion }) => {
    await iniciarSesion('admin');
    await agendaSinScrollLateral(page);
  });
});

test.describe('en celular', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('la agenda del evento se apila sin scroll horizontal', async ({ page, iniciarSesion }) => {
    await iniciarSesion('admin');
    await agendaSinScrollLateral(page);
  });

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
