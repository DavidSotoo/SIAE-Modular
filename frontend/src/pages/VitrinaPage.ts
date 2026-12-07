// /vitrina — portada pública de proyectos: destacados, próximos eventos y el
// buscador. Los filtros viven en la URL (?q=gestion&ciclo=2026B&page=2) para
// poder compartir una búsqueda; cada búsqueda agrega una entrada al historial
// (atrás regresa a la anterior). La búsqueda no distingue acentos ni
// mayúsculas: lo resuelve el backend.
import {
  buscarFichas,
  fichasDestacadas,
  listarEventosPublicos,
  opcionesDeFiltros,
  parametrosDeFichas,
} from '../services/vitrina.service.js';
import { mensajeDeError } from '../services/errorMessages.js';
import { fijarMetadatos } from '../components/PublicHeader.js';
import { skeletonTarjetas } from '../components/Skeleton.js';
import { tarjetaFicha } from '../components/TarjetaFicha.js';
import { tarjetaEvento } from './EventosPublicPage.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import type {
  FiltrosFichas,
  OpcionesFiltrosFichas,
  OrdenFichas,
  PaginaFichas,
} from '../types/vitrina.js';

const MAX_Q = 100;

/** Lee y sanea los filtros de la URL (cualquiera puede editarla). */
export function filtrosDeUrl(search: string): FiltrosFichas {
  const p = new URLSearchParams(search);
  const entero = (v: string | null) => (v && /^\d{1,9}$/.test(v) ? Number(v) : undefined);
  const texto = (v: string | null) => (v ? v.trim().slice(0, MAX_Q) || undefined : undefined);
  const ciclo = p.get('ciclo')?.toUpperCase();
  const evento = p.get('evento');
  const orden = p.get('orden');
  const pagina = entero(p.get('page'));
  return {
    q: texto(p.get('q')),
    ciclo: ciclo && /^\d{4}[AB]$/.test(ciclo) ? ciclo : undefined,
    area: entero(p.get('area')),
    tecnologia: entero(p.get('tecnologia')),
    mentor: texto(p.get('mentor')),
    evento: evento && /^[a-z0-9-]{1,120}$/.test(evento) ? evento : undefined,
    destacados: p.get('destacados') === 'true' || undefined,
    orden: orden === 'relevancia' || orden === 'reciente' ? (orden as OrdenFichas) : undefined,
    page: pagina && pagina > 1 ? pagina : undefined,
  };
}

type ClaveFiltro = 'q' | 'ciclo' | 'area' | 'tecnologia' | 'mentor' | 'evento' | 'destacados';

export class VitrinaPage {
  private filtros: FiltrosFichas = {};
  private opciones: OpcionesFiltrosFichas = { areas: [], tecnologias: [], ciclos: [] };

  constructor(private container: HTMLElement) {}

  render(): void {
    fijarMetadatos(
      'Vitrina de proyectos · SIAE CUCEI',
      'Proyectos modulares de Ingeniería en Informática del CUCEI: busca por tema, ciclo, área, tecnología o mentor.',
    );
    this.filtros = filtrosDeUrl(window.location.search);

    this.container.innerHTML = `
      <div class="vitrina">
        <div class="section-header vitrina__hero">
          <h1>Vitrina de proyectos modulares</h1>
          <p>Lo que construyen los equipos de Ingeniería en Informática del CUCEI, con el visto bueno de su mentor.</p>
        </div>

        <section class="vitrina__seccion" aria-labelledby="titulo-destacados" id="seccion-destacados">
          <h2 id="titulo-destacados" class="vitrina__subtitulo">Proyectos destacados</h2>
          <div id="lista-destacados">${skeletonTarjetas(3)}</div>
        </section>

        <section class="vitrina__seccion" aria-labelledby="titulo-proximos">
          <div class="vitrina__subtitulo-fila">
            <h2 id="titulo-proximos" class="vitrina__subtitulo">Próximos eventos</h2>
            <a href="/eventos">Ver todos los eventos</a>
          </div>
          <div id="lista-proximos">${skeletonTarjetas(3)}</div>
        </section>

        <section class="vitrina__seccion" aria-labelledby="titulo-buscador">
          <h2 id="titulo-buscador" class="vitrina__subtitulo">Buscar proyectos</h2>
          <form class="buscador" id="buscador" role="search" aria-label="Buscar proyectos">
            ${this.formulario()}
          </form>
          <div id="resultados" aria-live="polite"></div>
        </section>
      </div>`;

    this.conectarFormulario();
    void this.cargarDestacados();
    void this.cargarProximos();
    void this.cargarOpciones();
    void this.cargarResultados();
  }

  // ─── Formulario ──────────────────────────────────────────────────────────

  private formulario(): string {
    const f = this.filtros;
    const opcion = (valor: string, texto: string, sel: boolean) =>
      `<option value="${escapeHtml(valor)}" ${sel ? 'selected' : ''}>${escapeHtml(texto)}</option>`;
    const ciclos = [...new Set([...this.opciones.ciclos, ...(f.ciclo ? [f.ciclo] : [])])];
    return `
      <div class="buscador__principal">
        <div class="form-group buscador__q">
          <label class="form-label" for="f-q">Buscar por nombre, tema o problema</label>
          <input id="f-q" name="q" type="search" class="form-control" maxlength="${MAX_Q}"
                 value="${escapeHtml(f.q ?? '')}" placeholder="Ej. gestión de inventarios" />
        </div>
        <button type="submit" class="btn btn--primary buscador__enviar">
          <span class="material-symbols-outlined" aria-hidden="true">search</span> Buscar
        </button>
      </div>
      <div class="buscador__filtros">
        <div class="form-group">
          <label class="form-label text-label-sm" for="f-ciclo">Ciclo</label>
          <select id="f-ciclo" name="ciclo" class="form-control">
            <option value="">Todos</option>
            ${ciclos.map((c) => opcion(c, c, f.ciclo === c)).join('')}
          </select>
        </div>
        <div class="form-group">
          <label class="form-label text-label-sm" for="f-area">Área</label>
          <select id="f-area" name="area" class="form-control">
            <option value="">Todas</option>
            ${this.opciones.areas.map((a) => opcion(String(a.id), a.nombre, f.area === a.id)).join('')}
          </select>
        </div>
        <div class="form-group">
          <label class="form-label text-label-sm" for="f-tecnologia">Tecnología</label>
          <select id="f-tecnologia" name="tecnologia" class="form-control">
            <option value="">Todas</option>
            ${this.opciones.tecnologias
              .map((t) => opcion(String(t.id), t.nombre, f.tecnologia === t.id))
              .join('')}
          </select>
        </div>
        <div class="form-group">
          <label class="form-label text-label-sm" for="f-mentor">Mentor</label>
          <input id="f-mentor" name="mentor" class="form-control" maxlength="${MAX_Q}"
                 value="${escapeHtml(f.mentor ?? '')}" />
        </div>
        <div class="form-group">
          <label class="form-label text-label-sm" for="f-orden">Ordenar por</label>
          <select id="f-orden" name="orden" class="form-control">
            ${opcion('', 'Automático', !f.orden)}
            ${opcion('relevancia', 'Relevancia', f.orden === 'relevancia')}
            ${opcion('reciente', 'Más recientes', f.orden === 'reciente')}
          </select>
        </div>
        <div class="form-group buscador__check">
          <input id="f-destacados" name="destacados" type="checkbox" ${f.destacados ? 'checked' : ''} />
          <label for="f-destacados">Solo destacados</label>
        </div>
      </div>`;
  }

  private conectarFormulario(): void {
    const form = this.container.querySelector('#buscador') as HTMLFormElement;
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const val = (id: string) =>
        (form.querySelector(`#${id}`) as HTMLInputElement | HTMLSelectElement).value.trim();
      const entero = (v: string) => (v ? Number(v) : undefined);
      this.aplicar({
        q: val('f-q') || undefined,
        ciclo: val('f-ciclo') || undefined,
        area: entero(val('f-area')),
        tecnologia: entero(val('f-tecnologia')),
        mentor: val('f-mentor') || undefined,
        // El filtro de evento solo llega por enlace (desde un evento); se conserva.
        evento: this.filtros.evento,
        destacados: (form.querySelector('#f-destacados') as HTMLInputElement).checked || undefined,
        orden: (val('f-orden') as OrdenFichas) || undefined,
      });
    });
  }

  /** Nuevos filtros: a la URL (con historial) y a recargar desde la página 1. */
  private aplicar(filtros: FiltrosFichas, enfocarResultados = false): void {
    this.filtros = filtros;
    const qs = parametrosDeFichas(filtros).toString();
    history.pushState(null, '', `/vitrina${qs ? '?' + qs : ''}`);
    void this.cargarResultados(enfocarResultados);
  }

  private async cargarOpciones(): Promise<void> {
    try {
      this.opciones = await opcionesDeFiltros();
    } catch {
      return; // Sin opciones el buscador sigue sirviendo con texto libre.
    }
    const form = this.container.querySelector('#buscador') as HTMLFormElement;
    // Conserva lo que ya se escribió antes de que llegaran las opciones.
    const q = (form.querySelector('#f-q') as HTMLInputElement).value;
    const mentor = (form.querySelector('#f-mentor') as HTMLInputElement).value;
    const enfocado = document.activeElement?.id;
    form.innerHTML = this.formulario();
    (form.querySelector('#f-q') as HTMLInputElement).value = q;
    (form.querySelector('#f-mentor') as HTMLInputElement).value = mentor;
    if (enfocado) form.querySelector<HTMLElement>(`#${enfocado}`)?.focus();
  }

  // ─── Resultados ──────────────────────────────────────────────────────────

  private async cargarResultados(enfocar = false): Promise<void> {
    const cont = this.container.querySelector('#resultados') as HTMLElement;
    cont.innerHTML = skeletonTarjetas(3);
    let pagina: PaginaFichas;
    try {
      pagina = await buscarFichas(this.filtros);
    } catch (err) {
      cont.innerHTML = `
        <div class="state-empty" role="alert">
          <span class="material-symbols-outlined" aria-hidden="true">cloud_off</span>
          <div class="state-empty__title">No pudimos cargar los proyectos</div>
          <div class="state-empty__msg">${escapeHtml(mensajeDeError(err))}</div>
          <button type="button" class="btn btn--primary" data-reintentar>Reintentar</button>
        </div>`;
      cont.querySelector('[data-reintentar]')!.addEventListener('click', () => {
        void this.cargarResultados();
      });
      return;
    }

    if (pagina.total === 0) {
      this.renderVacio(cont);
      return;
    }

    const desde = (pagina.pagina - 1) * pagina.por_pagina + 1;
    const hasta = desde + pagina.fichas.length - 1;
    cont.innerHTML = `
      <p class="buscador__conteo" id="conteo-resultados" tabindex="-1">
        ${pagina.total === 1 ? '1 proyecto encontrado' : `${pagina.total} proyectos encontrados`}
        ${pagina.total_paginas > 1 ? `<span class="text-muted">(mostrando ${desde}–${hasta})</span>` : ''}
      </p>
      ${this.filtrosActivos()}
      <div class="fichas-grid">${pagina.fichas.map((f) => tarjetaFicha(f)).join('')}</div>
      ${this.paginacion(pagina)}`;
    this.conectarQuitarFiltros(cont);
    cont
      .querySelectorAll<HTMLButtonElement>('[data-pagina]')
      .forEach((b) =>
        b.addEventListener('click', () =>
          this.aplicar({ ...this.filtros, page: Number(b.dataset.pagina) }, true),
        ),
      );
    if (enfocar) cont.querySelector<HTMLElement>('#conteo-resultados')?.focus();
  }

  private paginacion(p: PaginaFichas): string {
    if (p.total_paginas <= 1) return '';
    const boton = (n: number, texto: string, icono: string, deshabilitado: boolean) =>
      `<button type="button" class="btn btn--secondary btn--sm" ${
        deshabilitado ? 'disabled' : `data-pagina="${n}"`
      }><span class="material-symbols-outlined" aria-hidden="true">${icono}</span> ${texto}</button>`;
    return `
      <nav class="paginacion" aria-label="Páginas de resultados">
        ${boton(p.pagina - 1, 'Anterior', 'chevron_left', p.pagina <= 1)}
        <span class="paginacion__actual" aria-current="page">Página ${p.pagina} de ${p.total_paginas}</span>
        ${boton(p.pagina + 1, 'Siguiente', 'chevron_right', p.pagina >= p.total_paginas)}
      </nav>`;
  }

  /** Etiquetas legibles de los filtros puestos, con su botón para quitarlos. */
  private etiquetasActivas(): { clave: ClaveFiltro; texto: string }[] {
    const f = this.filtros;
    const nombre = (lista: { id: number; nombre: string }[], id?: number) =>
      lista.find((x) => x.id === id)?.nombre ?? String(id);
    const lista: { clave: ClaveFiltro; texto: string }[] = [];
    if (f.q) lista.push({ clave: 'q', texto: `Texto: “${f.q}”` });
    if (f.ciclo) lista.push({ clave: 'ciclo', texto: `Ciclo ${f.ciclo}` });
    if (f.area)
      lista.push({ clave: 'area', texto: `Área: ${nombre(this.opciones.areas, f.area)}` });
    if (f.tecnologia) {
      lista.push({
        clave: 'tecnologia',
        texto: `Tecnología: ${nombre(this.opciones.tecnologias, f.tecnologia)}`,
      });
    }
    if (f.mentor) lista.push({ clave: 'mentor', texto: `Mentor: ${f.mentor}` });
    if (f.evento) lista.push({ clave: 'evento', texto: `Evento: ${f.evento}` });
    if (f.destacados) lista.push({ clave: 'destacados', texto: 'Solo destacados' });
    return lista;
  }

  private filtrosActivos(): string {
    const activas = this.etiquetasActivas();
    if (activas.length === 0) return '';
    return `
      <ul class="filtros-activos" aria-label="Filtros aplicados">
        ${activas
          .map(
            (a) => `<li><button type="button" class="chip chip--quitar" data-quitar="${a.clave}">
               ${escapeHtml(a.texto)}
               <span class="material-symbols-outlined" aria-hidden="true">close</span>
               <span class="sr-only">(quitar filtro)</span>
             </button></li>`,
          )
          .join('')}
      </ul>`;
  }

  private renderVacio(cont: HTMLElement): void {
    const activas = this.etiquetasActivas();
    cont.innerHTML = `
      <div class="state-empty">
        <span class="material-symbols-outlined" aria-hidden="true">search_off</span>
        <div class="state-empty__title">No encontramos proyectos</div>
        <div class="state-empty__msg">${
          activas.length > 0
            ? 'Ningún proyecto publicado cumple con todos los filtros. Prueba quitando alguno:'
            : 'Todavía no hay proyectos publicados en la vitrina.'
        }</div>
        ${this.filtrosActivos()}
        ${
          activas.length > 1
            ? '<button type="button" class="btn btn--secondary" data-quitar-todos>Quitar todos los filtros</button>'
            : ''
        }
      </div>`;
    this.conectarQuitarFiltros(cont);
  }

  private conectarQuitarFiltros(cont: HTMLElement): void {
    cont.querySelectorAll<HTMLButtonElement>('[data-quitar]').forEach((b) =>
      b.addEventListener('click', () => {
        const clave = b.dataset.quitar as ClaveFiltro;
        const siguiente: FiltrosFichas = { ...this.filtros, page: undefined };
        delete siguiente[clave];
        this.sincronizarFormulario(siguiente);
        this.aplicar(siguiente, true);
      }),
    );
    cont.querySelector('[data-quitar-todos]')?.addEventListener('click', () => {
      const siguiente: FiltrosFichas = { orden: this.filtros.orden };
      this.sincronizarFormulario(siguiente);
      this.aplicar(siguiente, true);
    });
  }

  private sincronizarFormulario(f: FiltrosFichas): void {
    const form = this.container.querySelector('#buscador') as HTMLFormElement;
    const poner = (id: string, v: string) =>
      ((form.querySelector(`#${id}`) as HTMLInputElement | HTMLSelectElement).value = v);
    poner('f-q', f.q ?? '');
    poner('f-ciclo', f.ciclo ?? '');
    poner('f-area', f.area ? String(f.area) : '');
    poner('f-tecnologia', f.tecnologia ? String(f.tecnologia) : '');
    poner('f-mentor', f.mentor ?? '');
    (form.querySelector('#f-destacados') as HTMLInputElement).checked = Boolean(f.destacados);
  }

  // ─── Destacados y próximos eventos ───────────────────────────────────────

  private async cargarDestacados(): Promise<void> {
    const cont = this.container.querySelector('#lista-destacados') as HTMLElement;
    try {
      const fichas = await fichasDestacadas();
      if (fichas.length === 0) {
        // Sin destacados la sección sobra: el buscador ya lista todo.
        this.container.querySelector('#seccion-destacados')?.remove();
        return;
      }
      cont.innerHTML = `<div class="fichas-grid">${fichas.map((f) => tarjetaFicha(f)).join('')}</div>`;
    } catch (err) {
      cont.innerHTML = `<p class="text-muted" role="alert">No pudimos cargar los destacados: ${escapeHtml(mensajeDeError(err))}</p>`;
    }
  }

  private async cargarProximos(): Promise<void> {
    const cont = this.container.querySelector('#lista-proximos') as HTMLElement;
    try {
      const res = await listarEventosPublicos({ cuando: 'proximos' });
      if (res.eventos.length === 0) {
        cont.innerHTML = `
          <div class="state-empty state-empty--compacto">
            <span class="material-symbols-outlined" aria-hidden="true">event_busy</span>
            <div class="state-empty__msg">No hay eventos próximos anunciados por ahora.</div>
          </div>`;
        return;
      }
      cont.innerHTML = `<div class="eventos-grid">${res.eventos.slice(0, 3).map(tarjetaEvento).join('')}</div>`;
    } catch (err) {
      cont.innerHTML = `<p class="text-muted" role="alert">No pudimos cargar los eventos: ${escapeHtml(mensajeDeError(err))}</p>`;
    }
  }
}
