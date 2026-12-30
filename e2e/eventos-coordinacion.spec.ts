// Coordinación de eventos: formulario "Nuevo evento" (hallazgo 6) y eventos
// archivados, filtro y borrado de los que nunca se publicaron (hallazgo 11).
import pg from 'pg';
import { E2E, EVENTOS_E2E } from './entorno.js';
import { test, expect, esperarCarga } from './fixtures.js';
import type { Locator, Page } from '@playwright/test';

// Como lo ve la coordinación: el selector de fecha muestra "a. m./p. m.".
test.use({ locale: 'es-MX' });

async function abrirNuevoEvento(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'Nuevo evento' }).click();
  const form = page.getByRole('dialog', { name: 'Nuevo evento' });
  await expect(form).toBeVisible();
  // Se mide después de la animación de entrada del modal.
  await form.evaluate((el) =>
    Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)),
  );
  return form;
}

async function caja(l: Locator) {
  const b = await l.boundingBox();
  if (!b) throw new Error('sin caja');
  return b;
}

async function crearBorrador(page: Page, titulo: string): Promise<Locator> {
  const form = await abrirNuevoEvento(page);
  await form.getByLabel('Título').fill(titulo);
  await form.getByLabel('Ciclo').fill('2027A');
  // Relativo a hoy: el formulario solo acepta del año pasado a dos años adelante.
  const anio = new Date().getFullYear() + 1;
  await form.getByLabel(/^Inicio/).fill(`${anio}-03-20T10:00`);
  await form.getByLabel(/^Fin/).fill(`${anio}-03-20T12:00`);
  await form.getByRole('button', { name: 'Crear borrador' }).click();
  await expect(page.getByText('Evento creado como borrador.')).toBeVisible();
  return page.getByRole('row').filter({ hasText: titulo });
}

for (const tema of ['light', 'dark'] as const) {
  for (const ancho of [1280, 390]) {
    test(`formulario "Nuevo evento" alineado (tema ${tema === 'light' ? 'claro' : 'oscuro'}, ${ancho} px)`, async ({
      page,
      iniciarSesion,
      auditarAccesibilidad,
    }) => {
      await page.setViewportSize({ width: ancho, height: 900 });
      await iniciarSesion('admin', { tema });
      await page.goto('/#/admin/eventos');
      await esperarCarga(page);
      const form = await abrirNuevoEvento(page);

      const tipo = await caja(form.getByLabel('Tipo'));
      const ciclo = await caja(form.getByLabel('Ciclo'));
      const inicio = await caja(form.getByLabel(/^Inicio/));
      const fin = await caja(form.getByLabel(/^Fin/));

      // Cada par (Tipo/Ciclo, Inicio/Fin) va lado a lado a la misma altura o
      // apilado con el mismo ancho; nunca a medio desfase. Mismo alto siempre.
      for (const [a, b] of [
        [tipo, ciclo],
        [inicio, fin],
      ]) {
        expect(Math.abs(a.height - b.height)).toBeLessThanOrEqual(1);
        if (Math.abs(a.y - b.y) <= 1) {
          expect(b.x).toBeGreaterThan(a.x + a.width);
        } else {
          expect(b.y).toBeGreaterThan(a.y + a.height);
          expect(Math.abs(a.x - b.x)).toBeLessThanOrEqual(1);
          expect(Math.abs(a.width - b.width)).toBeLessThanOrEqual(1);
        }
      }
      expect(Math.abs(tipo.height - inicio.height)).toBeLessThanOrEqual(1);
      // El select no recorta "Presentación final".
      expect(
        await form
          .getByLabel('Tipo')
          .evaluate((el: HTMLSelectElement) => el.scrollWidth <= el.clientWidth),
      ).toBe(true);
      // Ancho suficiente para "dd/mm/aaaa, hh:mm a. m." (16 rem).
      expect(inicio.width).toBeGreaterThanOrEqual(256);
      expect(fin.width).toBeGreaterThanOrEqual(256);

      // Nada se sale del modal ni de la página.
      const modal = await caja(form);
      expect(inicio.x + inicio.width).toBeLessThanOrEqual(modal.x + modal.width);
      expect(fin.x + fin.width).toBeLessThanOrEqual(modal.x + modal.width);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true);

      // Con fecha capturada, en es-MX: "dd/mm/aaaa, hh:mm a. m." debe verse completo.
      const anio = new Date().getFullYear();
      await form.getByLabel(/^Inicio/).fill(`${anio}-12-15T10:00`);
      await form.getByLabel(/^Fin/).fill(`${anio}-12-15T13:00`);
      await page.screenshot({
        path: `test-results/capturas/nuevo-evento-${tema}-${ancho}.png`,
      });
      await auditarAccesibilidad();
    });
  }
}

test('las fechas van del año pasado a dos años adelante; un año de 6 dígitos no pasa', async ({
  page,
  iniciarSesion,
}) => {
  await iniciarSesion('admin');
  await page.goto('/#/admin/eventos');
  await esperarCarga(page);
  const form = await abrirNuevoEvento(page);
  const anio = new Date().getFullYear();
  const inicio = form.getByLabel(/^Inicio/);
  await expect(inicio).toHaveAttribute('min', `${anio - 1}-01-01T00:00`);
  await expect(inicio).toHaveAttribute('max', `${anio + 2}-12-31T23:59`);
  await expect(form.getByLabel(/^Fin/)).toHaveAttribute('max', `${anio + 2}-12-31T23:59`);

  await form.getByLabel('Título').fill('E2E-Año fuera de rango');
  const crear = form.getByRole('button', { name: 'Crear borrador' });
  const mensaje = `Elige una fecha entre ${anio - 1} y ${anio + 2}.`;

  // Un año de 6 dígitos (el selector lo deja escribir sin min/max).
  await inicio.evaluate((el: HTMLInputElement) => {
    el.value = '202620-01-01T10:00';
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new Event('blur'));
  });
  await form.getByLabel('Lugar').click();
  await expect(form.getByText(mensaje)).toBeVisible();
  await expect(crear).toBeDisabled();

  // Antes del rango.
  await inicio.fill(`${anio - 3}-05-01T10:00`);
  await form.getByLabel('Lugar').click();
  await expect(form.getByText(mensaje)).toBeVisible();

  // Dentro del rango.
  await inicio.fill(`${anio + 1}-05-01T10:00`);
  await form.getByLabel(/^Fin/).fill(`${anio + 1}-05-01T12:00`);
  await form.getByLabel('Lugar').click();
  await expect(form.getByText(mensaje)).toBeHidden();
  await expect(crear).toBeEnabled();
});

test('un borrador se elimina con confirmación y queda en la auditoría; un publicado no ofrece Eliminar', async ({
  page,
  iniciarSesion,
}) => {
  const titulo = `E2E-Borrador para eliminar ${Date.now()}`;
  await iniciarSesion('admin');
  await page.goto('/#/admin/eventos');
  await esperarCarga(page);

  // Los eventos sembrados están publicados: sin botón Eliminar.
  const publicado = page.getByRole('row').filter({ hasText: EVENTOS_E2E.proximo.titulo });
  await expect(publicado.getByRole('button', { name: /Archivar/ })).toBeVisible();
  await expect(publicado.getByRole('button', { name: /Eliminar/ })).toHaveCount(0);

  const fila = await crearBorrador(page, titulo);
  await fila.getByRole('button', { name: `Eliminar ${titulo}` }).click();
  const modal = page.getByRole('dialog', { name: 'Eliminar evento' });
  await expect(modal.getByText('No se puede deshacer.')).toBeVisible();
  // Cancelar no borra nada.
  await modal.getByRole('button', { name: 'Cancelar' }).click();
  await expect(fila).toBeVisible();

  await fila.getByRole('button', { name: `Eliminar ${titulo}` }).click();
  await modal.getByRole('button', { name: 'Eliminar definitivamente' }).click();
  await expect(page.getByText('Evento eliminado.')).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: titulo })).toHaveCount(0);

  const db = new pg.Client({ connectionString: E2E.databaseUrl });
  await db.connect();
  try {
    const ev = await db.query(`SELECT 1 FROM eventos WHERE titulo = $1`, [titulo]);
    expect(ev.rowCount).toBe(0);
    const aud = await db.query<{ estado_nuevo: string }>(
      `SELECT estado_nuevo FROM vitrina_auditoria
       WHERE entidad = 'evento' AND comentario LIKE $1`,
      [`%${titulo}%`],
    );
    expect(aud.rows.map((r) => r.estado_nuevo)).toEqual(['eliminado']);
  } finally {
    await db.end();
  }
});

test('"Mostrar archivados" está apagado por defecto y muestra los archivados al marcarlo', async ({
  page,
  iniciarSesion,
}) => {
  const titulo = `E2E-Borrador archivado ${Date.now()}`;
  await iniciarSesion('admin');
  await page.goto('/#/admin/eventos');
  await esperarCarga(page);
  const casilla = page.getByRole('checkbox', { name: 'Mostrar archivados' });
  await expect(casilla).not.toBeChecked();

  const fila = await crearBorrador(page, titulo);
  await fila.getByRole('button', { name: `Archivar ${titulo}` }).click();
  await page
    .getByRole('dialog', { name: 'Archivar evento' })
    .getByRole('button', { name: 'Archivar' })
    .click();
  await expect(page.getByText('Evento archivado.')).toBeVisible();

  // Oculto por defecto.
  await expect(page.getByRole('row').filter({ hasText: titulo })).toHaveCount(0);
  await expect(page.getByText(/archivados? ocultos?\./)).toBeVisible();

  // Visible al marcar la casilla; como nunca se publicó, se puede eliminar.
  await casilla.check();
  const archivada = page.getByRole('row').filter({ hasText: titulo });
  await expect(archivada.getByText('Archivado', { exact: true })).toBeVisible();
  await expect(archivada.getByRole('button', { name: `Eliminar ${titulo}` })).toBeVisible();

  await casilla.uncheck();
  await expect(page.getByRole('row').filter({ hasText: titulo })).toHaveCount(0);
});
