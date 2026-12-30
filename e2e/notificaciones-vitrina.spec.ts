// Notificaciones (Fase 2): avisos de la vitrina en la campana. Flujo real
// en escritorio y a 390 px, con axe: el equipo envía su ficha → el mentor ve
// el aviso y la aprueba → el equipo ve el aviso y abre la ficha pública.
// Además: Ctrl+clic no navega la pestaña actual, y un aviso #9 viejo de una
// ficha que ya no es pública muestra la página normal de "no encontrada".
//
// Usa su propio equipo (alumnaAvisos, companeroAvisos y mentorAvisos, todos
// 98/E2E-), así no choca con el flujo de vitrina-fichas.spec.ts.
import pg from 'pg';
import { E2E, VITRINA_E2E, type ClaveUsuario } from './entorno.js';
import { test, expect, esperarCarga, sesionDe } from './fixtures.js';
import type { Page } from '@playwright/test';

test.describe.configure({ mode: 'serial' });

const FICHA = VITRINA_E2E.avisos.ficha;
const TITULO_REVISION = `Ficha por revisar: «${FICHA.nombre}»`;
const TITULO_PUBLICADA = 'Tu ficha ya está publicada en la vitrina';

async function api(
  clave: ClaveUsuario,
  metodo: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  ruta: string,
  cuerpo?: unknown,
): Promise<{ status: number; body: unknown }> {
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

async function conDb<T>(fn: (db: pg.Client) => Promise<T>): Promise<T> {
  const db = new pg.Client({ connectionString: E2E.databaseUrl });
  await db.connect();
  try {
    return await fn(db);
  } finally {
    await db.end();
  }
}

/** Estado de la ficha del equipo de avisos (o null si no existe). */
async function estadoFicha(): Promise<{ id: number; estado: string } | null> {
  const r = await api('alumnaAvisos', 'GET', '/vitrina/mi-ficha');
  const ficha = (r.body as { ficha: { id_ficha: number; estado_publicacion: string } | null })
    .ficha;
  return ficha ? { id: ficha.id_ficha, estado: ficha.estado_publicacion } : null;
}

/** En móvil la campana vive en el cajón lateral: hay que abrirlo antes. */
async function abrirCampana(page: Page, movil: boolean) {
  if (movil) await page.locator('#btn-menu').click();
  await page.locator('.campana__boton').click();
  const panel = page.getByRole('region', { name: 'Avisos' });
  await expect(panel).toBeVisible();
  return panel;
}

/** Guarda la ficha completa (la crea, o la regresa a borrador si estaba retirada). */
async function guardarFicha(): Promise<void> {
  const ids = await conDb(async (db) => {
    const a = await db.query<{ id_area: number }>(
      `SELECT id_area FROM areas_interes WHERE nombre = 'Desarrollo Tecnológico'`,
    );
    const t = await db.query<{ id_skill: number }>(
      `SELECT id_skill FROM skills WHERE nombre = 'TypeScript'`,
    );
    return { area: a.rows[0].id_area, skill: t.rows[0].id_skill };
  });
  const guardar = await api('alumnaAvisos', 'PUT', '/vitrina/mi-ficha', {
    nombre: FICHA.nombre,
    resumen: 'Registro de uso del laboratorio con avisos al equipo.',
    problema: 'Nadie sabía quién usó el equipo ni cuándo.',
    solucion: 'Una bitácora web que avisa al responsable de cada equipo.',
    id_area: ids.area,
    ciclo: '2026B',
    tecnologias: [ids.skill],
  });
  expect(guardar.status).toBe(200);
}

/**
 * Deja la ficha lista para enviarse, venga del estado que venga (primera
 * vuelta, segunda vuelta o un reintento del CI): completa y aprobada por los
 * dos. Por API: lo que se prueba aquí son los avisos.
 */
async function dejarListaParaEnviar(): Promise<void> {
  const f = await estadoFicha();
  if (!f || f.estado === 'retirada') {
    await guardarFicha();
  } else if (f.estado === 'publicada' || f.estado === 'en_revision') {
    // Un integrante retira su aprobación (equipo de dos, sin mayoría): la ficha vuelve a borrador.
    expect(
      (await api('companeroAvisos', 'DELETE', '/vitrina/mi-ficha/consentimiento')).status,
    ).toBe(200);
  }
  for (const c of ['alumnaAvisos', 'companeroAvisos'] as const) {
    // Como la página: aprueba lo que acaba de ver (referencia de GET mi-ficha, #36).
    const vista = (await api(c, 'GET', '/vitrina/mi-ficha')).body as {
      referencia_contenido: string;
    };
    const res = await api(c, 'POST', '/vitrina/mi-ficha/consentimiento', {
      referencia: vista.referencia_contenido,
    });
    expect(res.status).toBe(200);
  }
  expect(['borrador', 'rechazada']).toContain((await estadoFicha())?.estado);
}

test.afterAll(async () => {
  // Que la ficha no se quede pública para las demás pruebas de la vitrina.
  const f = await estadoFicha();
  if (f && f.estado === 'publicada') {
    await api('admin', 'PATCH', `/admin/fichas/${f.id}`, { accion: 'retirar' });
  }
});

for (const movil of [false, true]) {
  test.describe(movil ? 'a 390 px' : 'escritorio', () => {
    if (movil) test.use({ viewport: { width: 390, height: 844 } });

    test('el equipo envía su ficha a revisión', async ({ page, iniciarSesion }) => {
      await dejarListaParaEnviar();
      await iniciarSesion('alumnaAvisos');
      await page.goto('/#/mi-vitrina');
      await esperarCarga(page);
      const enviado = page.waitForResponse(
        (r) => r.url().endsWith('/vitrina/mi-ficha/enviar') && r.request().method() === 'POST',
      );
      await page.getByRole('button', { name: /Enviar a revisión/ }).click();
      expect((await enviado).status()).toBe(200);
      expect((await estadoFicha())?.estado).toBe('en_revision');
    });

    test('el mentor ve el aviso, lo abre y aprueba la ficha', async ({
      page,
      iniciarSesion,
      auditarAccesibilidad,
    }) => {
      await iniciarSesion('mentorAvisos');
      await page.goto('/#/perfil');
      await esperarCarga(page);
      const panel = await abrirCampana(page, movil);
      const aviso = panel
        .getByRole('link', { name: new RegExp(`^${escaparRegex(TITULO_REVISION)}`) })
        .first();
      await expect(aviso).toBeVisible();
      await expect(aviso).toContainText('No leído');
      await auditarAccesibilidad();

      await aviso.click();
      await expect(page).toHaveURL(/#\/revisiones-vitrina$/);
      await esperarCarga(page);
      const tarjeta = page
        .getByRole('listitem')
        .filter({ has: page.getByRole('heading', { name: FICHA.nombre }) });
      await tarjeta.getByRole('button', { name: /^Aprobar/ }).click();
      await page
        .getByRole('dialog', { name: 'Aprobar y publicar la ficha' })
        .getByRole('button', { name: 'Aprobar y publicar' })
        .click();
      await expect(page.getByText('Ficha aprobada: ya es pública.')).toBeVisible();
      // Se audita después de la animación de entrada del aviso (contraste final).
      await page
        .locator('#toast-container')
        .evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)));
      await auditarAccesibilidad();
    });

    test('el equipo ve el aviso y abre la ficha pública (queda leído)', async ({
      page,
      iniciarSesion,
      auditarAccesibilidad,
    }) => {
      await iniciarSesion('companeroAvisos');
      await page.goto('/#/perfil');
      await esperarCarga(page);
      const panel = await abrirCampana(page, movil);
      const aviso = panel.getByRole('link', { name: new RegExp(`^${TITULO_PUBLICADA}`) }).first();
      await expect(aviso).toBeVisible();
      await expect(aviso).toHaveAttribute('href', `/vitrina/proyectos/${FICHA.slug}`);
      await auditarAccesibilidad();

      const marca = page.waitForResponse(
        (r) => /\/notificaciones\/\d+\/leida$/.test(r.url()) && r.request().method() === 'PATCH',
      );
      await aviso.click();
      expect((await marca).status()).toBe(204);
      await expect(page).toHaveURL(new RegExp(`/vitrina/proyectos/${FICHA.slug}$`));
      await expect(page.getByRole('heading', { level: 1, name: FICHA.nombre })).toBeVisible();
      await auditarAccesibilidad();

      // El aviso más reciente de "publicada" quedó leído en el servidor.
      const { body } = await api('companeroAvisos', 'GET', '/notificaciones');
      const avisos = (body as { avisos: { tipo: string; leida: boolean }[] }).avisos;
      expect(avisos.find((a) => a.tipo === 'ficha_publicada')?.leida).toBe(true);
    });
  });
}

test('Ctrl+clic en un aviso abre otra pestaña y no navega la actual', async ({
  page,
  context,
  iniciarSesion,
}) => {
  await iniciarSesion('alumnaAvisos');
  await page.goto('/#/perfil');
  await esperarCarga(page);
  const panel = await abrirCampana(page, false);
  const aviso = panel.getByRole('link', { name: new RegExp(`^${TITULO_PUBLICADA}`) }).first();
  const nueva = context.waitForEvent('page');
  await aviso.click({ modifiers: ['Control'] });
  const pestana = await nueva;
  await pestana.waitForLoadState();
  expect(new URL(pestana.url()).pathname).toBe(`/vitrina/proyectos/${FICHA.slug}`);
  await pestana.close();
  // La pestaña actual sigue en Mi perfil, con el panel abierto.
  await expect(page).toHaveURL(/#\/perfil$/);
  await expect(panel).toBeVisible();
});

test('un aviso viejo de una ficha que ya no es pública lleva a "Proyecto no encontrado"', async ({
  page,
  iniciarSesion,
  auditarAccesibilidad,
}) => {
  const f = await estadoFicha();
  expect(f?.estado).toBe('publicada');
  expect(
    (await api('admin', 'PATCH', `/admin/fichas/${f!.id}`, { accion: 'retirar' })).status,
  ).toBe(200);

  await iniciarSesion('companeroAvisos');
  await page.goto('/#/perfil');
  await esperarCarga(page);
  const panel = await abrirCampana(page, false);
  // El aviso de la coordinación (#12) es el más nuevo; el #9 sigue en la lista.
  await expect(
    panel.getByRole('link', { name: /^La coordinación retiró tu ficha de la vitrina/ }).first(),
  ).toBeVisible();
  await panel
    .getByRole('link', { name: new RegExp(`^${TITULO_PUBLICADA}`) })
    .first()
    .click();
  await expect(page).toHaveURL(new RegExp(`/vitrina/proyectos/${FICHA.slug}$`));
  await expect(
    page.getByRole('heading', { level: 1, name: 'Proyecto no encontrado' }),
  ).toBeVisible();
  await expect(page.getByText('No pudimos cargar el proyecto')).toHaveCount(0);
  await auditarAccesibilidad();
});

function escaparRegex(texto: string): string {
  return texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
