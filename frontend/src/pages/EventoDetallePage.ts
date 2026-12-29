// /eventos/:slug — detalle publico de un evento con su agenda de proyectos
// (solo fichas publicadas) y su galeria de fotos.
// Cada foto se abre en un visor a pantalla completa (Lightbox).
import { obtenerEventoPublico } from '../services/vitrina.service.js';
import { ApiRequestError } from '../services/api.js';
import { mensajeDeError } from '../services/errorMessages.js';
import { Lightbox } from '../components/Lightbox.js';
import { CONTACTO_RETIRO_FOTO } from '../constants.js';
import { skeletonPerfil } from '../components/Skeleton.js';
import { fijarMetadatos } from '../components/PublicHeader.js';
import { escapeHtml, safeUrl } from '../utils/escapeHtml.js';
import { formatearHora, formatearRangoEvento } from '../utils/fechas.js';
import { hrefDeFicha } from '../components/TarjetaFicha.js';
import {
  ETIQUETAS_TIPO_EVENTO,
  type EventoPublicoConGaleria,
  type FotoPublica,
} from '../types/vitrina.js';

/** Recorta para la meta description (los buscadores muestran ~160 caracteres). */
function resumen(texto: string, max = 160): string {
  const limpio = texto.replace(/\s+/g, ' ').trim();
  return limpio.length <= max ? limpio : limpio.slice(0, max - 1).trimEnd() + '…';
}

export class EventoDetallePage {
  private evento: EventoPublicoConGaleria | null = null;
  private lightbox: Lightbox | null = null;

  constructor(
    private container: HTMLElement,
    private slug: string,
  ) {}

  async render(): Promise<void> {
    this.container.innerHTML = skeletonPerfil();
    try {
      this.evento = await obtenerEventoPublico(this.slug);
    } catch (err) {
      this.renderError(err);
      return;
    }
    const e = this.evento;
    fijarMetadatos(
      `${e.titulo} · Eventos SIAE CUCEI`,
      resumen(
        e.descripcion ??
          `${ETIQUETAS_TIPO_EVENTO[e.tipo]} del ciclo ${e.ciclo} en CUCEI${e.lugar ? ', ' + e.lugar : ''}.`,
      ),
    );
    this.renderEvento();
  }

  private renderError(err: unknown): void {
    const noExiste = err instanceof ApiRequestError && err.status === 404;
    fijarMetadatos('Evento no encontrado · SIAE CUCEI', 'El evento que buscas no existe.');
    this.container.innerHTML = `
      <div class="state-empty" role="alert">
        <span class="material-symbols-outlined" aria-hidden="true">${noExiste ? 'event_busy' : 'cloud_off'}</span>
        <h1 class="state-empty__title">${noExiste ? 'Evento no encontrado' : 'No pudimos cargar el evento'}</h1>
        <div class="state-empty__msg">${
          noExiste
            ? 'Puede que el enlace esté mal escrito o que el evento ya no esté publicado.'
            : escapeHtml(mensajeDeError(err))
        }</div>
        <div class="vitrina__acciones-error">
          ${noExiste ? '' : '<button type="button" class="btn btn--primary" data-reintentar>Reintentar</button>'}
          <a href="/eventos" class="btn btn--secondary">Ver todos los eventos</a>
        </div>
      </div>`;
    this.container.querySelector('[data-reintentar]')?.addEventListener('click', () => {
      void this.render();
    });
  }

  private renderEvento(): void {
    const e = this.evento!;
    const portada = e.portada ? safeUrl(e.portada.url) : null;

    this.container.innerHTML = `
      <article class="vitrina evento-detalle">
        <a href="/eventos" class="evento-detalle__volver">
          <span class="material-symbols-outlined" aria-hidden="true">arrow_back</span> Todos los eventos
        </a>
        ${
          portada
            ? `<img class="evento-detalle__portada" src="${escapeHtml(portada)}" alt="${escapeHtml(e.portada!.texto_alt)}" />`
            : ''
        }
        <header class="evento-detalle__cabecera">
          <span class="chip chip--area">${ETIQUETAS_TIPO_EVENTO[e.tipo]}</span>
          <h1 class="evento-detalle__titulo">${escapeHtml(e.titulo)}</h1>
          <dl class="evento-detalle__datos">
            <div>
              <dt><span class="material-symbols-outlined" aria-hidden="true">schedule</span> Cuándo</dt>
              <dd><time datetime="${escapeHtml(e.inicio)}">${formatearRangoEvento(e.inicio, e.fin)}</time></dd>
            </div>
            ${
              e.lugar
                ? `<div>
                     <dt><span class="material-symbols-outlined" aria-hidden="true">location_on</span> Dónde</dt>
                     <dd>${escapeHtml(e.lugar)}</dd>
                   </div>`
                : ''
            }
            <div>
              <dt><span class="material-symbols-outlined" aria-hidden="true">school</span> Ciclo</dt>
              <dd>${escapeHtml(e.ciclo)}</dd>
            </div>
          </dl>
        </header>
        ${e.descripcion ? `<p class="evento-detalle__descripcion">${escapeHtml(e.descripcion)}</p>` : ''}
        ${this.agenda()}

        <section class="vitrina__seccion" aria-labelledby="titulo-galeria">
          <h2 id="titulo-galeria" class="vitrina__subtitulo">Galería</h2>
          <div id="galeria"></div>
        </section>
      </article>`;

    this.renderGaleria();
  }

  /** Proyectos que se presentan (solo fichas publicadas; lo filtra el backend). */
  private agenda(): string {
    const agenda = this.evento!.agenda;
    if (agenda.length === 0) return '';
    return `
      <section class="vitrina__seccion" aria-labelledby="titulo-agenda">
        <h2 id="titulo-agenda" class="vitrina__subtitulo">Proyectos que se presentan</h2>
        <ul class="agenda" role="list">
          ${agenda
            .map(
              (p) => `
            <li class="agenda__item">
              <div class="agenda__cuando">${
                p.horario
                  ? `<time datetime="${escapeHtml(p.horario)}">${formatearHora(p.horario)}</time>`
                  : ''
              }${p.sala ? `<span>${escapeHtml(p.sala)}</span>` : ''}</div>
              <div>
                <a href="${hrefDeFicha(p.slug)}" class="agenda__nombre">${escapeHtml(p.nombre)}</a>
                ${p.resumen ? `<p class="text-muted">${escapeHtml(p.resumen)}</p>` : ''}
              </div>
            </li>`,
            )
            .join('')}
        </ul>
        <p><a href="/vitrina?evento=${encodeURIComponent(this.evento!.slug)}">Buscar estos proyectos en la vitrina</a></p>
      </section>`;
  }

  private renderGaleria(): void {
    const fotos = this.evento!.fotos;
    const cont = this.container.querySelector('#galeria') as HTMLElement;

    if (fotos.length === 0) {
      cont.innerHTML = `
        <div class="state-empty">
          <span class="material-symbols-outlined" aria-hidden="true">photo_library</span>
          <div class="state-empty__msg">Este evento todavía no tiene fotos publicadas.</div>
        </div>`;
      return;
    }

    cont.innerHTML = `
      <p class="text-muted vitrina__ayuda">
        ${fotos.length} ${fotos.length === 1 ? 'foto' : 'fotos'}.
      </p>
      <ul class="galeria" role="list">
        ${fotos.map((f, i) => this.miniatura(f, i)).join('')}
      </ul>
      <p class="text-muted vitrina__ayuda">${CONTACTO_RETIRO_FOTO}</p>`;

    cont.querySelectorAll<HTMLButtonElement>('[data-abrir]').forEach((btn) => {
      btn.addEventListener('click', () =>
        this.lightboxActual().abrir(Number(btn.dataset.abrir), btn),
      );
    });
  }

  private miniatura(f: FotoPublica, i: number): string {
    const src = safeUrl(f.url) ?? '';
    const dims = f.ancho && f.alto ? `width="${f.ancho}" height="${f.alto}"` : '';
    return `
      <li class="galeria__item">
        <button type="button" class="galeria__abrir" data-abrir="${i}"
                aria-label="Ampliar foto ${i + 1}: ${escapeHtml(f.texto_alt)}">
          <img src="${escapeHtml(src)}" alt="${escapeHtml(f.texto_alt)}" ${dims} loading="lazy" decoding="async" />
        </button>
        ${f.credito ? `<div class="galeria__pie"><span class="galeria__credito">Foto: ${escapeHtml(f.credito)}</span></div>` : ''}
      </li>`;
  }

  private lightboxActual(): Lightbox {
    this.lightbox ??= new Lightbox({ fotos: this.evento!.fotos });
    return this.lightbox;
  }
}
