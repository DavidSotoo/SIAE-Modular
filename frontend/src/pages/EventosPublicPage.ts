// /eventos — pagina publica (sin sesion) con los eventos proximos y pasados.
// Los filtros viven en la URL (?ciclo=2026B&tipo=feria) para poder compartir
// una vista filtrada.
import { listarEventosPublicos } from '../services/vitrina.service.js';
import { mensajeDeError } from '../services/errorMessages.js';
import { skeletonTarjetas } from '../components/Skeleton.js';
import { fijarMetadatos } from '../components/PublicHeader.js';
import { escapeHtml, safeUrl } from '../utils/escapeHtml.js';
import { formatearFecha } from '../utils/fechas.js';
import {
  ETIQUETAS_TIPO_EVENTO,
  type EventoPublico,
  type FiltrosEventos,
  type TipoEvento,
} from '../types/vitrina.js';

type Cuando = 'proximos' | 'pasados';

const SECCIONES: Record<Cuando, { titulo: string; vacio: string }> = {
  proximos: {
    titulo: 'Próximos eventos',
    vacio: 'No hay eventos próximos anunciados por ahora.',
  },
  pasados: {
    titulo: 'Eventos pasados',
    vacio: 'Todavía no hay eventos pasados publicados.',
  },
};

/** Ciclos para el filtro: del actual hacia atras, tres años. */
export function ciclosRecientes(hoy = new Date(), anios = 3): string[] {
  const anio = hoy.getFullYear();
  const actualB = hoy.getMonth() >= 7; // agosto (7) a diciembre: ciclo B
  const lista: string[] = [];
  for (let a = anio; a > anio - anios; a--) {
    if (a !== anio || actualB) lista.push(`${a}B`);
    lista.push(`${a}A`);
  }
  return lista;
}

export function tarjetaEvento(e: EventoPublico): string {
  const portada = e.portada ? safeUrl(e.portada.url) : null;
  const href = `/eventos/${encodeURIComponent(e.slug)}`;
  return `
    <article class="evento-card">
      <div class="evento-card__media">
        ${
          portada
            ? `<img src="${escapeHtml(portada)}" alt="" loading="lazy" decoding="async" />`
            : `<span class="material-symbols-outlined evento-card__sin-portada" aria-hidden="true">event</span>`
        }
      </div>
      <div class="evento-card__cuerpo">
        <span class="chip chip--area">${ETIQUETAS_TIPO_EVENTO[e.tipo]}</span>
        <h3 class="evento-card__titulo">
          <a href="${href}" class="evento-card__enlace">${escapeHtml(e.titulo)}</a>
        </h3>
        <p class="evento-card__meta">
          <span class="material-symbols-outlined" aria-hidden="true">calendar_today</span>
          <time datetime="${escapeHtml(e.inicio)}">${formatearFecha(e.inicio)}</time>
        </p>
        ${
          e.lugar
            ? `<p class="evento-card__meta">
                 <span class="material-symbols-outlined" aria-hidden="true">location_on</span>
                 ${escapeHtml(e.lugar)}
               </p>`
            : ''
        }
      </div>
    </article>`;
}

export class EventosPublicPage {
  private filtros: Pick<FiltrosEventos, 'ciclo' | 'tipo'> = {};
  private paginas: Record<Cuando, number> = { proximos: 1, pasados: 1 };

  constructor(private container: HTMLElement) {}

  render(): void {
    fijarMetadatos(
      'Eventos · SIAE CUCEI',
      'Presentaciones finales, ferias y demo days de los proyectos modulares de Ingeniería en Informática del CUCEI.',
    );
    this.leerFiltrosDeUrl();

    const tipos = Object.entries(ETIQUETAS_TIPO_EVENTO) as [TipoEvento, string][];
    this.container.innerHTML = `
      <div class="vitrina">
        <div class="section-header">
          <h1>Eventos de proyectos modulares</h1>
          <p>Presentaciones finales, ferias y demo days de Ingeniería en Informática del CUCEI.</p>
        </div>

        <form class="filters-bar" id="filtros-eventos" role="search" aria-label="Filtrar eventos">
          <div class="form-group">
            <label class="form-label text-label-sm" for="filtro-ciclo">Ciclo</label>
            <select id="filtro-ciclo" class="form-control">
              <option value="">Todos</option>
              ${ciclosRecientes()
                .map(
                  (c) =>
                    `<option value="${c}" ${this.filtros.ciclo === c ? 'selected' : ''}>${c}</option>`,
                )
                .join('')}
            </select>
          </div>
          <div class="form-group">
            <label class="form-label text-label-sm" for="filtro-tipo">Tipo</label>
            <select id="filtro-tipo" class="form-control">
              <option value="">Todos</option>
              ${tipos
                .map(
                  ([v, l]) =>
                    `<option value="${v}" ${this.filtros.tipo === v ? 'selected' : ''}>${l}</option>`,
                )
                .join('')}
            </select>
          </div>
          <div class="form-group vitrina__filtro-accion">
            <button type="submit" class="btn btn--primary">
              <span class="material-symbols-outlined" aria-hidden="true">filter_list</span> Filtrar
            </button>
          </div>
        </form>

        ${(['proximos', 'pasados'] as Cuando[])
          .map(
            (c) => `
          <section class="vitrina__seccion" aria-labelledby="titulo-${c}">
            <h2 id="titulo-${c}" class="vitrina__subtitulo">${SECCIONES[c].titulo}</h2>
            <div id="lista-${c}"></div>
          </section>`,
          )
          .join('')}
      </div>`;

    this.container.querySelector('#filtros-eventos')!.addEventListener('submit', (e) => {
      e.preventDefault();
      const ciclo = (this.container.querySelector('#filtro-ciclo') as HTMLSelectElement).value;
      const tipo = (this.container.querySelector('#filtro-tipo') as HTMLSelectElement).value;
      this.filtros = {
        ciclo: ciclo || undefined,
        tipo: (tipo as TipoEvento) || undefined,
      };
      this.escribirFiltrosEnUrl();
      this.paginas = { proximos: 1, pasados: 1 };
      void this.cargar('proximos');
      void this.cargar('pasados');
    });

    void this.cargar('proximos');
    void this.cargar('pasados');
  }

  private leerFiltrosDeUrl(): void {
    const q = new URLSearchParams(window.location.search);
    const ciclo = q.get('ciclo');
    const tipo = q.get('tipo');
    this.filtros = {
      ciclo: ciclo && /^\d{4}[AB]$/.test(ciclo) ? ciclo : undefined,
      tipo: tipo && tipo in ETIQUETAS_TIPO_EVENTO ? (tipo as TipoEvento) : undefined,
    };
  }

  private escribirFiltrosEnUrl(): void {
    const q = new URLSearchParams();
    if (this.filtros.ciclo) q.set('ciclo', this.filtros.ciclo);
    if (this.filtros.tipo) q.set('tipo', this.filtros.tipo);
    const qs = q.toString();
    history.replaceState(null, '', `/eventos${qs ? '?' + qs : ''}`);
  }

  /** Carga una pagina de la seccion; la pagina 1 reemplaza, las demas se agregan. */
  private async cargar(cuando: Cuando): Promise<void> {
    const cont = this.container.querySelector(`#lista-${cuando}`) as HTMLElement;
    const pagina = this.paginas[cuando];
    const masBtn = cont.querySelector<HTMLButtonElement>('[data-mas]');
    if (pagina === 1) cont.innerHTML = skeletonTarjetas(3);
    else if (masBtn) {
      masBtn.disabled = true;
      masBtn.textContent = 'Cargando…';
    }

    try {
      const res = await listarEventosPublicos({ ...this.filtros, cuando, page: pagina });
      if (pagina === 1 && res.eventos.length === 0) {
        cont.innerHTML = `
          <div class="state-empty">
            <span class="material-symbols-outlined" aria-hidden="true">event_busy</span>
            <div class="state-empty__msg">${SECCIONES[cuando].vacio}</div>
          </div>`;
        return;
      }

      let grid = cont.querySelector('.eventos-grid');
      if (pagina === 1 || !grid) {
        cont.innerHTML = '<div class="eventos-grid"></div>';
        grid = cont.querySelector('.eventos-grid')!;
      }
      const previos = grid.querySelectorAll('.evento-card').length;
      grid.insertAdjacentHTML('beforeend', res.eventos.map(tarjetaEvento).join(''));
      cont.querySelector('[data-mas]')?.remove();
      // "Ver más" desaparece: el foco pasa al primer evento nuevo en vez de
      // perderse en el <body>.
      if (pagina > 1) {
        grid.querySelectorAll<HTMLElement>('.evento-card__enlace')[previos]?.focus();
      }

      if (res.pagina < res.total_paginas) {
        cont.insertAdjacentHTML(
          'beforeend',
          `<div class="vitrina__mas"><button type="button" class="btn btn--secondary" data-mas>
             Ver más eventos ${cuando === 'proximos' ? 'próximos' : 'pasados'}
           </button></div>`,
        );
        cont.querySelector('[data-mas]')!.addEventListener('click', () => {
          this.paginas[cuando]++;
          void this.cargar(cuando);
        });
      }
    } catch (err) {
      cont.innerHTML = `
        <div class="state-empty" role="alert">
          <span class="material-symbols-outlined" aria-hidden="true">cloud_off</span>
          <div class="state-empty__title">No pudimos cargar los eventos</div>
          <div class="state-empty__msg">${escapeHtml(mensajeDeError(err))}</div>
          <button type="button" class="btn btn--primary" data-reintentar>Reintentar</button>
        </div>`;
      cont.querySelector('[data-reintentar]')!.addEventListener('click', () => {
        void this.cargar(cuando);
      });
    }
  }
}
