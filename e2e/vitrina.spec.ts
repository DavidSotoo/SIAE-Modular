// Vitrina y Eventos (Fase 1): sitio publico sin sesion, flujo de la
// coordinacion (crear, publicar, subir foto con el almacenamiento falso),
// moderacion y el procesamiento de fotos en el navegador.
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { E2E, EVENTOS_E2E, MOTIVO_RETIRO_E2E, VITRINA_E2E } from './entorno.js';
import { test, expect, esperarCarga } from './fixtures.js';

const CORREO_CONTACTO = 'siaumodular@gmail.com';
const CONTACTO_RETIRO =
  `Para pedir que se quite una foto, escribe al equipo de SIAE-Modular a ${CORREO_CONTACTO} ` +
  'o acude a la coordinación de proyectos modulares.';

test.describe('visitante sin sesion', () => {
  test('ve la lista, abre un evento y navega la galeria con el teclado', async ({ page }) => {
    await page.goto('/eventos');
    // No lo manda al login: la pagina es publica y sin hash.
    await expect(page).toHaveURL(/\/eventos$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Eventos de proyectos modulares' }),
    ).toBeVisible();
    await expect(page).toHaveTitle('Eventos · SIAE CUCEI');

    const proximos = page.getByRole('region', { name: 'Próximos eventos' });
    const pasados = page.getByRole('region', { name: 'Eventos pasados' });
    await expect(proximos.getByRole('link', { name: EVENTOS_E2E.proximo.titulo })).toBeVisible();
    await expect(pasados.getByRole('link', { name: EVENTOS_E2E.pasado.titulo })).toBeVisible();
    await expect(proximos.getByRole('link', { name: EVENTOS_E2E.pasado.titulo })).toHaveCount(0);

    await pasados.getByRole('link', { name: EVENTOS_E2E.pasado.titulo }).click();
    await expect(page).toHaveURL(new RegExp(`/eventos/${EVENTOS_E2E.pasado.slug}$`));
    await expect(
      page.getByRole('heading', { level: 1, name: EVENTOS_E2E.pasado.titulo }),
    ).toBeVisible();
    await expect(page).toHaveTitle(`${EVENTOS_E2E.pasado.titulo} · Eventos SIAE CUCEI`);
    await expect(page.locator('meta[name="description"]')).toHaveAttribute(
      'content',
      'Evento sembrado para las pruebas de interfaz.',
    );

    // Solo las 3 aprobadas; la retirada no aparece.
    const miniaturas = page.locator('.galeria__abrir');
    await expect(miniaturas).toHaveCount(3);
    await expect(page.getByAltText('Asesores evaluando un proyecto')).toHaveCount(0);

    await miniaturas.first().click();
    const visor = page.getByRole('dialog');
    await expect(visor).toBeVisible();
    await expect(visor.getByRole('heading')).toHaveText(/Foto 1 de 3/);
    await expect(
      visor.getByRole('img', { name: 'Stands de los equipos en la explanada' }),
    ).toBeVisible();

    await page.keyboard.press('ArrowRight');
    await expect(visor.getByRole('heading')).toHaveText(/Foto 2 de 3/);
    await expect(
      visor.getByRole('img', { name: 'Equipo presentando en el escenario' }),
    ).toBeVisible();
    await page.keyboard.press('End');
    await expect(visor.getByRole('heading')).toHaveText(/Foto 3 de 3/);
    await page.keyboard.press('ArrowRight'); // da la vuelta al principio
    await expect(visor.getByRole('heading')).toHaveText(/Foto 1 de 3/);

    await page.keyboard.press('Escape');
    await expect(visor).toBeHidden();
    // El foco vuelve a la miniatura que abrio el visor.
    await expect(miniaturas.first()).toBeFocused();
  });

  test('no puede retirar fotos: la página dice a quién acudir', async ({ page }) => {
    for (const ruta of [
      `/eventos/${EVENTOS_E2E.pasado.slug}`,
      `/vitrina/proyectos/${VITRINA_E2E.historico.slug}`,
    ]) {
      await page.goto(ruta);
      await expect(page.getByText(CONTACTO_RETIRO)).toBeVisible();
      await expect(page.getByRole('link', { name: CORREO_CONTACTO })).toHaveAttribute(
        'href',
        `mailto:${CORREO_CONTACTO}`,
      );
      await expect(page.getByRole('button', { name: /retiro/i })).toHaveCount(0);
      await page.locator('.galeria__abrir').first().click();
      const visor = page.getByRole('dialog');
      await expect(visor).toBeVisible();
      await expect(visor.getByRole('button', { name: /retiro/i })).toHaveCount(0);
      await page.keyboard.press('Escape');
    }
    // Sin fotos, la línea no aparece.
    await page.goto(`/eventos/${EVENTOS_E2E.proximo.slug}`);
    await expect(page.getByText('Este evento todavía no tiene fotos publicadas.')).toBeVisible();
    await expect(page.getByText(CONTACTO_RETIRO)).toHaveCount(0);
  });

  for (const tema of ['light', 'dark'] as const) {
    test(`el contacto para quitar fotos cabe a 390 px (${tema === 'light' ? 'claro' : 'oscuro'})`, async ({
      page,
      auditarAccesibilidad,
    }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.emulateMedia({ colorScheme: tema });
      for (const [nombre, ruta] of [
        ['evento', `/eventos/${EVENTOS_E2E.pasado.slug}`],
        ['proyecto', `/vitrina/proyectos/${VITRINA_E2E.historico.slug}`],
      ]) {
        await page.goto(ruta);
        await esperarCarga(page);
        await expect(page.locator('html')).toHaveAttribute('data-theme', tema);
        const contacto = page.getByText(CONTACTO_RETIRO);
        await contacto.scrollIntoViewIfNeeded();
        await expect(contacto).toBeVisible();
        const desborde = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(desborde, 'scroll horizontal en la página').toBeLessThanOrEqual(0);
        await auditarAccesibilidad();
        await page.screenshot({
          path: `test-results/capturas/contacto-foto-${nombre}-390-${tema}.png`,
        });
      }
    });
  }

  test('un evento que no existe muestra su estado de no encontrado', async ({ page }) => {
    await page.goto('/eventos/no-existe-este-evento');
    await expect(page.getByRole('heading', { name: 'Evento no encontrado' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Ver todos los eventos' })).toBeVisible();
  });

  test('el login ofrece el enlace publico a Eventos', async ({ page }) => {
    await page.goto('/#/login');
    await page.getByRole('link', { name: 'Eventos' }).click();
    await expect(page).toHaveURL(/\/eventos$/);
  });
});

test.describe('coordinacion', () => {
  test('crea un evento, lo publica y sube una foto', async ({ page, iniciarSesion }) => {
    const titulo = `E2E-Presentaciones finales ${Date.now()}`;
    // Relativo a hoy: el formulario solo acepta del año pasado a dos años adelante.
    const anio = new Date().getFullYear();
    await iniciarSesion('admin');
    await page.goto('/#/admin/eventos');
    await esperarCarga(page);
    await expect(page.getByRole('heading', { name: 'Eventos', exact: true })).toBeVisible();
    await expect(page.getByText('Archivar oculta el evento del sitio público')).toBeVisible();

    // ─── Crear ───
    await page.getByRole('button', { name: 'Nuevo evento' }).click();
    const form = page.getByRole('dialog', { name: 'Nuevo evento' });
    const crear = form.getByRole('button', { name: 'Crear borrador' });
    await expect(crear).toBeDisabled();
    await form.getByLabel('Título').fill(titulo);
    await form.getByLabel('Tipo').selectOption('presentacion_final');
    await form.getByLabel('Ciclo').fill('2026B');
    await form.getByLabel('Inicio').fill(`${anio}-12-15T10:00`);
    await form.getByLabel('Fin').fill(`${anio}-12-15T09:00`);
    await form.getByLabel('Lugar').click(); // sale del campo: se muestra el error
    await expect(form.getByText('El fin no puede ser antes del inicio.')).toBeVisible();
    await expect(crear).toBeDisabled();
    await form.getByLabel('Fin').fill(`${anio}-12-15T13:00`);
    await form.getByLabel('Lugar').fill('Auditorio Matute Remus');
    await expect(crear).toBeEnabled();
    await crear.click();
    await expect(page.getByText('Evento creado como borrador.')).toBeVisible();

    const fila = page.getByRole('row').filter({ hasText: titulo });
    await expect(fila.getByText('Borrador')).toBeVisible();

    // ─── Publicar ───
    await fila.getByRole('button', { name: /Publicar/ }).click();
    await expect(fila.getByText('Publicado')).toBeVisible();

    // ─── Subir foto (FakeStorageProvider) ───
    await fila.getByRole('button', { name: /Fotos/ }).click();
    const panel = page.locator('#panel-fotos');
    await expect(panel.getByRole('heading', { name: `Fotos de “${titulo}”` })).toBeVisible();
    await panel.locator('#input-fotos').setInputFiles({
      name: 'presentacion.png',
      mimeType: 'image/png',
      buffer: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
        'base64',
      ),
    });
    const subir = panel.getByRole('button', { name: 'Subir 1 foto' });
    await expect(subir).toBeDisabled(); // falta el texto alternativo
    await panel
      .getByLabel('Texto alternativo (obligatorio)')
      .fill('Equipo exponiendo su proyecto final');
    await expect(subir).toBeEnabled();
    await subir.click();
    await expect(page.getByText('1 foto subida.')).toBeVisible();

    const subida = panel.getByRole('img', { name: 'Equipo exponiendo su proyecto final' });
    await expect(subida).toBeVisible();
    await expect(panel.getByText('Aprobada')).toBeVisible();
    // La imagen la sirve el proveedor falso y si carga (CSP y CORP correctos).
    await expect
      .poll(() => subida.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(0);

    // ─── Ya es publica ───
    const slug = await fila.getByRole('link', { name: titulo }).getAttribute('href');
    await page.goto(slug!);
    await expect(page.getByRole('heading', { level: 1, name: titulo })).toBeVisible();
    await expect(
      page.getByRole('img', { name: 'Equipo exponiendo su proyecto final' }),
    ).toBeVisible();
  });

  test('modera una foto retirada: el motivo se ve como texto y se restaura', async ({
    page,
    iniciarSesion,
  }) => {
    await iniciarSesion('admin');
    await page.goto('/#/admin/moderacion');
    await esperarCarga(page);
    await page.getByRole('tab', { name: 'Retiradas' }).click();

    const tarjeta = page
      .locator('.moderacion__item')
      .filter({ hasText: 'Asesores evaluando un proyecto' });
    // El HTML del motivo no se interpreta: se ve literal.
    await expect(tarjeta.getByText(MOTIVO_RETIRO_E2E)).toBeVisible();
    await expect(tarjeta.locator('dd b')).toHaveCount(0);

    await tarjeta.getByRole('button', { name: /Restaurar/ }).click();
    await expect(page.getByText('Foto restaurada.')).toBeVisible();
    await expect(tarjeta).toHaveCount(0);
  });

  for (const foto of [
    {
      de: 'un evento',
      alt: 'Participantes del taller trabajando en equipo',
      busqueda: 'GALERIA participantes',
      ruta: `/eventos/${EVENTOS_E2E.retiro.slug}`,
      ancho: 1280,
    },
    {
      de: 'una ficha',
      alt: 'Prototipo del brazo clasificador',
      busqueda: 'robot historico',
      ruta: `/vitrina/proyectos/${VITRINA_E2E.historico.slug}`,
      ancho: 390,
    },
  ]) {
    test(`busca una foto aprobada de ${foto.de}, la retira y la restaura (${foto.ancho} px)`, async ({
      page,
      iniciarSesion,
      auditarAccesibilidad,
    }) => {
      await page.setViewportSize({ width: foto.ancho, height: 900 });
      await iniciarSesion('admin');
      await page.goto('/#/admin/moderacion');
      await esperarCarga(page);
      await expect(page.getByRole('tab')).toHaveText([/Pendientes/, /Aprobadas/, /Retiradas/]);
      await page.getByRole('tab', { name: 'Aprobadas' }).click();

      const buscar = page.getByLabel('Buscar foto');
      await buscar.fill('zzz no existe');
      await expect(page.getByText('Ninguna foto coincide con tu búsqueda.')).toBeVisible();
      await buscar.fill(foto.busqueda); // sin acentos ni mayúsculas
      const tarjeta = page.locator('.moderacion__item').filter({ hasText: foto.alt });
      await expect(tarjeta).toHaveCount(1);
      await expect(page.locator('.moderacion__item')).toHaveCount(1);
      await auditarAccesibilidad();

      await tarjeta.getByRole('button', { name: /^Retirar/ }).click();
      const modal = page.getByRole('dialog', { name: 'Retirar foto' });
      await modal.getByLabel(/^Motivo/).fill('Lo pidió quien aparece');
      await auditarAccesibilidad();
      await modal.getByRole('button', { name: 'Retirar foto' }).click();
      await expect(page.getByText('Foto retirada.')).toBeVisible();
      await expect(tarjeta).toHaveCount(0);

      await page.goto(foto.ruta);
      await expect(page.getByText(/todavía no tiene fotos publicadas/)).toBeVisible();

      await page.goto('/#/admin/moderacion');
      await esperarCarga(page);
      await page.getByRole('tab', { name: 'Retiradas' }).click();
      await expect(tarjeta).toContainText('Lo pidió quien aparece');
      await tarjeta.getByRole('button', { name: /^Restaurar/ }).click();
      await expect(page.getByText('Foto restaurada.')).toBeVisible();
      await page.goto(foto.ruta);
      await expect(page.locator('.galeria__abrir')).toHaveCount(1);
    });
  }

  test('el menu lateral ofrece Eventos y Moderacion solo a la coordinacion', async ({
    page,
    iniciarSesion,
  }) => {
    await iniciarSesion('alumnaConProyecto');
    await page.goto('/#/admin/eventos');
    await expect(page).toHaveURL(/#\/perfil$/);
    const menu = page.getByRole('navigation', { name: 'Menú lateral' });
    await expect(menu.locator('a[href="#/admin/eventos"]')).toHaveCount(0);
    await expect(menu.locator('a[href="/eventos"]')).toBeVisible();
  });
});

test.describe('procesamiento de fotos en el navegador', () => {
  test('endereza una foto con orientacion EXIF y le quita los metadatos', async ({ page }) => {
    // Muestra de 60x40 guardada "acostada", con Orientation=6 (girar 90°) y GPS.
    const muestra = readFileSync('e2e/muestras/foto-orientacion-6.jpg').toString('base64');
    await page.goto('/eventos');

    const r = await page.evaluate(async (b64) => {
      const ruta = '/src/utils/imagen.ts';
      const { procesarImagen } = (await import(
        /* @vite-ignore */ ruta
      )) as typeof import('../frontend/src/utils/imagen.js');
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const entrada = new Blob([bytes], { type: 'image/jpeg' });
      const original = new TextDecoder('latin1').decode(bytes);
      const { blob, ancho, alto } = await procesarImagen(entrada);
      const salida = new TextDecoder('latin1').decode(new Uint8Array(await blob.arrayBuffer()));
      return {
        ancho,
        alto,
        tipo: blob.type,
        exifEnOriginal: original.includes('Exif'),
        exifEnSalida: salida.includes('Exif'),
      };
    }, muestra);

    expect(r.exifEnOriginal).toBe(true);
    // Enderezada: el lado largo queda vertical.
    expect([r.ancho, r.alto]).toEqual([40, 60]);
    expect(r.tipo).toBe('image/webp');
    expect(r.exifEnSalida).toBe(false);
  });

  test('reduce a 2000 px y conserva PNG con transparencia', async ({ page }) => {
    await page.goto('/eventos');
    const r = await page.evaluate(async () => {
      const ruta = '/src/utils/imagen.ts';
      const { procesarImagen } = (await import(
        /* @vite-ignore */ ruta
      )) as typeof import('../frontend/src/utils/imagen.js');
      const c = document.createElement('canvas');
      c.width = 3000;
      c.height = 1500;
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = 'rgba(0, 51, 102, 0.5)'; // semitransparente
      ctx.fillRect(0, 0, 3000, 1500);
      const png = await new Promise<Blob>((res) => c.toBlob((b) => res(b!), 'image/png'));
      const out = await procesarImagen(png);
      return { ancho: out.ancho, alto: out.alto, tipo: out.blob.type };
    });
    expect(r).toEqual({ ancho: 2000, alto: 1000, tipo: 'image/png' });
  });
});

test.describe('zona horaria del formulario de eventos', () => {
  // La coordinacion captura desde un navegador en Tokio (UTC+9): el evento debe
  // guardarse a la hora de Guadalajara (UTC-6), no a la del navegador.
  test.use({ timezoneId: 'Asia/Tokyo' });

  test('captura y muestra en hora de Guadalajara aunque el navegador este en otra zona', async ({
    page,
    iniciarSesion,
  }) => {
    const titulo = `E2E-Zona horaria ${Date.now()}`;
    // Relativo a hoy: el formulario solo acepta del año pasado a dos años adelante.
    const anio = new Date().getFullYear() + 1;
    await iniciarSesion('admin');
    await page.goto('/#/admin/eventos');
    await esperarCarga(page);
    expect(await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone)).toBe(
      'Asia/Tokyo',
    );

    await page.getByRole('button', { name: 'Nuevo evento' }).click();
    const form = page.getByRole('dialog', { name: 'Nuevo evento' });
    await expect(form.getByText('(Hora de Guadalajara)')).toHaveCount(2);
    await form.getByLabel('Título').fill(titulo);
    await form.getByLabel('Tipo').selectOption('feria');
    await form.getByLabel('Ciclo').fill('2027A');
    await form.getByLabel('Inicio (Hora de Guadalajara)').fill(`${anio}-03-20T10:00`);
    await form.getByLabel('Fin (Hora de Guadalajara)').fill(`${anio}-03-20T13:30`);
    await form.getByRole('button', { name: 'Crear borrador' }).click();
    await expect(page.getByText('Evento creado como borrador.')).toBeVisible();

    // En la base: 10:00 en Guadalajara = 16:00 UTC (no 01:00 UTC, que seria
    // las 10:00 de Tokio).
    const db = new pg.Client({ connectionString: E2E.databaseUrl });
    await db.connect();
    try {
      const { rows } = await db.query<{ inicio: Date; fin: Date }>(
        `SELECT inicio, fin FROM eventos WHERE titulo = $1`,
        [titulo],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0].inicio.toISOString()).toBe(`${anio}-03-20T16:00:00.000Z`);
      expect(rows[0].fin.toISOString()).toBe(`${anio}-03-20T19:30:00.000Z`);
    } finally {
      await db.end();
    }

    // Al editar, el formulario vuelve a mostrar la hora de Guadalajara.
    const fila = page.getByRole('row').filter({ hasText: titulo });
    await fila.getByRole('button', { name: /Editar/ }).click();
    const editar = page.getByRole('dialog', { name: 'Editar evento' });
    await expect(editar.getByLabel('Inicio (Hora de Guadalajara)')).toHaveValue(
      `${anio}-03-20T10:00`,
    );
    await expect(editar.getByLabel('Fin (Hora de Guadalajara)')).toHaveValue(`${anio}-03-20T13:30`);
  });
});
