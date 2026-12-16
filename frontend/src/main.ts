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
import { VitrinaPage } from './pages/VitrinaPage.js';
import { FichaPublicaPage } from './pages/FichaPublicaPage.js';
import { MiVitrinaPage } from './pages/MiVitrinaPage.js';
import { RevisionesVitrinaPage } from './pages/RevisionesVitrinaPage.js';
import { AdminFichasPage } from './pages/AdminFichasPage.js';
import { fijarTitulo, renderPublicHeader } from './components/PublicHeader.js';
import { renderErrorState } from './pages/ErrorStatePage.js';
import { instalarRespaldoDeImagenes } from './utils/respaldoImagenes.js';
import { vigilarFuenteDeIconos } from './components/Icono.js';
import { inicioDeRol, rolRequerido, tituloDeRuta } from './rutas.js';
import { pedirInicioDeSesion, tokenVencido } from './services/sesion.js';
import { cancelarPeticionesDeRuta } from './services/api.js';

// Apply theme ASAP to avoid flash of wrong theme
applyStoredTheme();
instalarRespaldoDeImagenes();
vigilarFuenteDeIconos();

function getStoredUser(): { rol?: Rol; codigo_cucei?: string | null } | null {
  const raw = localStorage.getItem('siae_user');
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

// ─── Paginas publicas ────────────────────────────────────────────────────
// /vitrina, /vitrina/proyectos/:slug, /eventos y /eventos/:slug usan rutas SIN
// hash para que se puedan indexar y compartir. Se ven sin sesion y sin menu
// lateral. Vercel ya reescribe toda ruta a index.html (frontend/vercel.json),
// asi que el hash de las paginas internas sigue funcionando igual.
const RUTA_EVENTOS = /^\/eventos(?:\/([a-z0-9-]+))?\/?$/;
const RUTA_VITRINA = /^\/vitrina(?:\/proyectos\/([a-z0-9-]+))?\/?$/;

interface RutaPublica {
  seccion: 'eventos' | 'vitrina';
  slug: string | null;
}

function rutaPublica(): RutaPublica | null {
  const ruta = window.location.pathname;
  const ev = ruta.match(RUTA_EVENTOS);
  if (ev) return { seccion: 'eventos', slug: ev[1] ?? null };
  const vi = ruta.match(RUTA_VITRINA);
  if (vi) return { seccion: 'vitrina', slug: vi[1] ?? null };
  return null;
}

function renderRutaPublica(ruta: RutaPublica): void {
  const sidebarContainer = document.getElementById('sidebar-container')!;
  const topbarContainer = document.getElementById('topbar-container')!;
  const mainContent = document.getElementById('main-content')!;
  document.getElementById('app')!.classList.add('app-layout--publico');
  sidebarContainer.classList.add('hidden');
  sidebarContainer.innerHTML = '';
  topbarContainer.classList.remove('hidden');
  topbarContainer.removeAttribute('role'); // el encabezado público trae su propio <header>
  renderPublicHeader(topbarContainer, Boolean(localStorage.getItem('siae_token')), ruta.seccion);
  cancelarPeticionesDeRuta();
  mainContent.innerHTML = '';
  if (ruta.seccion === 'vitrina') {
    if (ruta.slug) void new FichaPublicaPage(mainContent, ruta.slug).render();
    else new VitrinaPage(mainContent).render();
  } else if (ruta.slug) void new EventoDetallePage(mainContent, ruta.slug).render();
  else new EventosPublicPage(mainContent).render();
}

// El buscador de la vitrina guarda sus filtros en la URL con pushState: al
// ir atras o adelante se vuelve a pintar con los filtros de esa entrada.
window.addEventListener('popstate', () => {
  const ruta = rutaPublica();
  if (ruta) renderRutaPublica(ruta);
});

/**
 * Cada ruta se pinta en un contenedor nuevo y el de la ruta anterior se quita
 * del DOM. Si a una pagina anterior le llega tarde una respuesta, escribe en un
 * nodo que ya no esta en pantalla y no tapa la vista actual (antes, el error
 * "Tu sesion expiro" de un panel se pintaba encima del login).
 */
function nuevaVista(mainContent: HTMLElement): HTMLElement {
  cancelarPeticionesDeRuta();
  const vista = document.createElement('div');
  vista.className = 'vista';
  mainContent.replaceChildren(vista);
  return vista;
}

// Tras navegar, el foco va al titulo de la vista (si lo pinta al instante) o
// al contenido principal, para que el teclado y el lector de pantalla no se
// queden en el enlace del menu que ya no existe. En la carga inicial no: ahi
// lo primero que debe encontrar el teclado es "Saltar al contenido".
let primeraRuta = true;
function enfocarVista(vista: HTMLElement, mainContent: HTMLElement): void {
  if (primeraRuta) {
    primeraRuta = false;
    return;
  }
  const titulo = vista.querySelector<HTMLElement>('h1');
  if (titulo) {
    if (!titulo.hasAttribute('tabindex')) titulo.setAttribute('tabindex', '-1');
    titulo.focus();
  } else {
    mainContent.focus();
  }
}

function handleRoute() {
  // Las paginas publicas no dependen del hash (un #ancla no las re-renderiza).
  if (rutaPublica()) return;

  let token = localStorage.getItem('siae_token');
  const storedUser = getStoredUser();
  const defaultPath = inicioDeRol(storedUser?.rol);
  const hash = window.location.hash || defaultPath;
  const path = hash.slice(1);

  // Solo se recuerda una ruta que se pidio de verdad (no la de inicio por
  // defecto: a un admin que abre "/" no hay que mandarlo a /perfil).
  const hashPedido = window.location.hash.startsWith('#/') && path !== '/login' ? hash : null;

  if (token && tokenVencido(token)) {
    pedirInicioDeSesion('expirada', hashPedido);
    // Ya en #/login el hash no cambia y no hay otro hashchange: se pinta aqui.
    if (path !== '/login') return;
    token = null;
  }

  if (!token && path !== '/login') {
    pedirInicioDeSesion('requerida', hashPedido);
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

  const requiredRol = rolRequerido(path);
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
    topbarContainer.removeAttribute('role');
    const vista = nuevaVista(mainContent);
    fijarTitulo(tituloDeRuta('/login'));
    new LoginPage(vista).render();
    enfocarVista(vista, mainContent);
    return;
  }

  if (path === '/completar-perfil') {
    sidebarContainer.classList.add('hidden');
    sidebarContainer.innerHTML = '';
    topbarContainer.classList.add('hidden');
    topbarContainer.innerHTML = '';
    topbarContainer.removeAttribute('role');
    const vista = nuevaVista(mainContent);
    fijarTitulo(tituloDeRuta('/completar-perfil'));
    new CompleteProfilePage(vista).render();
    enfocarVista(vista, mainContent);
    return;
  }

  // Ojo: nada de `style.display` aqui. Un estilo en linea gana sobre la
  // hoja de estilos y rompia la media query que convierte el menu en
  // cajon lateral, dejandolo fijo encima del contenido en movil.
  sidebarContainer.classList.remove('hidden');
  topbarContainer.classList.remove('hidden');
  renderTopbar(topbarContainer);
  renderSidebar(sidebarContainer, path, storedUser?.rol);

  const vista = nuevaVista(mainContent);
  renderVista(path, vista);
  enfocarVista(vista, mainContent);
}

function renderVista(path: string, vista: HTMLElement): void {
  // Toda vista interna lleva "<Vista> · SIAE CUCEI" (tabla en rutas.ts).
  fijarTitulo(tituloDeRuta(path));
  if (path === '/perfil') new PerfilPage(vista).render();
  else if (path === '/equipo') new BuscarEquipoPage(vista).render();
  else if (path === '/proyecto') new MiProyectoPage(vista).render();
  else if (path === '/asesores') new BuscarAsesorPage(vista).render();
  else if (path === '/mentor') new MentorDashboardPage(vista).render();
  else if (path === '/admin') new AdminDashboardPage(vista).render();
  else if (path === '/admin/eventos') new AdminEventosPage(vista).render();
  else if (path === '/admin/moderacion') new AdminModeracionPage(vista).render();
  else if (path === '/admin/fichas') new AdminFichasPage(vista).render();
  else if (path === '/mi-vitrina') new MiVitrinaPage(vista).render();
  else if (path === '/revisiones-vitrina') new RevisionesVitrinaPage(vista).render();
  else renderErrorState(vista, 'not-found');
}

// "Saltar al contenido" apunta a #main-content, pero el router usa el hash:
// seguir el enlace cambiaria la ruta a "main-content" (no encontrada). Se
// intercepta y solo mueve el foco.
document.querySelector<HTMLAnchorElement>('.skip-link')?.addEventListener('click', (e) => {
  e.preventDefault();
  document.getElementById('main-content')?.focus();
});

// Escuchar cambios en el hash
window.addEventListener('hashchange', handleRoute);

// Ruta inicial
const publica = rutaPublica();
if (publica) renderRutaPublica(publica);
else handleRoute();
