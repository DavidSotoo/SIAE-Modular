import { renderSidebar, renderTopbar, applyStoredTheme, type Rol } from './components/Sidebar.js';
import { PerfilPage } from './pages/PerfilPage.js';
import { BuscarEquipoPage } from './pages/BuscarEquipoPage.js';
import { MiProyectoPage } from './pages/MiProyectoPage.js';
import { BuscarAsesorPage } from './pages/BuscarAsesorPage.js';
import { LoginPage } from './pages/LoginPage.js';
import { CompleteProfilePage } from './pages/CompleteProfilePage.js';
import { MentorDashboardPage } from './pages/MentorDashboardPage.js';
import { AdminDashboardPage } from './pages/AdminDashboardPage.js';
import { AdminEventosPage } from './pages/AdminEventosPage.js';
import { AdminModeracionPage } from './pages/AdminModeracionPage.js';
import { EventosPublicPage } from './pages/EventosPublicPage.js';
import { EventoDetallePage } from './pages/EventoDetallePage.js';
import { renderPublicHeader } from './components/PublicHeader.js';
import { renderErrorState } from './pages/ErrorStatePage.js';
import { instalarRespaldoDeImagenes } from './utils/respaldoImagenes.js';

// Apply theme ASAP to avoid flash of wrong theme
applyStoredTheme();
instalarRespaldoDeImagenes();

function getStoredUser(): { rol?: Rol; codigo_cucei?: string | null } | null {
  const raw = localStorage.getItem('siae_user');
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

// Página de inicio de cada rol (a donde se redirige tras login o ruta prohibida)
function defaultPathForRole(rol?: Rol): string {
  if (rol === 'admin') return '#/admin';
  if (rol === 'mentor') return '#/mentor';
  return '#/perfil';
}

// Rutas exclusivas de cada rol. /perfil es común a todos (vista básica para mentor/admin).
const ROLE_ONLY_PATHS: Record<string, Rol> = {
  '/equipo': 'alumno',
  '/asesores': 'alumno',
  '/proyecto': 'alumno',
  '/mentor': 'mentor',
  '/admin': 'admin',
  '/admin/eventos': 'admin',
  '/admin/moderacion': 'admin',
};

// ─── Paginas publicas ────────────────────────────────────────────────────
// /eventos y /eventos/:slug usan rutas SIN hash para que se puedan indexar y
// compartir. Se ven sin sesion y sin menu lateral. Vercel ya reescribe toda
// ruta a index.html (frontend/vercel.json), asi que el hash de las paginas
// internas sigue funcionando igual.
const RUTA_PUBLICA = /^\/eventos(?:\/([a-z0-9-]+))?\/?$/;

function rutaPublica(): { slug: string | null } | null {
  const m = window.location.pathname.match(RUTA_PUBLICA);
  return m ? { slug: m[1] ?? null } : null;
}

function renderRutaPublica(ruta: { slug: string | null }): void {
  const sidebarContainer = document.getElementById('sidebar-container')!;
  const topbarContainer = document.getElementById('topbar-container')!;
  const mainContent = document.getElementById('main-content')!;
  document.getElementById('app')!.classList.add('app-layout--publico');
  sidebarContainer.classList.add('hidden');
  sidebarContainer.innerHTML = '';
  topbarContainer.classList.remove('hidden');
  renderPublicHeader(topbarContainer, Boolean(localStorage.getItem('siae_token')));
  mainContent.innerHTML = '';
  if (ruta.slug) void new EventoDetallePage(mainContent, ruta.slug).render();
  else new EventosPublicPage(mainContent).render();
}

function handleRoute() {
  // Las paginas publicas no dependen del hash (un #ancla no las re-renderiza).
  if (rutaPublica()) return;

  const token = localStorage.getItem('siae_token');
  const storedUser = getStoredUser();
  const defaultPath = defaultPathForRole(storedUser?.rol);
  const hash = window.location.hash || defaultPath;
  const path = hash.slice(1);

  if (!token && path !== '/login') {
    window.location.hash = '#/login';
    return;
  }

  if (token && path === '/login') {
    window.location.hash = defaultPath;
    return;
  }

  // Un alumno que aun no completa su codigo CUCEI (primer login con Google)
  // no puede navegar a ningun lado mas hasta terminar ese paso.
  const needsOnboarding = storedUser?.rol === 'alumno' && storedUser?.codigo_cucei == null;
  if (token && needsOnboarding && path !== '/completar-perfil') {
    window.location.hash = '#/completar-perfil';
    return;
  }

  const requiredRol = ROLE_ONLY_PATHS[path];
  if (requiredRol && storedUser?.rol !== requiredRol) {
    window.location.hash = defaultPath;
    return;
  }

  const sidebarContainer = document.getElementById('sidebar-container')!;
  const topbarContainer = document.getElementById('topbar-container')!;
  const mainContent = document.getElementById('main-content')!;

  if (path === '/login') {
    sidebarContainer.classList.add('hidden');
    sidebarContainer.innerHTML = '';
    topbarContainer.classList.add('hidden');
    topbarContainer.innerHTML = '';
    mainContent.innerHTML = '';
    const page = new LoginPage(mainContent);
    page.render();
    return;
  }

  if (path === '/completar-perfil') {
    sidebarContainer.classList.add('hidden');
    sidebarContainer.innerHTML = '';
    topbarContainer.classList.add('hidden');
    topbarContainer.innerHTML = '';
    mainContent.innerHTML = '';
    const page = new CompleteProfilePage(mainContent);
    page.render();
    return;
  }

  // Ojo: nada de `style.display` aqui. Un estilo en linea gana sobre la
  // hoja de estilos y rompia la media query que convierte el menu en
  // cajon lateral, dejandolo fijo encima del contenido en movil.
  sidebarContainer.classList.remove('hidden');
  topbarContainer.classList.remove('hidden');
  renderTopbar(topbarContainer);
  renderSidebar(sidebarContainer, path, storedUser?.rol);

  // Clear main content
  mainContent.innerHTML = '';

  // Route
  if (path === '/perfil') {
    const page = new PerfilPage(mainContent);
    page.render();
  } else if (path === '/equipo') {
    const page = new BuscarEquipoPage(mainContent);
    page.render();
  } else if (path === '/proyecto') {
    const page = new MiProyectoPage(mainContent);
    page.render();
  } else if (path === '/asesores') {
    const page = new BuscarAsesorPage(mainContent);
    page.render();
  } else if (path === '/mentor') {
    const page = new MentorDashboardPage(mainContent);
    page.render();
  } else if (path === '/admin') {
    const page = new AdminDashboardPage(mainContent);
    page.render();
  } else if (path === '/admin/eventos') {
    new AdminEventosPage(mainContent).render();
  } else if (path === '/admin/moderacion') {
    new AdminModeracionPage(mainContent).render();
  } else {
    renderErrorState(mainContent, 'not-found');
  }
}

// Escuchar cambios en el hash
window.addEventListener('hashchange', handleRoute);

// Ruta inicial
const publica = rutaPublica();
if (publica) renderRutaPublica(publica);
else handleRoute();
