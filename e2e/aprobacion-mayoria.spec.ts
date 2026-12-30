// La ficha se publica con la mayoría del equipo, con axe, en escritorio y a
// 390 px. Equipo de tres: dos aprueban → se envía → el mentor da el visto
// bueno → la página pública muestra los TRES nombres. Después: el diálogo de
// retirar la aprobación dice antes si la baja, y quien se une confirma que su
// nombre aparecerá.
import { E2E, VITRINA_E2E, type ClaveUsuario } from './entorno.js';
import { test, expect, esperarCarga, sesionDe } from './fixtures.js';
import type { Page } from '@playwright/test';

test.describe.configure({ mode: 'serial' });

const FICHA = VITRINA_E2E.mayoria.ficha;
const A = 'E2E-Lía Mayoría';
const B = 'E2E-Mateo Mayoría';
const C = 'E2E-Olga Mayoría';

interface MiFichaApi {
  ficha: { id_ficha: number; estado_publicacion: string } | null;
  referencia_contenido: string;
  aprobacion: { aprobadas: number; integrantes: number };
}

async function api(clave: ClaveUsuario, metodo: string, ruta: string, cuerpo?: unknown) {
  const res = await fetch(`${E2E.backendUrl}/api${ruta}`, {
    method: metodo,
    headers: {
      Authorization: `Bearer ${sesionDe(clave).token}`,
      ...(cuerpo === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
  });
  expect(res.ok, `${metodo} ${ruta}: ${res.status}`).toBe(true);
  const texto = await res.text();
  return texto ? JSON.parse(texto) : null;
}

const miFicha = (): Promise<MiFichaApi> => api('alumnaMayoria', 'GET', '/vitrina/mi-ficha');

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

const aprobacion = (page: Page) => page.getByRole('region', { name: 'Aprobación del equipo' });
const renglon = (page: Page, nombre: string) =>
  aprobacion(page).getByRole('listitem').filter({ hasText: nombre });

for (const vista of [
  { nombre: 'escritorio', viewport: { width: 1280, height: 900 } },
  { nombre: '390 px', viewport: { width: 390, height: 844 } },
] as const) {
  test.describe(`Mayoría del equipo (${vista.nombre})`, () => {
    test.use({ viewport: vista.viewport });

    test('con una de tres aprobaciones no se puede enviar', async ({
      page,
      iniciarSesion,
      auditarAccesibilidad,
    }) => {
      // Una vuelta anterior pudo dejarla publicada: la coordinación la retira.
      const previa = (await miFicha()).ficha;
      if (previa && ['publicada', 'en_revision'].includes(previa.estado_publicacion)) {
        await api('admin', 'PATCH', `/admin/fichas/${previa.id_ficha}`, { accion: 'retirar' });
      }
      await iniciarSesion('alumnaMayoria');
      await abrirMiVitrina(page);
      await expect(page.getByRole('button', { name: 'Retirar ficha' })).toHaveCount(0);
      const editor = page.getByRole('region', { name: 'Contenido de la ficha' });
      await editor.getByLabel('Nombre del proyecto').fill(FICHA.nombre);
      await editor.getByLabel('Resumen').fill(`Riego por humedad del suelo (${vista.nombre}).`);
      await editor.getByLabel('¿Qué problema resuelve?').fill('El huerto se riega de más.');
      await editor.getByLabel('¿Cómo lo resuelve?').fill('Sensores que abren cada válvula.');
      await editor.getByLabel('Área').selectOption({ label: 'Desarrollo Tecnológico' });
      await editor.getByLabel('Ciclo').fill('2026B');
      await editor.getByRole('button', { name: 'Guardar' }).click();
      await page
        .locator('#oferta-aceptar')
        .getByRole('button', { name: 'Aprobar esta versión' })
        .click();
      await expect(page.getByText('Aprobaste la ficha.')).toBeVisible();

      const progreso = '1 de 3 aprobaciones; falta 1 para poder enviarla';
      await expect(aprobacion(page).getByText(progreso)).toBeVisible();
      await expect(aprobacion(page)).toContainText('2026-12-v3');
      const enviar = page.getByRole('button', { name: 'Enviar a revisión' });
      await expect(enviar).toBeDisabled();
      await expect(enviar).toHaveAccessibleDescription(`${progreso}.`);
      await auditarAccesibilidad();
      await sinDesbordeHorizontal(page);
    });

    test('con la segunda aprobación ya se envía, sin esperar a la tercera', async ({
      page,
      iniciarSesion,
      auditarAccesibilidad,
    }) => {
      await iniciarSesion('companeroMayoria');
      await abrirMiVitrina(page);
      await aprobacion(page)
        .getByRole('button', { name: /^Aprobar (la ficha|esta versión)$/ })
        .click();
      await expect(
        aprobacion(page).getByText('2 de 3 aprobaciones; ya se puede enviar'),
      ).toBeVisible();
      await expect(renglon(page, C)).toContainText(/No ha aprobado|Aprobó una versión anterior/);
      await auditarAccesibilidad();
      await page.getByRole('button', { name: 'Enviar a revisión' }).click();
      await expect(page.getByText('Ficha enviada a revisión.')).toBeVisible();
      await expect(aprobacion(page).getByText('2 de 3 aprobaciones; hay mayoría')).toBeVisible();
      await sinDesbordeHorizontal(page);
    });

    test('el mentor ve la mayoría y la publica', async ({
      page,
      iniciarSesion,
      auditarAccesibilidad,
    }) => {
      await iniciarSesion('mentorMayoria');
      await page.goto('/#/revisiones-vitrina');
      await esperarCarga(page);
      const tarjeta = page
        .getByRole('listitem')
        .filter({ has: page.getByRole('heading', { name: FICHA.nombre }) });
      await expect(tarjeta.getByText('2 de 3; hay mayoría')).toBeVisible();
      await auditarAccesibilidad();
      await tarjeta.getByRole('button', { name: /^Aprobar/ }).click();
      const modal = page.getByRole('dialog', { name: 'Aprobar y publicar la ficha' });
      await expect(modal).toContainText('nombres completos de todos los integrantes');
      await modal.getByRole('button', { name: 'Aprobar y publicar' }).click();
      await expect(page.getByText('Ficha aprobada: ya es pública.')).toBeVisible();
    });

    test('la página pública muestra los tres nombres', async ({ page, auditarAccesibilidad }) => {
      await page.goto(`/vitrina/proyectos/${FICHA.slug}`);
      await expect(page.getByRole('heading', { level: 1, name: FICHA.nombre })).toBeVisible();
      const datos = page.getByRole('complementary', { name: 'Datos del proyecto' });
      for (const nombre of [A, B, C]) await expect(datos.getByText(nombre)).toBeVisible();
      await auditarAccesibilidad();
      await sinDesbordeHorizontal(page);
    });

    test('retirar la aprobación: el diálogo dice antes si la baja, con datos al día', async ({
      page,
      iniciarSesion,
      auditarAccesibilidad,
    }) => {
      await iniciarSesion('companeroMayoria');
      await abrirMiVitrina(page);
      await expect(page.locator('#ayuda-no-editable')).toContainText(
        'el equipo retira aprobaciones hasta perder la mayoría',
      );
      const retirar = aprobacion(page).getByRole('button', { name: 'Retirar mi aprobación' });
      const modal = page.getByRole('dialog', { name: 'Retirar mi aprobación' });

      // 2 de 3: este retiro la bajaría.
      await retirar.click();
      await expect(modal).toContainText('dejará de ser pública de inmediato y volverá a borrador');
      await expect(
        modal.getByRole('button', { name: 'Retirar y volver a borrador' }),
      ).toBeVisible();
      await expect(modal).toContainText('no recibirás avisos para aprobarla otra vez');
      await auditarAccesibilidad();
      await modal.getByRole('button', { name: 'Cancelar' }).click();
      await expect(retirar).toBeFocused();

      // La tercera aprueba con esta página abierta: el diálogo ya lo sabe.
      const deC: MiFichaApi = await api('terceraMayoria', 'GET', '/vitrina/mi-ficha');
      await api('terceraMayoria', 'POST', '/vitrina/mi-ficha/consentimiento', {
        referencia: deC.referencia_contenido,
      });
      await retirar.click();
      await expect(modal).toContainText('conserva la mayoría sin tu aprobación');
      await sinDesbordeHorizontal(page);
      await modal.getByRole('button', { name: 'Retirar mi aprobación' }).click();
      await expect(page.getByText('Retiraste tu aprobación.', { exact: true })).toBeVisible();
      await expect(renglon(page, B)).toContainText('Retiraste tu aprobación');
      expect((await miFicha()).ficha?.estado_publicacion).toBe('publicada');
    });
  });
}

test.describe('Unirse a un equipo con ficha pública (390 px)', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('se avisa antes que el nombre aparecerá; al unirse sin mayoría vuelve a borrador', async ({
    page,
    iniciarSesion,
    auditarAccesibilidad,
  }) => {
    await iniciarSesion('invitadoMayoria');
    await page.goto('/#/equipo');
    await esperarCarga(page);
    await page.getByRole('button', { name: 'Solicitudes de Equipo' }).click();
    const aceptar = page.getByRole('button', { name: 'Aceptar', exact: true });
    await aceptar.click();
    const modal = page.getByRole('dialog', { name: 'Tu nombre aparecerá en la vitrina' });
    await expect(modal).toContainText('tu nombre completo aparecerá en ella');
    await auditarAccesibilidad();

    // Cancelar no lo une.
    await modal.getByRole('button', { name: 'Cancelar' }).click();
    await expect(aceptar).toBeFocused();
    expect((await miFicha()).aprobacion.integrantes).toBe(3);

    await aceptar.click();
    await modal.getByRole('button', { name: 'Unirme al equipo' }).click();
    await expect(page.getByText('Te uniste al equipo.')).toBeVisible();
    // 2 de 4 ya no es mayoría.
    const despues = await miFicha();
    expect(despues.aprobacion).toMatchObject({ aprobadas: 2, integrantes: 4 });
    expect(despues.ficha?.estado_publicacion).toBe('borrador');
  });
});
