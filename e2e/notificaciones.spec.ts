// Notificaciones (Fases 1 y 2): campana de la barra lateral, "Correos que
// recibo" en Mi Perfil (11 interruptores en dos grupos) y capturas de las
// plantillas de correo. Con axe, en tema
// claro y oscuro, en escritorio y a 390 px.
import { mkdirSync } from 'node:fs';
import pg from 'pg';
import { E2E } from './entorno.js';
import { test, expect, esperarCarga, sesionDe } from './fixtures.js';
import type { Page } from '@playwright/test';
import { armarCorreo, urlAbsoluta } from '../backend/src/email/plantillas.js';
import type { TipoNotificacion } from '../backend/src/config/notificaciones.js';

const PREFIJO_LLAVE = 'E2E-aviso-';

async function conDb<T>(fn: (db: pg.Client) => Promise<T>): Promise<T> {
  const db = new pg.Client({ connectionString: E2E.databaseUrl });
  await db.connect();
  try {
    return await fn(db);
  } finally {
    await db.end();
  }
}

let secuencia = 0;

/** Siembra un aviso (solo filas E2E de usuarios E2E: llave con prefijo). */
async function sembrarAviso(
  idUsuario: number,
  titulo: string,
  opciones: { leida?: boolean; enlace?: string; haceMinutos?: number } = {},
): Promise<void> {
  secuencia += 1;
  await conDb((db) =>
    db.query(
      `INSERT INTO notificaciones (id_usuario, tipo, titulo, cuerpo, enlace, llave, leida_en, creada_en)
       VALUES ($1, 'protocolo_correccion', $2, 'E2E cuerpo', $3, $4,
               CASE WHEN $5 THEN now() ELSE NULL END, now() - make_interval(mins => $6))`,
      [
        idUsuario,
        titulo,
        opciones.enlace ?? '#/proyecto',
        `${PREFIJO_LLAVE}${Date.now()}-${secuencia}`,
        opciones.leida ?? false,
        opciones.haceMinutos ?? 5,
      ],
    ),
  );
}

/**
 * Borra los avisos y preferencias de un usuario E2E (prefijo 98): los
 * sembrados aquí y los que generaron otras pruebas (p. ej. la asesoría).
 */
async function borrarAvisos(idUsuario: number): Promise<void> {
  await conDb(async (db) => {
    await db.query(
      `DELETE FROM notificaciones
       WHERE id_usuario = $1 AND id_usuario IN (SELECT id FROM users WHERE codigo_cucei LIKE '98%')`,
      [idUsuario],
    );
    await db.query(`DELETE FROM preferencias_notificacion WHERE id_usuario = $1`, [idUsuario]);
  });
}

/** En móvil la campana vive en el cajón lateral: hay que abrirlo antes. */
async function botonCampana(page: Page, movil: boolean) {
  if (movil) await page.locator('#btn-menu').click();
  return page.locator('.campana__boton');
}

for (const movil of [false, true]) {
  test.describe(movil ? 'a 390 px' : 'escritorio', () => {
    if (movil) test.use({ viewport: { width: 390, height: 844 } });

    test.describe('campana de avisos', () => {
      const alumna = () => sesionDe('alumnaConProyecto').user.id;

      test.beforeEach(async () => {
        await borrarAvisos(alumna());
        await sembrarAviso(alumna(), 'E2E Tu protocolo necesita <b>correcciones</b>', {
          haceMinutos: 3,
        });
        await sembrarAviso(alumna(), 'E2E Tu solicitud de asesoría fue aceptada', {
          haceMinutos: 120,
        });
        await sembrarAviso(alumna(), 'E2E Nueva respuesta', { haceMinutos: 60 * 26 });
        await sembrarAviso(alumna(), 'E2E Aviso ya leído', {
          leida: true,
          haceMinutos: 60 * 24 * 3,
        });
      });

      test.afterAll(async () => {
        await borrarAvisos(alumna());
      });

      for (const tema of ['light', 'dark'] as const) {
        test(`contador, lista y axe (tema ${tema === 'light' ? 'claro' : 'oscuro'})`, async ({
          page,
          iniciarSesion,
          auditarAccesibilidad,
        }) => {
          await iniciarSesion('alumnaConProyecto', { tema });
          await page.goto('/#/proyecto');
          await esperarCarga(page);
          const boton = await botonCampana(page, movil);
          await expect(boton).toHaveAttribute('aria-label', 'Avisos, 3 sin leer');
          await expect(boton).toHaveAttribute('aria-expanded', 'false');

          await boton.click();
          await expect(boton).toHaveAttribute('aria-expanded', 'true');
          const panel = page.getByRole('region', { name: 'Avisos' });
          await expect(panel).toBeVisible();
          const avisos = panel.getByRole('link');
          await expect(avisos).toHaveCount(4);
          // El título se muestra como texto (escapado), no como HTML.
          await expect(avisos.first()).toContainText(
            'E2E Tu protocolo necesita <b>correcciones</b>',
          );
          await expect(avisos.first()).toContainText('hace 3 minutos');
          await expect(avisos.nth(1)).toContainText('hace 2 horas');
          await expect(avisos.nth(2)).toContainText('ayer');
          await expect(avisos.first()).toContainText('No leído');
          await expect(avisos.nth(3)).not.toContainText('No leído');
          await expect(
            panel.getByRole('button', { name: 'Marcar todos como leídos' }),
          ).toBeVisible();
          await auditarAccesibilidad();
          if (tema === 'light') {
            await page.screenshot({
              path: `test-results/capturas/campana-${movil ? '390' : 'escritorio'}.png`,
            });
          }
        });
      }

      test('abrir un aviso lo marca como leído y lleva a su enlace', async ({
        page,
        iniciarSesion,
      }) => {
        await iniciarSesion('alumnaConProyecto');
        await page.goto('/#/perfil');
        await esperarCarga(page);
        const boton = await botonCampana(page, movil);
        await boton.click();
        await page
          .getByRole('region', { name: 'Avisos' })
          .getByRole('link', { name: /asesoría fue aceptada/ })
          .click();
        await expect(page).toHaveURL(/#\/proyecto$/);
        await esperarCarga(page);
        const otraVez = await botonCampana(page, movil);
        await expect(otraVez).toHaveAttribute('aria-label', 'Avisos, 2 sin leer');
      });

      test('"Marcar todos como leídos" deja el contador en cero', async ({
        page,
        iniciarSesion,
      }) => {
        await iniciarSesion('alumnaConProyecto');
        await page.goto('/#/proyecto');
        await esperarCarga(page);
        const boton = await botonCampana(page, movil);
        await boton.click();
        await page.getByRole('button', { name: 'Marcar todos como leídos' }).click();
        await expect(boton).toHaveAttribute('aria-label', 'Avisos, 0 sin leer');
        await expect(page.locator('.campana__contador')).toBeHidden();
        await expect(page.locator('#avisos-anuncio')).toHaveText(
          'Todos los avisos quedaron como leídos.',
        );
        await expect(page.getByRole('button', { name: 'Marcar todos como leídos' })).toBeHidden();
      });

      test('con teclado: Enter abre, Tab recorre los avisos y Escape cierra y regresa el foco', async ({
        page,
        iniciarSesion,
      }) => {
        await iniciarSesion('alumnaConProyecto');
        await page.goto('/#/proyecto');
        await esperarCarga(page);
        const boton = await botonCampana(page, movil);
        await boton.focus();
        await page.keyboard.press('Enter');
        await expect(boton).toHaveAttribute('aria-expanded', 'true');
        await page.keyboard.press('Tab');
        await expect(page.getByRole('button', { name: 'Marcar todos como leídos' })).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(page.locator('a.campana__aviso').first()).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(page.locator('#panel-avisos')).toBeHidden();
        await expect(boton).toBeFocused();
        if (movil) {
          // Escape solo cerró el panel: el cajón sigue abierto.
          await expect(page.locator('.sidebar')).toHaveClass(/is-open/);
        }
      });

      test('una actualización que llega con el foco en un aviso no lo pierde', async ({
        page,
        iniciarSesion,
      }) => {
        // La consulta que dispara abrir el panel se retiene hasta que el foco
        // ya está en un aviso: al repintar, el foco debe seguir ahí (antes
        // caía al <body> y Escape cerraba el cajón en vez del panel).
        let consultas = 0;
        let soltar: () => void = () => undefined;
        const retenida = new Promise<void>((r) => (soltar = r));
        await page.route(/\/api\/notificaciones$/, async (route) => {
          consultas += 1;
          if (consultas === 2) await retenida;
          await route.fallback();
        });
        await iniciarSesion('alumnaConProyecto');
        await page.goto('/#/proyecto');
        await esperarCarga(page);
        await expect.poll(() => consultas).toBe(1);
        const boton = await botonCampana(page, movil);
        await boton.focus();
        await page.keyboard.press('Enter');
        await expect.poll(() => consultas).toBe(2);
        await page.keyboard.press('Tab');
        await page.keyboard.press('Tab');
        const primero = page.locator('a.campana__aviso').first();
        await expect(primero).toBeFocused();
        const respuesta = page.waitForResponse(/\/api\/notificaciones$/);
        soltar();
        await respuesta;
        await expect(page.locator('a.campana__aviso').first()).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(page.locator('#panel-avisos')).toBeHidden();
        await expect(boton).toBeFocused();
      });

      test('anuncia los avisos nuevos al actualizarse (al cambiar de ruta)', async ({
        page,
        iniciarSesion,
      }) => {
        await iniciarSesion('alumnaConProyecto');
        await page.goto('/#/proyecto');
        await esperarCarga(page);
        await expect(page.locator('.campana__boton')).toHaveAttribute(
          'aria-label',
          'Avisos, 3 sin leer',
        );
        await sembrarAviso(alumna(), 'E2E Aviso que llega después', { haceMinutos: 0 });
        await page.goto('/#/perfil');
        await expect(page.locator('#avisos-anuncio')).toHaveText('Tienes 1 aviso nuevo.');
        await expect(page.locator('.campana__boton')).toHaveAttribute(
          'aria-label',
          'Avisos, 4 sin leer',
        );
      });
    });

    test.describe('estados de la campana', () => {
      test('vacío', async ({ page, iniciarSesion, auditarAccesibilidad }) => {
        await borrarAvisos(sesionDe('alumnoSinProyecto').user.id);
        await iniciarSesion('alumnoSinProyecto');
        await page.goto('/#/perfil');
        await esperarCarga(page);
        const boton = await botonCampana(page, movil);
        await expect(boton).toHaveAttribute('aria-label', 'Avisos, 0 sin leer');
        await boton.click();
        await expect(page.getByText('No tienes avisos por ahora.')).toBeVisible();
        await auditarAccesibilidad();
      });

      test('error y reintento', async ({ page, iniciarSesion, auditarAccesibilidad }) => {
        let fallar = true;
        await page.route(/\/api\/notificaciones$/, (route) =>
          fallar ? route.fulfill({ status: 500, body: '{"error":"x"}' }) : route.fallback(),
        );
        await iniciarSesion('mentor', { tema: 'dark' });
        await page.goto('/#/mentor');
        await esperarCarga(page);
        const boton = await botonCampana(page, movil);
        await boton.click();
        const panel = page.getByRole('region', { name: 'Avisos' });
        await expect(panel.getByText('No se pudieron cargar los avisos.')).toBeVisible();
        await auditarAccesibilidad();
        fallar = false;
        await panel.getByRole('button', { name: 'Reintentar' }).click();
        await expect(panel.getByText('No se pudieron cargar los avisos.')).toBeHidden();
      });

      test('cargando', async ({ page, iniciarSesion }) => {
        let soltar: () => void = () => undefined;
        const espera = new Promise<void>((r) => (soltar = r));
        await page.route(/\/api\/notificaciones$/, async (route) => {
          await espera;
          await route.fallback();
        });
        await iniciarSesion('admin');
        await page.goto('/#/admin');
        const boton = await botonCampana(page, movil);
        await boton.click();
        await expect(page.getByRole('region', { name: 'Avisos' }).getByRole('status')).toHaveText(
          'Cargando avisos…',
        );
        soltar();
        await expect(page.getByText('Cargando avisos…')).toBeHidden();
      });
    });

    test.describe('Correos que recibo (Mi Perfil)', () => {
      for (const [clave, ruta] of [
        ['alumnaConProyecto', '/#/perfil'],
        ['mentor', '/#/perfil'],
      ] as const) {
        test(`${clave}: 11 interruptores en dos grupos, se guardan y axe en claro y oscuro`, async ({
          page,
          iniciarSesion,
          auditarAccesibilidad,
        }) => {
          await borrarAvisos(sesionDe(clave).user.id);
          await iniciarSesion(clave);
          await page.goto(ruta);
          await esperarCarga(page);
          const seccion = page.getByRole('region', { name: 'Correos que recibo' });
          await expect(seccion).toBeVisible();
          await expect(
            seccion.getByText(
              'Si no ves nuestros correos, revisa Spam y agrega siaumodular@gmail.com a tus contactos.',
            ),
          ).toBeVisible();
          const interruptores = seccion.getByRole('switch');
          await expect(interruptores).toHaveCount(11);
          for (const i of await interruptores.all()) await expect(i).toBeChecked();
          // Dos grupos (fieldset + legend): 6 de protocolo y asesoría, 5 de vitrina.
          const protocolo = seccion.getByRole('group', { name: 'Protocolo y asesoría' });
          const vitrina = seccion.getByRole('group', { name: 'Vitrina' });
          await expect(protocolo.getByRole('switch')).toHaveCount(6);
          await expect(vitrina.getByRole('switch')).toHaveCount(5);
          for (const nombre of [
            'Aprobación pendiente',
            'Ficha por revisar',
            'Ficha publicada',
            'Cambios a la ficha',
            'Ficha retirada',
          ]) {
            await expect(vitrina.getByRole('switch', { name: nombre })).toBeVisible();
          }
          // Los avisos que son solo de la app no tienen interruptor.
          await expect(seccion.getByText(/revocad|borrador|moderar/i)).toHaveCount(0);

          const publicada = vitrina.getByRole('switch', { name: 'Ficha publicada' });
          await publicada.click();
          await expect(publicada).not.toBeChecked();
          await expect(
            page.getByText('Ya no recibirás por correo: Ficha publicada.'),
          ).toBeVisible();

          const correcciones = seccion.getByRole('switch', { name: 'Correcciones al protocolo' });
          await correcciones.focus();
          await page.keyboard.press('Space');
          await expect(correcciones).not.toBeChecked();
          await expect(
            page.getByText('Ya no recibirás por correo: Correcciones al protocolo.'),
          ).toBeVisible();
          await auditarAccesibilidad();

          await page.reload();
          await esperarCarga(page);
          const tras = page
            .getByRole('region', { name: 'Correos que recibo' })
            .getByRole('switch', { name: 'Correcciones al protocolo' });
          await expect(tras).not.toBeChecked();
          await expect(
            page
              .getByRole('region', { name: 'Correos que recibo' })
              .getByRole('switch', { name: 'Ficha publicada' }),
          ).not.toBeChecked();

          if (clave === 'alumnaConProyecto') {
            await page.getByRole('region', { name: 'Correos que recibo' }).screenshot({
              path: `test-results/capturas/correos-que-recibo-${movil ? '390' : 'escritorio'}-claro.png`,
            });
          }

          await page.locator('#btn-theme').evaluate((b) => (b as HTMLButtonElement).click());
          await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
          // Se recarga con el tema ya guardado: auditar durante la transición
          // de colores daría contrastes intermedios falsos.
          await page.reload();
          await esperarCarga(page);
          await expect(
            page.getByRole('region', { name: 'Correos que recibo' }).getByRole('switch'),
          ).toHaveCount(11);
          await auditarAccesibilidad();
          if (clave === 'alumnaConProyecto') {
            await page.getByRole('region', { name: 'Correos que recibo' }).screenshot({
              path: `test-results/capturas/correos-que-recibo-${movil ? '390' : 'escritorio'}-oscuro.png`,
            });
          }
          await borrarAvisos(sesionDe(clave).user.id);
        });
      }

      test('si no se puede guardar, el interruptor regresa y se avisa', async ({
        page,
        iniciarSesion,
      }) => {
        await iniciarSesion('admin');
        await page.route(/\/api\/notificaciones\/preferencias\/.+/, (route) =>
          route.fulfill({ status: 500, body: '{"error":"Error interno del servidor"}' }),
        );
        await page.goto('/#/perfil');
        await esperarCarga(page);
        const interruptor = page
          .getByRole('region', { name: 'Correos que recibo' })
          .getByRole('switch', { name: 'Protocolo validado' });
        await interruptor.click();
        await expect(page.getByRole('alert')).toContainText('No se guardó el cambio');
        await expect(interruptor).toBeChecked();
      });
    });
  });
}

// ─── Capturas de las plantillas de correo ──────────────────────────────────

const MUESTRAS: {
  archivo: string;
  tipo: TipoNotificacion;
  titulo: string;
  cuerpo: string;
  enlace: string;
}[] = [
  {
    archivo: '1-protocolo-enviado',
    tipo: 'protocolo_enviado',
    titulo: 'Protocolo por revisar: «Sistema de monitoreo de laboratorios»',
    cuerpo:
      'El equipo de «Sistema de monitoreo de laboratorios» envió su protocolo. Revísalo y valídalo o pide correcciones.',
    enlace: '#/mentor',
  },
  {
    archivo: '2-protocolo-correccion',
    tipo: 'protocolo_correccion',
    titulo: 'Tu protocolo necesita correcciones',
    cuerpo:
      'Tu mentor pidió correcciones al protocolo de «Sistema de monitoreo de laboratorios».\n\nComentario del mentor:\nFalta el marco teórico y las referencias en formato APA. <script>alert(1)</script>',
    enlace: '#/proyecto',
  },
  {
    archivo: '3a-protocolo-validado-equipo',
    tipo: 'protocolo_validado',
    titulo: 'Tu protocolo fue validado',
    cuerpo:
      'Tu mentor validó el protocolo de «Sistema de monitoreo de laboratorios». La coordinación registrará el proyecto y emitirá el folio.',
    enlace: '#/proyecto',
  },
  {
    archivo: '3b-protocolo-validado-coordinacion',
    tipo: 'protocolo_validado',
    titulo: 'Protocolo validado: «Sistema de monitoreo de laboratorios»',
    cuerpo:
      'El mentor validó el protocolo de «Sistema de monitoreo de laboratorios». Ya puedes registrar el proyecto y emitir su folio.',
    enlace: '#/admin',
  },
  {
    archivo: '4-proyecto-registrado',
    tipo: 'proyecto_registrado',
    titulo: 'Tu proyecto quedó registrado',
    cuerpo:
      'La coordinación registró «Sistema de monitoreo de laboratorios» y emitió su folio: A001-26B.',
    enlace: '#/proyecto',
  },
  {
    archivo: '5-asesoria-solicitada',
    tipo: 'asesoria_solicitada',
    titulo: 'Nueva solicitud de asesoría',
    cuerpo:
      'El equipo de «Sistema de monitoreo de laboratorios» te pidió que seas su asesor. Revisa la solicitud para aceptarla o rechazarla.',
    enlace: '#/mentor',
  },
  {
    archivo: '6a-asesoria-aceptada',
    tipo: 'asesoria_respondida',
    titulo: 'Tu solicitud de asesoría fue aceptada',
    cuerpo:
      'El mentor aceptó ser el asesor de «Sistema de monitoreo de laboratorios». Ya puedes preparar y enviar tu protocolo.',
    enlace: '#/proyecto',
  },
  {
    archivo: '6b-asesoria-rechazada',
    tipo: 'asesoria_respondida',
    titulo: 'Tu solicitud de asesoría fue rechazada',
    cuerpo:
      'El mentor no aceptó la solicitud de asesoría de «Sistema de monitoreo de laboratorios». Puedes pedírsela a otro asesor.',
    enlace: '#/asesores',
  },
  {
    archivo: '7-ficha-consentimiento-pendiente',
    tipo: 'ficha_consentimiento_pendiente',
    titulo: 'Tu equipo espera tu respuesta sobre su ficha',
    cuerpo:
      'La ficha «Sistema de monitoreo de laboratorios» está lista y falta tu respuesta. Revísala en Mi vitrina y, si estás de acuerdo, apruébala (aviso versión 2026-12-v3).\n\nSerá pública y mostrará los nombres completos de todos los integrantes, aunque alguien no la apruebe; basta con la mayoría del equipo. No se publica tu correo ni tu código de alumno. Si el contenido cambia, se aprueba otra vez.',
    enlace: '#/mi-vitrina',
  },
  {
    archivo: '8-ficha-en-revision',
    tipo: 'ficha_en_revision',
    titulo: 'Ficha por revisar: «Sistema de monitoreo de laboratorios»',
    cuerpo:
      'El equipo de «Sistema de monitoreo de laboratorios» envió su ficha de la vitrina a revisión. Revísala para publicarla o pedir cambios.',
    enlace: '#/revisiones-vitrina',
  },
  {
    archivo: '9-ficha-publicada',
    tipo: 'ficha_publicada',
    titulo: 'Tu ficha ya está publicada en la vitrina',
    cuerpo:
      '«Sistema de monitoreo de laboratorios» ya se ve en la vitrina pública del CUCEI, con los nombres completos de todos los integrantes del equipo.\n\nPara cambiarla o quitarla, entren a Mi vitrina y retiren aprobaciones: cuando se pierde la mayoría, deja de ser pública y vuelve a borrador.',
    enlace: '/vitrina/proyectos/sistema-de-monitoreo-de-laboratorios',
  },
  {
    archivo: '10-ficha-cambios',
    tipo: 'ficha_cambios',
    titulo: 'Tu ficha de la vitrina necesita cambios',
    cuerpo:
      'La ficha «Sistema de monitoreo de laboratorios» todavía no se aprueba. Corrígela en Mi vitrina y vuelve a enviarla.\n\nMotivo:\nAgrega capturas de la aplicación funcionando. <script>alert(1)</script>',
    enlace: '#/mi-vitrina',
  },
  {
    archivo: '12-ficha-retirada',
    tipo: 'ficha_retirada',
    titulo: 'La coordinación retiró tu ficha de la vitrina',
    cuerpo:
      'La coordinación retiró «Sistema de monitoreo de laboratorios» de la vitrina pública.\n\nMotivo:\nSe publicará después del evento.\n\nPueden editarla en Mi vitrina y enviarla otra vez a revisión.',
    enlace: '#/mi-vitrina',
  },
];

test.describe('plantillas de correo', () => {
  test.use({ vigilarCsp: false });

  for (const ancho of [600, 390]) {
    for (const m of MUESTRAS) {
      test(`${m.archivo} a ${ancho} px`, async ({ page }) => {
        mkdirSync('test-results/capturas/correos', { recursive: true });
        const { asunto, html, texto } = armarCorreo(
          { ...m, nombre: 'Ana López' },
          'https://siae.ejemplo.invalid',
        );
        expect(asunto.length).toBeGreaterThan(0);
        expect(texto).toContain('https://siae.ejemplo.invalid/');
        await page.setViewportSize({ width: ancho, height: 900 });
        await page.setContent(html);
        // Un solo botón y el enlace también escrito.
        await expect(page.locator('a[style*="padding:12px"]')).toHaveCount(1);
        await expect(
          page.getByText(urlAbsoluta('https://siae.ejemplo.invalid', m.enlace)),
        ).toBeVisible();
        // Nada se sale de 600 px (ni del ancho de un teléfono).
        const anchoTarjeta = await page
          .locator('table[style*="max-width:600px"]')
          .evaluate((t) => t.getBoundingClientRect().width);
        expect(anchoTarjeta).toBeLessThanOrEqual(Math.min(600, ancho));
        const desborda = await page.evaluate(
          () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
        );
        expect(desborda).toBe(false);
        // Accesibilidad del correo: idioma, contraste, nombres de enlaces.
        const { default: AxeBuilder } = await import('@axe-core/playwright');
        const { violations } = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(violations.map((v) => v.id)).toEqual([]);
        await page.screenshot({
          path: `test-results/capturas/correos/${m.archivo}-${ancho}.png`,
          fullPage: true,
        });
      });
    }
  }
});
