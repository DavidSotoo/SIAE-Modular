// Campana de avisos de la barra lateral.
//
// - Botón con contador (aria-label "Avisos, N sin leer") que abre un panel
//   (patrón disclosure: aria-expanded/aria-controls) con los últimos avisos:
//   título, hace cuánto y enlace. Abrir un aviso lo marca como leído.
// - Se actualiza al cambiar de ruta (la barra lateral se vuelve a pintar en
//   cada ruta y llama a montarCampana) y cada 60 s con la pestaña visible.
// - Un aria-live anuncia los avisos nuevos (no en la primera carga).
// - Escape cierra el panel y devuelve el foco al botón; un clic fuera también
//   lo cierra.
//
// El estado vive en el módulo (no en el DOM): así el sondeo y el anuncio no
// se duplican cuando la barra lateral se vuelve a pintar.
import {
  getAvisos,
  marcarAvisoLeido,
  marcarTodosLeidos,
  type Aviso,
  type Avisos,
} from '../services/notificacion.service.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { showToast } from './Toast.js';
import { mensajeDeError } from '../services/errorMessages.js';

const INTERVALO_MS = 60_000;
const ID_PANEL = 'panel-avisos';
const ID_ANUNCIO = 'avisos-anuncio';

interface Estado {
  datos: Avisos | null;
  cargando: boolean;
  error: boolean;
  abierto: boolean;
}

const estado: Estado = { datos: null, cargando: false, error: false, abierto: false };
let contenedor: HTMLElement | null = null;
let noLeidasAnterior: number | null = null;
let consulta = 0;
let instalado = false;
/**
 * Avisos que el usuario abrió y cuyo PATCH quizá no ha llegado: la consulta
 * de la ruta nueva puede adelantarse y traerlos aún como no leídos.
 */
const leidosLocales = new Set<number>();

// ─── Utilidades ──────────────────────────────────────────────────────────

/** Misma regla que el backend: solo rutas internas; si no, la de inicio. */
function enlaceSeguro(enlace: string): string {
  return /^(#\/|\/(?![/\\]))[^\s\\]*$/.test(enlace) ? enlace : '#/';
}

const formatoRelativo = new Intl.RelativeTimeFormat('es', { numeric: 'auto' });

export function haceCuanto(fechaIso: string, ahora: number = Date.now()): string {
  const fecha = new Date(fechaIso);
  const segundos = Math.round((fecha.getTime() - ahora) / 1000);
  const abs = Math.abs(segundos);
  if (abs < 60) return 'hace un momento';
  if (abs < 3600) return formatoRelativo.format(Math.round(segundos / 60), 'minute');
  if (abs < 86_400) return formatoRelativo.format(Math.round(segundos / 3600), 'hour');
  if (abs < 30 * 86_400) return formatoRelativo.format(Math.round(segundos / 86_400), 'day');
  return fecha.toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' });
}

function etiquetaBoton(n: number): string {
  return n === 1 ? 'Avisos, 1 sin leer' : `Avisos, ${n} sin leer`;
}

function anunciar(texto: string): void {
  let region = document.getElementById(ID_ANUNCIO);
  if (!region) {
    region = document.createElement('div');
    region.id = ID_ANUNCIO;
    region.className = 'sr-only';
    region.setAttribute('role', 'status');
    region.setAttribute('aria-live', 'polite');
    document.body.appendChild(region);
  }
  region.textContent = '';
  // Un tick después, para que el lector de pantalla note el cambio.
  window.setTimeout(() => {
    if (region) region.textContent = texto;
  }, 50);
}

// ─── Datos ───────────────────────────────────────────────────────────────

async function refrescar(): Promise<void> {
  if (!localStorage.getItem('siae_token')) return;
  const mia = ++consulta;
  estado.cargando = estado.datos === null;
  pintar();
  try {
    const datos = await getAvisos();
    if (mia !== consulta) return;
    for (const aviso of datos.avisos) {
      if (!leidosLocales.has(aviso.id)) continue;
      if (aviso.leida) {
        leidosLocales.delete(aviso.id);
      } else {
        aviso.leida = true;
        datos.no_leidas = Math.max(0, datos.no_leidas - 1);
      }
    }
    if (noLeidasAnterior !== null && datos.no_leidas > noLeidasAnterior) {
      const nuevos = datos.no_leidas - noLeidasAnterior;
      anunciar(nuevos === 1 ? 'Tienes 1 aviso nuevo.' : `Tienes ${nuevos} avisos nuevos.`);
    }
    noLeidasAnterior = datos.no_leidas;
    estado.datos = datos;
    estado.error = false;
  } catch {
    if (mia !== consulta) return;
    estado.error = true;
  } finally {
    if (mia === consulta) {
      estado.cargando = false;
      pintar();
    }
  }
}

function marcarLocalLeido(id: number): void {
  const aviso = estado.datos?.avisos.find((a) => a.id === id);
  if (!aviso || aviso.leida || !estado.datos) return;
  aviso.leida = true;
  estado.datos.no_leidas = Math.max(0, estado.datos.no_leidas - 1);
  noLeidasAnterior = estado.datos.no_leidas;
}

/** Tope de espera de la marca de leído antes de salir de la página. */
const ESPERA_MARCA_MS = 1000;

/**
 * Marca como leído el aviso de un enlace (si no lo estaba). Escritura: no se
 * cancela al cambiar de ruta. Si falla, el aviso vuelve a contar como no
 * leído en la siguiente actualización. La promesa nunca se rechaza.
 */
function marcarLeidoAlAbrir(enlace: HTMLAnchorElement): Promise<void> {
  const id = Number(enlace.dataset.id);
  const aviso = estado.datos?.avisos.find((a) => a.id === id);
  if (!aviso || aviso.leida) return Promise.resolve();
  marcarLocalLeido(id);
  leidosLocales.add(id);
  return marcarAvisoLeido(id)
    .catch(() => {
      leidosLocales.delete(id);
    })
    .finally(() => void refrescar());
}

/** Espera la marca de leído (máximo ESPERA_MARCA_MS) y navega, falle o no. */
async function navegarTrasMarca(marca: Promise<void>, href: string): Promise<void> {
  await Promise.race([marca, new Promise((r) => setTimeout(r, ESPERA_MARCA_MS))]);
  window.location.assign(href);
}

// ─── Pintado ─────────────────────────────────────────────────────────────

function itemHtml(a: Aviso): string {
  const clase = a.leida ? 'campana__aviso' : 'campana__aviso campana__aviso--no-leido';
  return (
    '<li>' +
    `<a class="${clase}" href="${escapeHtml(enlaceSeguro(a.enlace))}" data-id="${a.id}">` +
    `<span class="campana__aviso-titulo">${escapeHtml(a.titulo)}</span>` +
    '<span class="campana__aviso-meta">' +
    (a.leida
      ? ''
      : '<span class="campana__punto" aria-hidden="true"></span><span class="sr-only">No leído. </span>') +
    `<time datetime="${escapeHtml(a.creada_en)}">${escapeHtml(haceCuanto(a.creada_en))}</time>` +
    '</span></a></li>'
  );
}

function cuerpoPanel(): string {
  if (estado.cargando && !estado.datos) {
    return '<p class="campana__estado" role="status">Cargando avisos…</p>';
  }
  if (estado.error && !estado.datos) {
    return (
      '<div class="campana__estado campana__estado--error">' +
      '<p>No se pudieron cargar los avisos.</p>' +
      '<button type="button" class="btn btn--secondary btn--sm campana__reintentar">Reintentar</button>' +
      '</div>'
    );
  }
  const avisos = estado.datos?.avisos ?? [];
  if (avisos.length === 0) {
    return '<p class="campana__estado">No tienes avisos por ahora.</p>';
  }
  return (
    (estado.error
      ? '<p class="campana__estado campana__estado--error">No se pudo actualizar; se muestran los últimos avisos cargados.</p>'
      : '') +
    `<ul class="campana__lista" aria-label="Últimos avisos">${avisos.map(itemHtml).join('')}</ul>`
  );
}

function pintar(): void {
  const noLeidas = estado.datos?.no_leidas ?? 0;

  // Botón del menú móvil: también dice cuántos hay sin leer.
  const menu = document.getElementById('btn-menu');
  if (menu) {
    menu.classList.toggle('btn-menu--avisos', noLeidas > 0);
    const sr = menu.querySelector('.sr-only');
    if (sr) {
      sr.textContent =
        noLeidas > 0
          ? `Abrir menú (${noLeidas === 1 ? '1 aviso sin leer' : `${noLeidas} avisos sin leer`})`
          : 'Abrir menú';
    }
  }

  if (!contenedor?.isConnected) return;
  const boton = contenedor.querySelector<HTMLButtonElement>('.campana__boton')!;
  boton.setAttribute('aria-label', etiquetaBoton(noLeidas));
  boton.setAttribute('aria-expanded', String(estado.abierto));
  const contador = boton.querySelector<HTMLElement>('.campana__contador')!;
  contador.textContent = noLeidas > 9 ? '9+' : String(noLeidas);
  contador.hidden = noLeidas === 0;

  const panel = contenedor.querySelector<HTMLElement>(`#${ID_PANEL}`)!;
  panel.hidden = !estado.abierto;
  if (!estado.abierto) return;
  const todos = panel.querySelector<HTMLButtonElement>('.campana__leer-todos')!;
  todos.hidden = noLeidas === 0;
  const cuerpo = panel.querySelector<HTMLElement>('.campana__cuerpo')!;
  // Una actualización que llega con el foco en un aviso no debe tirarlo al
  // <body> (Escape cerraría el cajón en vez del panel): se devuelve al mismo
  // aviso, o al botón si ese aviso ya no está.
  const enfocado = cuerpo.contains(document.activeElement)
    ? (document.activeElement as HTMLElement).closest<HTMLElement>('a.campana__aviso')
    : null;
  const idEnfocado = enfocado?.dataset.id;
  cuerpo.innerHTML = cuerpoPanel();
  if (idEnfocado !== undefined) {
    const mismo = cuerpo.querySelector<HTMLElement>(`a.campana__aviso[data-id="${idEnfocado}"]`);
    (mismo ?? boton).focus();
  }
}

function abrir(): void {
  estado.abierto = true;
  pintar();
  void refrescar();
}

function cerrar(devolverFoco: boolean): void {
  if (!estado.abierto) return;
  estado.abierto = false;
  pintar();
  if (devolverFoco) contenedor?.querySelector<HTMLButtonElement>('.campana__boton')?.focus();
}

// ─── Montaje ─────────────────────────────────────────────────────────────

function instalarUnaVez(): void {
  if (instalado) return;
  instalado = true;
  window.setInterval(() => {
    if (document.visibilityState === 'visible' && contenedor?.isConnected) void refrescar();
  }, INTERVALO_MS);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && contenedor?.isConnected) void refrescar();
  });
  document.addEventListener('click', (e) => {
    if (estado.abierto && contenedor && !contenedor.contains(e.target as Node)) cerrar(false);
  });
}

/** Pinta la campana en `destino` (dentro de la barra lateral) y la actualiza. */
export function montarCampana(destino: HTMLElement): void {
  contenedor = destino;
  // Cada ruta empieza con el panel cerrado.
  estado.abierto = false;
  destino.className = 'campana';
  destino.innerHTML =
    `<button type="button" class="campana__boton" aria-expanded="false" aria-controls="${ID_PANEL}" aria-label="${etiquetaBoton(0)}">` +
    '<span class="material-symbols-outlined" aria-hidden="true">notifications</span>' +
    '<span class="campana__contador" aria-hidden="true" hidden>0</span>' +
    '</button>' +
    `<div class="campana__panel" id="${ID_PANEL}" role="region" aria-labelledby="${ID_PANEL}-titulo" hidden>` +
    '<div class="campana__encabezado">' +
    `<p class="campana__titulo" id="${ID_PANEL}-titulo">Avisos</p>` +
    '<button type="button" class="btn btn--ghost btn--sm campana__leer-todos">Marcar todos como leídos</button>' +
    '</div>' +
    '<div class="campana__cuerpo"></div>' +
    '</div>';

  destino
    .querySelector('.campana__boton')!
    .addEventListener('click', () => (estado.abierto ? cerrar(false) : abrir()));

  destino.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && estado.abierto) {
      // Solo cierra el panel; el cajón móvil sigue abierto.
      e.stopPropagation();
      cerrar(true);
    }
  });

  destino.addEventListener('click', (e) => {
    const objetivo = e.target as HTMLElement;
    if (objetivo.closest('.campana__reintentar')) {
      void refrescar();
      return;
    }
    if (objetivo.closest('.campana__leer-todos')) {
      void marcarTodosLeidos()
        .then(() => {
          estado.datos?.avisos.forEach((a) => (a.leida = true));
          if (estado.datos) estado.datos.no_leidas = 0;
          noLeidasAnterior = 0;
          pintar();
          anunciar('Todos los avisos quedaron como leídos.');
          contenedor?.querySelector<HTMLButtonElement>('.campana__boton')?.focus();
        })
        .catch((err: unknown) => showToast(mensajeDeError(err), { type: 'error' }));
      return;
    }
    const enlace = objetivo.closest<HTMLAnchorElement>('a.campana__aviso');
    if (enlace) {
      const marca = marcarLeidoAlAbrir(enlace);
      // Ctrl, Cmd o Shift: el navegador abre otra pestaña o ventana. No se
      // toca nada más (ni se repinta: el enlace debe seguir en el DOM).
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0) return;
      estado.abierto = false;
      const href = enlace.getAttribute('href') ?? '';
      if (!href.startsWith('#')) {
        // Enlace sin hash (p. ej. /vitrina/proyectos/:slug): es una carga
        // completa de página que cortaría el PATCH. Se espera la marca de
        // leído hasta 1 s y se navega aunque falle.
        e.preventDefault();
        pintar();
        void navegarTrasMarca(marca, href);
        return;
      }
      // Si el aviso apunta a la vista actual no hay hashchange: se repinta a mano.
      if (href === window.location.hash) {
        e.preventDefault();
        window.dispatchEvent(new HashChangeEvent('hashchange'));
      } else {
        pintar();
      }
    }
  });

  // Clic central: el navegador abre el enlace en otra pestaña (no hay
  // evento "click"); solo se marca como leído.
  destino.addEventListener('auxclick', (e) => {
    if (e.button !== 1) return;
    const enlace = (e.target as HTMLElement).closest<HTMLAnchorElement>('a.campana__aviso');
    if (enlace) void marcarLeidoAlAbrir(enlace);
  });

  instalarUnaVez();
  pintar();
  void refrescar();
}
