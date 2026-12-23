// Consentimiento por contenido (#36), con axe, en escritorio y a 390 px:
// A y B aceptan → A edita → no se puede enviar → ambos aceptan → se envía →
// el mentor aprueba. En medio: la oferta de "Aceptar esta versión" al
// guardar, no se acepta con cambios sin guardar, la explicación del
// consentimiento desactualizado y el 409 cuando la ficha cambia mientras se lee.
// Cada vuelta deja la ficha publicada; la siguiente la retira primero.
import { E2E, VITRINA_E2E, type ClaveUsuario } from './entorno.js';
import { test, expect, esperarCarga, sesionDe } from './fixtures.js';
import type { Page } from '@playwright/test';

const NOMBRE = VITRINA_E2E.contenido.ficha.nombre;
const A = 'E2E-Inés Contenido';
const B = 'E2E-Jorge Contenido';
const MENSAJE_409 =
  'La ficha o el aviso de consentimiento cambió mientras lo revisabas. Revísalo de nuevo antes de aceptar.';

async function api(
  clave: ClaveUsuario,
  metodo: 'GET' | 'PUT' | 'PATCH',
  ruta: string,
  cuerpo?: unknown,
): Promise<{ status: number; body: Record<string, unknown> | null }> {
  const res = await fetch(`${E2E.backendUrl}/api${ruta}`, {
    method: metodo,
    headers: {
      Authorization: `Bearer ${sesionDe(clave).token}`,
      ...(cuerpo === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
  });
  const texto = await res.text();
  return { status: res.status, body: texto ? JSON.parse(texto) : null };
}

interface FichaApi {
  id_ficha: number;
  estado_publicacion: string;
  nombre: string;
  resumen: string | null;
  problema: string | null;
  solucion: string | null;
  id_area: number | null;
  ciclo: string | null;
  tecnologias: { id_skill: number }[];
}

async function fichaDeA(): Promise<FichaApi | null> {
  const r = await api('alumnaContenido', 'GET', '/vitrina/mi-ficha');
  return (r.body?.ficha as FichaApi | null) ?? null;
}

/** A edita el resumen por API (otra pestaña u otro integrante, mientras B lee). */
async function editarPorApi(resumen: string): Promise<void> {
  const f = (await fichaDeA())!;
  const r = await api('alumnaContenido', 'PUT', '/vitrina/mi-ficha', {
    nombre: f.nombre,
    resumen,
    problema: f.problema,
    solucion: f.solucion,
    id_area: f.id_area,
    ciclo: f.ciclo,
    tecnologias: f.tecnologias.map((t) => t.id_skill),
  });
  expect(r.status).toBe(200);
}

async function sinDesbordeHorizontal(page: Page): Promise<void> {
  const desborde = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(desborde, 'scroll horizontal en la página').toBeLessThanOrEqual(0);
}

async function abrirMiVitrina(page: Page): Promise<void> {
  await page.goto('/#/mi-vitrina');
  await esperarCarga(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Mi vitrina' })).toBeVisible();
}

const consentimiento = (page: Page) =>
  page.getByRole('region', { name: 'Consentimiento del equipo' });

/** El renglón de un integrante en la lista de consentimientos. */
const renglon = (page: Page, nombre: string) =>
  consentimiento(page)
    .getByRole('list', { name: 'Consentimiento de cada integrante' })
    .getByRole('listitem')
    .filter({ hasText: nombre });

for (const vista of [
  { nombre: 'escritorio', viewport: { width: 1280, height: 900 } },
  { nombre: '390 px', viewport: { width: 390, height: 844 } },
] as const) {
  test.describe(`Consentimiento por contenido (${vista.nombre})`, () => {
    test.describe.configure({ mode: 'serial' });
    test.use({ viewport: vista.viewport });
    const marca = vista.nombre === 'escritorio' ? 'E' : 'C';

    test('A guarda la ficha y acepta esa versión ahí mismo', async ({
      page,
      iniciarSesion,
      auditarAccesibilidad,
    }) => {
      // Una vuelta anterior pudo dejarla publicada: la coordinación la retira
      // y, al guardarla, vuelve a borrador.
      const previa = await fichaDeA();
      if (previa && ['publicada', 'en_revision'].includes(previa.estado_publicacion)) {
        const r = await api('admin', 'PATCH', `/admin/fichas/${previa.id_ficha}`, {
          accion: 'retirar',
        });
        expect(r.status).toBe(200);
      }

      await iniciarSesion('alumnaContenido');
      await abrirMiVitrina(page);
      const editor = page.getByRole('region', { name: 'Contenido de la ficha' });
      await editor.getByLabel('Nombre del proyecto').fill(NOMBRE);
      await editor.getByLabel('Resumen').fill(`Reserva de cubículos en línea (${marca}1).`);
      await editor
        .getByLabel('¿Qué problema resuelve?')
        .fill('Los cubículos se apartan en papel y se pierden reservas.');
      await editor
        .getByLabel('¿Cómo lo resuelve?')
        .fill('Una agenda web con confirmación y liberación automática.');
      await editor.getByLabel('Área').selectOption({ label: 'Desarrollo Tecnológico' });
      await editor.getByLabel('Ciclo').fill('2026B');
      await editor.getByRole('button', { name: 'Guardar' }).click();
      await expect(page.getByText('Ficha guardada.')).toBeVisible();

      // Guardar no acepta por nadie: se ofrece aceptar ahí mismo, con el foco.
      const oferta = page.locator('#oferta-aceptar');
      await expect(oferta).toBeFocused();
      await expect(oferta).toContainText('Tu consentimiento no cubre esta versión todavía.');
      await auditarAccesibilidad();
      await oferta.getByRole('button', { name: 'Aceptar esta versión' }).click();
      await expect(page.getByText('Diste tu consentimiento.')).toBeVisible();
      await expect(renglon(page, A)).toContainText('Aceptó esta versión');
      // En la primera vuelta B no ha respondido; en la segunda (o en un
      // reintento del CI) aceptó la versión de la vuelta anterior.
      await expect(renglon(page, B)).toContainText(/No ha aceptado|Aceptó una versión anterior/);
      if (vista.nombre === '390 px') await sinDesbordeHorizontal(page);
    });

    test('B acepta la misma versión', async ({ page, iniciarSesion }) => {
      await iniciarSesion('companeroContenido');
      await abrirMiVitrina(page);
      await expect(renglon(page, A)).toContainText('Aceptó esta versión');
      await consentimiento(page)
        .getByRole('button', { name: /^(Acepto que se publique|Aceptar esta versión)$/ })
        .click();
      await expect(page.getByText('Diste tu consentimiento.')).toBeVisible();
      await expect(renglon(page, B)).toContainText('Aceptó esta versión');
    });

    test('A edita: con cambios sin guardar no se acepta, y ya no se puede enviar', async ({
      page,
      iniciarSesion,
      auditarAccesibilidad,
    }) => {
      await iniciarSesion('alumnaContenido');
      await abrirMiVitrina(page);
      const editor = page.getByRole('region', { name: 'Contenido de la ficha' });
      await editor.getByLabel('Resumen').fill(`Reserva de cubículos en línea (${marca}2).`);
      await editor.getByRole('button', { name: 'Guardar' }).click();
      await expect(page.getByText('Ficha guardada.')).toBeVisible();

      // Editar invalida a todos, también a quien edita.
      await expect(renglon(page, A)).toContainText('Aceptó una versión anterior');
      await expect(renglon(page, B)).toContainText('Aceptó una versión anterior');
      const enviar = page.getByRole('button', { name: 'Enviar a revisión' });
      await expect(enviar).toBeDisabled();
      await expect(enviar).toHaveAccessibleDescription(
        `Para enviarla falta el consentimiento de: ${A} (tú) y ${B}.`,
      );

      // Con un cambio sin guardar no se puede aceptar: primero se guarda.
      await editor.getByLabel('Resumen').fill(`Reserva de cubículos (${marca}2, sin guardar).`);
      const aceptar = consentimiento(page).getByRole('button', { name: 'Aceptar esta versión' });
      await expect(aceptar).toBeDisabled();
      await expect(aceptar).toHaveAccessibleDescription(/Tienes cambios sin guardar/);
      await expect(page.locator('#oferta-aceptar').getByRole('button')).toBeDisabled();
      await auditarAccesibilidad();
      // Al deshacer el cambio, se puede otra vez (no se acepta aquí: lo hace al final).
      await editor.getByLabel('Resumen').fill(`Reserva de cubículos en línea (${marca}2).`);
      await expect(aceptar).toBeEnabled();
      if (vista.nombre === '390 px') await sinDesbordeHorizontal(page);
    });

    test('B ve por qué; si la ficha cambia mientras lee, el 409 recarga y no acepta solo', async ({
      page,
      iniciarSesion,
      auditarAccesibilidad,
    }) => {
      await iniciarSesion('companeroContenido');
      await abrirMiVitrina(page);
      const explicacion = page.locator('#explicacion-consentimiento');
      await expect(explicacion).toContainText(
        'Tu consentimiento ya no corresponde a esta versión.',
      );
      await expect(explicacion).toContainText(
        'Desde que aceptaste, cambió el contenido de la ficha.',
      );
      await auditarAccesibilidad();

      // A cambia la ficha mientras B la lee.
      const nuevo = `Reserva de cubículos en línea (${marca}3).`;
      await editarPorApi(nuevo);
      await consentimiento(page).getByRole('button', { name: 'Aceptar esta versión' }).click();
      // Se anuncia (contenedor de avisos con aria-live) y se recarga el contenido.
      await expect(page.getByRole('alert').filter({ hasText: MENSAJE_409 })).toBeVisible();
      await expect(
        page.getByRole('region', { name: 'Contenido de la ficha' }).getByLabel('Resumen'),
      ).toHaveValue(nuevo);
      await expect(page.locator('#titulo-consentimiento')).toBeFocused();
      // No se aceptó solo.
      await expect(renglon(page, B)).toContainText('Aceptó una versión anterior');

      await consentimiento(page).getByRole('button', { name: 'Aceptar esta versión' }).click();
      await expect(page.getByText('Diste tu consentimiento.')).toBeVisible();
      await expect(renglon(page, B)).toContainText('Aceptó esta versión');
      if (vista.nombre === '390 px') await sinDesbordeHorizontal(page);
    });

    test('A acepta esta versión y la envía a revisión', async ({
      page,
      iniciarSesion,
      auditarAccesibilidad,
    }) => {
      await iniciarSesion('alumnaContenido');
      await abrirMiVitrina(page);
      await consentimiento(page).getByRole('button', { name: 'Aceptar esta versión' }).click();
      await expect(page.getByText('Diste tu consentimiento.')).toBeVisible();
      const enviar = page.getByRole('button', { name: 'Enviar a revisión' });
      await expect(enviar).toBeEnabled();
      await enviar.click();
      await expect(page.getByText('Ficha enviada a revisión.')).toBeVisible();
      await expect(page.getByRole('status').getByText('En revisión')).toBeVisible();
      await auditarAccesibilidad();
    });

    test('el mentor ve los dos consentimientos vigentes y la aprueba', async ({
      page,
      iniciarSesion,
      auditarAccesibilidad,
    }) => {
      await iniciarSesion('mentorContenido');
      await page.goto('/#/revisiones-vitrina');
      await esperarCarga(page);
      const tarjeta = page
        .getByRole('listitem')
        .filter({ has: page.getByRole('heading', { name: NOMBRE }) });
      await expect(tarjeta).toBeVisible();
      for (const nombre of [A, B]) {
        await expect(
          tarjeta.locator('.consentimientos__item').filter({ hasText: nombre }),
        ).toContainText('Aceptó esta versión');
      }
      await auditarAccesibilidad();
      await tarjeta.getByRole('button', { name: /^Aprobar/ }).click();
      await page
        .getByRole('dialog', { name: 'Aprobar y publicar la ficha' })
        .getByRole('button', { name: 'Aprobar y publicar' })
        .click();
      await expect(page.getByText('Ficha aprobada: ya es pública.')).toBeVisible();
      if (vista.nombre === '390 px') await sinDesbordeHorizontal(page);
    });
  });
}
