// /eventos/:slug — detalle publico de un evento con su agenda de proyectos
// (solo fichas publicadas) y su galeria de fotos.
// Cada foto se abre en un visor a pantalla completa (Lightbox) y tiene un
// boton para solicitar su retiro, disponible tambien sin sesion.
import { obtenerEventoPublico, solicitarRetiro } from '../services/vitrina.service.js';
import { ApiRequestError } from '../services/api.js';
import { mensajeDeError } from '../services/errorMessages.js';
import { Lightbox } from '../components/Lightbox.js';
import { Modal } from '../components/Modal.js';
import { showToast } from '../components/Toast.js';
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

const MAX_MOTIVO = 500;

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
        ${fotos.length} ${fotos.length === 1 ? 'foto' : 'fotos'}. Si apareces en una y prefieres que no se publique,
        usa “Solicitar retiro”: la foto se oculta de inmediato.
      </p>
      <ul class="galeria" role="list">
        ${fotos.map((f, i) => this.miniatura(f, i)).join('')}
      </ul>`;

    cont.querySelectorAll<HTMLButtonElement>('[data-abrir]').forEach((btn) => {
      btn.addEventListener('click', () =>
        this.lightboxActual().abrir(Number(btn.dataset.abrir), btn),
      );
    });
    cont.querySelectorAll<HTMLButtonElement>('[data-retiro]').forEach((btn) => {
      btn.addEventListener('click', () => this.pedirRetiro(Number(btn.dataset.retiro)));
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
        <div class="galeria__pie">
          ${f.credito ? `<span class="galeria__credito">Foto: ${escapeHtml(f.credito)}</span>` : '<span></span>'}
          <button type="button" class="btn btn--ghost btn--sm" data-retiro="${i}">
            <span class="material-symbols-outlined" aria-hidden="true">flag</span> Solicitar retiro
            <span class="sr-only">de la foto ${i + 1}</span>
          </button>
        </div>
      </li>`;
  }

  private lightboxActual(): Lightbox {
    if (!this.lightbox) {
      this.lightbox = new Lightbox({
        fotos: this.evento!.fotos,
        alSolicitarRetiro: (i) => this.pedirRetiro(i),
      });
    }
    return this.lightbox;
  }

  private pedirRetiro(indice: number): void {
    const foto = this.evento!.fotos[indice];
    if (!foto) return;
    const modal = new Modal({
      id: 'modal-retiro',
      title: 'Solicitar retiro de la foto',
      confirmLabel: 'Ocultar foto',
      confirmClass: 'btn--danger',
      contentHtml: `
        <p>La foto <strong>dejará de verse de inmediato</strong> y la coordinación revisará tu
        solicitud. No necesitas iniciar sesión.</p>
        <p class="text-muted">Si este evento recibió muchas solicitudes en poco tiempo, la foto seguirá
        visible hasta que la coordinación la revise.</p>
        <img class="retiro__vista" src="${escapeHtml(safeUrl(foto.url) ?? '')}" alt="${escapeHtml(foto.texto_alt)}" />
        <div class="form-group">
          <label class="form-label" for="retiro-motivo">Motivo (opcional)</label>
          <textarea id="retiro-motivo" class="form-control" rows="3" maxlength="${MAX_MOTIVO}"
                    aria-describedby="retiro-contador"></textarea>
          <span class="form-hint" id="retiro-contador">0 de ${MAX_MOTIVO} caracteres</span>
        </div>`,
      onConfirm: async (m) => {
        const motivo = (
          m.bodyEl.querySelector('#retiro-motivo') as HTMLTextAreaElement
        ).value.trim();
        m.setLoading(true);
        try {
          const { resultado } = await solicitarRetiro(foto.id_media, motivo);
          m.close();
          m.destroy();
          if (resultado === 'oculta') {
            this.quitarFoto(foto.id_media);
            showToast('La foto se ocultó. La coordinación revisará tu solicitud.', {
              type: 'success',
            });
          } else {
            showToast(
              'Recibimos tu solicitud. La coordinación la revisará pronto; mientras tanto la foto sigue visible.',
              { type: 'success' },
            );
          }
        } catch (err) {
          m.setLoading(false);
          showToast(mensajeDeError(err), { type: 'error' });
        }
      },
    });
    const motivo = modal.bodyEl.querySelector('#retiro-motivo') as HTMLTextAreaElement;
    const contador = modal.bodyEl.querySelector('#retiro-contador') as HTMLElement;
    motivo.addEventListener('input', () => {
      contador.textContent = `${motivo.value.length} de ${MAX_MOTIVO} caracteres`;
    });
    modal.open();
  }

  private quitarFoto(idMedia: number): void {
    const e = this.evento!;
    e.fotos = e.fotos.filter((f) => f.id_media !== idMedia);
    this.lightbox?.setFotos(e.fotos);
    this.renderGaleria();
    // El foco vuelve al inicio de la galeria, que se acaba de redibujar.
    this.container.querySelector<HTMLElement>('#titulo-galeria')?.setAttribute('tabindex', '-1');
    this.container.querySelector<HTMLElement>('#titulo-galeria')?.focus();
  }
}
