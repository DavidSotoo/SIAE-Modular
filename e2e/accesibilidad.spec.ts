// Auditoria automatica con axe de cada vista, en tema claro y oscuro. Protege
// lo logrado en la Fase 2 (0 violaciones en todas las vistas).
import { EVENTOS_E2E, VITRINA_E2E, type ClaveUsuario } from './entorno.js';
import { test, expect, esperarCarga } from './fixtures.js';

const VISTAS: { nombre: string; ruta: string; usuario: ClaveUsuario }[] = [
  { nombre: 'Perfil (alumno)', ruta: '/#/perfil', usuario: 'alumnaConProyecto' },
  { nombre: 'Buscar equipo', ruta: '/#/equipo', usuario: 'alumnoSinProyecto' },
  { nombre: 'Mi proyecto', ruta: '/#/proyecto', usuario: 'alumnaConProyecto' },
  { nombre: 'Buscar asesor', ruta: '/#/asesores', usuario: 'alumnaConProyecto' },
  { nombre: 'Panel de asesor', ruta: '/#/mentor', usuario: 'mentor' },
  { nombre: 'Panel admin', ruta: '/#/admin', usuario: 'admin' },
  { nombre: 'Completar perfil', ruta: '/#/completar-perfil', usuario: 'onboardingAuditoria' },
  { nombre: 'Eventos (coordinación)', ruta: '/#/admin/eventos', usuario: 'admin' },
  { nombre: 'Moderación de fotos', ruta: '/#/admin/moderacion', usuario: 'admin' },
  { nombre: 'Mi vitrina (alumno)', ruta: '/#/mi-vitrina', usuario: 'alumnaVitrina' },
  { nombre: 'Revisiones de vitrina (mentor)', ruta: '/#/revisiones-vitrina', usuario: 'mentor' },
  { nombre: 'Fichas de la vitrina (coordinación)', ruta: '/#/admin/fichas', usuario: 'admin' },
];

// Paginas publicas: se auditan sin sesion, como las ve un visitante.
const VISTAS_PUBLICAS: { nombre: string; ruta: string }[] = [
  { nombre: 'Eventos (público)', ruta: '/eventos' },
  { nombre: 'Detalle de evento (público)', ruta: `/eventos/${EVENTOS_E2E.pasado.slug}` },
  { nombre: 'Vitrina de proyectos (público)', ruta: '/vitrina' },
  {
    nombre: 'Ficha de proyecto (público)',
    ruta: `/vitrina/proyectos/${VITRINA_E2E.historico.slug}`,
  },
];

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
      // Sin la fuente de iconos, axe lee la ligadura ("close") como texto
      // visible: asi fallaba solo en el CI, donde la fuente no siempre carga a
      // tiempo. Se bloquea aqui para cubrir ese caso de forma determinista.
      await page.route(/fonts\.gstatic\.com/, (route) => route.abort());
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
