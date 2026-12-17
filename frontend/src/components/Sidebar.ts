// Sidebar component — renderiza el menu lateral y el toggle de tema.
// Acepta la ruta activa para marcarla y el rol para filtrar los links.
import { cerrarSesion } from '../services/sesion.js';
import { montarCampana } from './Campana.js';

export interface SidebarLink {
  href: string;
  icon: string;
  label: string;
}
export type Rol = 'alumno' | 'mentor' | 'admin';

const ALUMNO_LINKS: SidebarLink[] = [
  { href: '#/perfil', icon: 'person', label: 'Mi Perfil' },
  { href: '#/equipo', icon: 'group_search', label: 'Buscar Equipo' },
  { href: '#/asesores', icon: 'school', label: 'Buscar Asesor' },
  { href: '#/proyecto', icon: 'folder_managed', label: 'Mi Proyecto' },
  { href: '#/mi-vitrina', icon: 'storefront', label: 'Mi vitrina' },
];

const MENTOR_LINKS: SidebarLink[] = [
  { href: '#/mentor', icon: 'supervisor_account', label: 'Panel de Asesor' },
  { href: '#/revisiones-vitrina', icon: 'fact_check', label: 'Revisiones de vitrina' },
  { href: '#/perfil', icon: 'person', label: 'Mi Perfil' },
];

const ADMIN_LINKS: SidebarLink[] = [
  { href: '#/admin', icon: 'admin_panel_settings', label: 'Panel Admin' },
  { href: '#/admin/eventos', icon: 'event', label: 'Eventos' },
  { href: '#/admin/moderacion', icon: 'photo_library', label: 'Moderación de fotos' },
  { href: '#/admin/fichas', icon: 'storefront', label: 'Fichas de la vitrina' },
  { href: '#/perfil', icon: 'person', label: 'Mi Perfil' },
];

// Sitio publico (rutas sin hash): visible para todos los roles.
const LINKS_PUBLICOS: SidebarLink[] = [
  { href: '/vitrina', icon: 'travel_explore', label: 'Vitrina de proyectos' },
  { href: '/eventos', icon: 'public', label: 'Eventos públicos' },
];

function linksForRol(rol?: Rol): SidebarLink[] {
  if (rol === 'admin') return [...ADMIN_LINKS, ...LINKS_PUBLICOS];
  if (rol === 'mentor') return [...MENTOR_LINKS, ...LINKS_PUBLICOS];
  return [...ALUMNO_LINKS, ...LINKS_PUBLICOS];
}

// ─── Theme management ──────────────────────────────────────────────────────

const STORAGE_KEY = 'siae_theme';

export function applyStoredTheme(): void {
  const stored = localStorage.getItem(STORAGE_KEY);
  // If no preference stored, respect OS preference
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  const isDark = stored ? stored === 'dark' : prefersDark;
  document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
}

function toggleTheme(): void {
  const current = document.documentElement.getAttribute('data-theme');
  const next = current === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem(STORAGE_KEY, next);
  // Update every toggle button in case there are multiple sidebars
  document
    .querySelectorAll('.theme-toggle')
    .forEach((btn) => updateToggleBtn(btn as HTMLButtonElement));
}

function updateToggleBtn(btn: HTMLButtonElement): void {
  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
  const icon = btn.querySelector('.material-symbols-outlined')!;
  const label = btn.querySelector('.theme-toggle__label')!;
  // El boton dice lo que hace al pulsarlo (la accion), no el tema actual. El
  // texto visible es su nombre accesible (WCAG 2.5.3): el icono es decorativo.
  icon.textContent = isDark ? 'light_mode' : 'dark_mode';
  label.textContent = isDark ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro';
}

// ─── Navegacion movil ──────────────────────────────────────────────────────
// En pantallas estrechas el menu es un cajon lateral. Se abre con el boton
// de la barra superior y se cierra al navegar, al tocar fuera o con Escape.

const ID_BACKDROP = 'sidebar-backdrop';

function cerrarCajon(): void {
  document.querySelector('.sidebar')?.classList.remove('is-open');
  document.getElementById(ID_BACKDROP)?.classList.add('hidden');
  document.getElementById('btn-menu')?.setAttribute('aria-expanded', 'false');
}

function abrirCajon(): void {
  document.querySelector('.sidebar')?.classList.add('is-open');
  document.getElementById(ID_BACKDROP)?.classList.remove('hidden');
  const btn = document.getElementById('btn-menu');
  btn?.setAttribute('aria-expanded', 'true');
  // El foco pasa al menu para que no se quede detras del cajon.
  (document.querySelector('.sidebar__nav a') as HTMLElement | null)?.focus();
}

function montarBackdrop(): HTMLElement {
  let el = document.getElementById(ID_BACKDROP);
  if (!el) {
    el = document.createElement('div');
    el.id = ID_BACKDROP;
    el.className = 'sidebar-backdrop hidden';
    el.addEventListener('click', cerrarCajon);
    document.body.appendChild(el);
  }
  return el;
}

/** Barra superior con el boton de menu. Solo se ve en movil (lo decide el CSS). */
export function renderTopbar(container: HTMLElement): void {
  container.className = 'topbar';
  // Landmark para la barra móvil (si no, su título queda fuera de toda región).
  // Solo aquí: en las páginas públicas el mismo contenedor lleva otro <header>.
  container.setAttribute('role', 'banner');
  container.innerHTML =
    '<button class="btn btn--icon" id="btn-menu" aria-expanded="false" aria-controls="sidebar-container">' +
    '<span class="material-symbols-outlined" aria-hidden="true">menu</span><span class="sr-only">Abrir menú</span></button>' +
    '<span class="topbar__title">SIAE</span>';

  montarBackdrop();
  container.querySelector('#btn-menu')!.addEventListener('click', abrirCajon);
}

// ─── Render ────────────────────────────────────────────────────────────────

export function renderSidebar(container: HTMLElement, activePath: string, rol?: Rol): void {
  // Cada ruta nueva empieza con el cajon cerrado, fondo incluido (p. ej. al
  // abrir un aviso de la campana desde el cajon en movil).
  cerrarCajon();
  container.className = 'sidebar';
  // El contenedor es el landmark de navegacion: asi el logo y el pie (tema,
  // cerrar sesion) quedan dentro de una region, en vez de sueltos fuera de
  // todo landmark (axe: regla "region"). El menu interno deja de ser <nav>
  // para no anidar dos landmarks de navegacion.
  container.setAttribute('role', 'navigation');
  container.setAttribute('aria-label', 'Menú lateral');
  container.innerHTML =
    '<div class="sidebar__cabecera">' +
    '<div class="sidebar__brand"><p class="sidebar__logo">SIAE</p><p>CUCEI · Informática</p></div>' +
    '<div id="campana-avisos"></div>' +
    '</div>' +
    '<div class="sidebar__nav">' +
    linksForRol(rol)
      .map(
        (l) =>
          '<a href="' +
          l.href +
          '" class="' +
          ('#' + activePath === l.href ? 'active' : '') +
          '">' +
          '<span class="material-symbols-outlined" aria-hidden="true">' +
          l.icon +
          '</span>' +
          '<span>' +
          l.label +
          '</span></a>',
      )
      .join('') +
    '</div>' +
    '<div class="sidebar__footer">' +
    // Theme toggle pill
    '<button type="button" class="theme-toggle" id="btn-theme">' +
    '<span class="material-symbols-outlined" aria-hidden="true">dark_mode</span>' +
    '<span class="theme-toggle__label">Cambiar a modo oscuro</span>' +
    '</button>' +
    // Logout
    '<a href="#" id="btn-logout">' +
    '<span class="material-symbols-outlined" aria-hidden="true">logout</span><span>Cerrar sesión</span>' +
    '</a></div>';

  // Campana de avisos (se actualiza en cada ruta, que vuelve a pintar el menú).
  montarCampana(container.querySelector<HTMLElement>('#campana-avisos')!);

  // Init toggle state
  const btnTheme = container.querySelector('#btn-theme') as HTMLButtonElement;
  updateToggleBtn(btnTheme);
  btnTheme.addEventListener('click', () => toggleTheme());

  // Logout
  const btnLogout = container.querySelector('#btn-logout');
  if (btnLogout) {
    btnLogout.addEventListener('click', (e) => {
      e.preventDefault();
      cerrarSesion();
    });
  }

  // Al elegir una seccion el cajon estorba, asi que se cierra solo.
  container.querySelectorAll('.sidebar__nav a').forEach((a) => {
    a.addEventListener('click', cerrarCajon);
  });
}

// Escape cierra el cajon. Se registra una sola vez, no en cada render.
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') cerrarCajon();
});
