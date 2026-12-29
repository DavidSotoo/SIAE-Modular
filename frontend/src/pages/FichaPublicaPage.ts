// /vitrina/proyectos/:slug — ficha pública de un proyecto: problema, solución,
// equipo, tecnologías, galería (visor Lightbox), eventos donde se presentó y
// enlaces. Solo existe si la ficha está publicada.
import { obtenerFichaPublica } from '../services/vitrina.service.js';
import { ApiRequestError } from '../services/api.js';
import { mensajeDeError } from '../services/errorMessages.js';
import { Lightbox } from '../components/Lightbox.js';
import { CONTACTO_RETIRO_FOTO } from '../constants.js';
import { skeletonPerfil } from '../components/Skeleton.js';
import { fijarMetadatos } from '../components/PublicHeader.js';
import { escapeHtml, safeUrl } from '../utils/escapeHtml.js';
import { formatearFecha, formatearFechaHora } from '../utils/fechas.js';
import type { FichaPublica, FotoPublica } from '../types/vitrina.js';

/** Recorta para la meta description (los buscadores muestran ~160 caracteres). */
function recortar(texto: string, max = 160): string {
  const limpio = texto.replace(/\s+/g, ' ').trim();
  return limpio.length <= max ? limpio : limpio.slice(0, max - 1).trimEnd() + '…';
}

/** Párrafos a partir de saltos de línea dobles, siempre escapados. */
function parrafos(texto: string): string {
  return texto
    .split(/\n{2,}/)
    .map((p) => `<p>${escapeHtml(p.trim())}</p>`)
    .join('');
}

const ENLACES: { clave: keyof FichaPublica['enlaces']; texto: string; icono: string }[] = [
  { clave: 'demo', texto: 'Ver la demo', icono: 'open_in_new' },
  { clave: 'repositorio', texto: 'Ver el repositorio', icono: 'code' },
  { clave: 'video', texto: 'Ver el video', icono: 'play_circle' },
];

export class FichaPublicaPage {
  private ficha: FichaPublica | null = null;
  private lightbox: Lightbox | null = null;

  constructor(
    private container: HTMLElement,
    private slug: string,
  ) {}

  async render(): Promise<void> {
    this.container.innerHTML = skeletonPerfil();
    try {
      this.ficha = await obtenerFichaPublica(this.slug);
    } catch (err) {
      this.renderError(err);
      return;
    }
    const f = this.ficha;
    fijarMetadatos(
      `${f.nombre} · Vitrina SIAE CUCEI`,
      recortar(f.resumen ?? `Proyecto modular del CUCEI${f.ciclo ? ', ciclo ' + f.ciclo : ''}.`),
    );
    this.renderFicha();
  }

  private renderError(err: unknown): void {
    const noExiste = err instanceof ApiRequestError && err.status === 404;
    fijarMetadatos('Proyecto no encontrado · SIAE CUCEI', 'El proyecto que buscas no existe.');
    this.container.innerHTML = `
      <div class="state-empty" role="alert">
        <span class="material-symbols-outlined" aria-hidden="true">${noExiste ? 'search_off' : 'cloud_off'}</span>
        <h1 class="state-empty__title">${noExiste ? 'Proyecto no encontrado' : 'No pudimos cargar el proyecto'}</h1>
        <div class="state-empty__msg">${
          noExiste
            ? 'Puede que el enlace esté mal escrito o que la ficha ya no esté publicada.'
            : escapeHtml(mensajeDeError(err))
        }</div>
        <div class="vitrina__acciones-error">
          ${noExiste ? '' : '<button type="button" class="btn btn--primary" data-reintentar>Reintentar</button>'}
          <a href="/vitrina" class="btn btn--secondary">Ver todos los proyectos</a>
        </div>
      </div>`;
    this.container.querySelector('[data-reintentar]')?.addEventListener('click', () => {
      void this.render();
    });
  }

  private renderFicha(): void {
    const f = this.ficha!;
    const poster = f.fotos.find((x) => x.tipo === 'poster') ?? null;
    const posterUrl = poster ? safeUrl(poster.url) : null;

    const datos: string[] = [];
    if (f.folio) {
      datos.push(`<div><dt>Folio</dt><dd>${escapeHtml(f.folio)}</dd></div>`);
    }
    if (f.integrantes.length > 0) {
      datos.push(`<div><dt>Equipo</dt><dd><ul class="ficha__equipo">
        ${f.integrantes.map((n) => `<li>${escapeHtml(n)}</li>`).join('')}
      </ul></dd></div>`);
    }
    if (f.mentor) datos.push(`<div><dt>Mentor</dt><dd>${escapeHtml(f.mentor)}</dd></div>`);
    if (f.publicada_en) {
      datos.push(
        `<div><dt>Publicada</dt><dd><time datetime="${escapeHtml(f.publicada_en)}">${formatearFecha(f.publicada_en)}</time></dd></div>`,
      );
    }

    const enlaces = ENLACES.map((e) => ({ ...e, url: safeUrl(f.enlaces[e.clave]) })).filter(
      (e) => e.url,
    );

    this.container.innerHTML = `
      <article class="vitrina ficha">
        <a href="/vitrina" class="evento-detalle__volver">
          <span class="material-symbols-outlined" aria-hidden="true">arrow_back</span> Todos los proyectos
        </a>
        <header class="ficha__cabecera">
          <div class="ficha-card__etiquetas">
            ${f.destacado ? '<span class="chip chip--destacado"><span class="material-symbols-outlined" aria-hidden="true">star</span> Destacado</span>' : ''}
            ${f.ciclo ? `<span class="chip chip--area">Ciclo ${escapeHtml(f.ciclo)}</span>` : ''}
            ${f.area ? `<span class="chip">${escapeHtml(f.area)}</span>` : ''}
            ${f.es_historico ? '<span class="chip">Proyecto histórico</span>' : ''}
          </div>
          <h1 class="ficha__titulo">${escapeHtml(f.nombre)}</h1>
          ${f.resumen ? `<p class="ficha__resumen">${escapeHtml(f.resumen)}</p>` : ''}
          ${f.destacado && f.motivo_destacado ? `<p class="ficha__motivo-destacado"><span class="material-symbols-outlined" aria-hidden="true">workspace_premium</span> ${escapeHtml(f.motivo_destacado)}</p>` : ''}
        </header>

        <div class="ficha__cuerpo">
          <div class="ficha__principal">
            ${
              posterUrl
                ? `<img class="ficha__poster" src="${escapeHtml(posterUrl)}" alt="${escapeHtml(poster!.texto_alt)}" />`
                : ''
            }
            ${
              f.problema
                ? `<section aria-labelledby="titulo-problema" class="ficha__seccion">
                     <h2 id="titulo-problema" class="vitrina__subtitulo">El problema</h2>
                     ${parrafos(f.problema)}
                   </section>`
                : ''
            }
            ${
              f.solucion
                ? `<section aria-labelledby="titulo-solucion" class="ficha__seccion">
                     <h2 id="titulo-solucion" class="vitrina__subtitulo">La solución</h2>
                     ${parrafos(f.solucion)}
                   </section>`
                : ''
            }
            <section aria-labelledby="titulo-galeria" class="ficha__seccion">
              <h2 id="titulo-galeria" class="vitrina__subtitulo">Galería</h2>
              <div id="galeria"></div>
              ${f.fotos.length > 0 ? `<p class="text-muted vitrina__ayuda">${CONTACTO_RETIRO_FOTO}</p>` : ''}
            </section>
          </div>

          <aside class="ficha__lateral" aria-label="Datos del proyecto">
            ${datos.length > 0 ? `<dl class="ficha__datos">${datos.join('')}</dl>` : ''}
            ${
              f.tecnologias.length > 0
                ? `<section aria-labelledby="titulo-tecnologias" class="ficha__seccion">
                     <h2 id="titulo-tecnologias" class="ficha__subtitulo-lateral">Tecnologías</h2>
                     <ul class="ficha__chips">
                       ${f.tecnologias.map((t) => `<li class="chip chip--tecnologia">${escapeHtml(t)}</li>`).join('')}
                     </ul>
                   </section>`
                : ''
            }
            ${
              enlaces.length > 0
                ? `<section aria-labelledby="titulo-enlaces" class="ficha__seccion">
                     <h2 id="titulo-enlaces" class="ficha__subtitulo-lateral">Enlaces</h2>
                     <ul class="ficha__enlaces">
                       ${enlaces
                         .map(
                           (
                             e,
                           ) => `<li><a href="${escapeHtml(e.url!)}" target="_blank" rel="noopener noreferrer">
                             <span class="material-symbols-outlined" aria-hidden="true">${e.icono}</span>
                             ${e.texto}<span class="sr-only"> (se abre en otra pestaña)</span></a></li>`,
                         )
                         .join('')}
                     </ul>
                   </section>`
                : ''
            }
            ${
              f.eventos.length > 0
                ? `<section aria-labelledby="titulo-eventos" class="ficha__seccion">
                     <h2 id="titulo-eventos" class="ficha__subtitulo-lateral">Se presentó en</h2>
                     <ul class="ficha__eventos">
                       ${f.eventos
                         .map(
                           (e) => `<li>
                             <a href="/eventos/${encodeURIComponent(e.slug)}">${escapeHtml(e.titulo)}</a>
                             <span class="text-muted">
                               <time datetime="${escapeHtml(e.horario ?? e.inicio)}">${
                                 e.horario
                                   ? formatearFechaHora(e.horario)
                                   : formatearFecha(e.inicio)
                               }</time>${e.sala ? ` · ${escapeHtml(e.sala)}` : ''}
                             </span>
                           </li>`,
                         )
                         .join('')}
                     </ul>
                   </section>`
                : ''
            }
          </aside>
        </div>
      </article>`;

    this.renderGaleria();
  }

  /** Fotos de la galería: todas menos el póster (que va arriba). */
  private fotosGaleria(): FotoPublica[] {
    return this.ficha!.fotos.filter((x) => x.tipo === 'foto');
  }

  private renderGaleria(): void {
    const fotos = this.fotosGaleria();
    const cont = this.container.querySelector('#galeria') as HTMLElement;
    if (fotos.length === 0) {
      cont.innerHTML = `
        <div class="state-empty state-empty--compacto">
          <span class="material-symbols-outlined" aria-hidden="true">photo_library</span>
          <div class="state-empty__msg">Este proyecto todavía no tiene fotos publicadas.</div>
        </div>`;
      return;
    }
    cont.innerHTML = `
      <ul class="galeria" role="list">
        ${fotos
          .map((foto, i) => {
            const dims =
              foto.ancho && foto.alto ? `width="${foto.ancho}" height="${foto.alto}"` : '';
            return `
              <li class="galeria__item">
                <button type="button" class="galeria__abrir" data-abrir="${i}"
                        aria-label="Ampliar foto ${i + 1}: ${escapeHtml(foto.texto_alt)}">
                  <img src="${escapeHtml(safeUrl(foto.url) ?? '')}" alt="${escapeHtml(foto.texto_alt)}" ${dims} loading="lazy" decoding="async" />
                </button>
                ${foto.credito ? `<div class="galeria__pie"><span class="galeria__credito">Foto: ${escapeHtml(foto.credito)}</span></div>` : ''}
              </li>`;
          })
          .join('')}
      </ul>`;
    cont.querySelectorAll<HTMLButtonElement>('[data-abrir]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.lightbox ??= new Lightbox({ fotos });
        this.lightbox.abrir(Number(btn.dataset.abrir), btn);
      });
    });
  }
}
