// #/admin/eventos — la coordinacion crea, edita, publica y archiva eventos,
// sube sus fotos (directo al almacenamiento, con barra de progreso y texto
// alternativo obligatorio por foto) y arma su agenda de proyectos (Fase 2).
import {
  actualizarEvento,
  archivarEvento,
  eliminarEvento,
  asignarAgenda,
  crearEvento,
  listarEventosAdmin,
  listarFichasAdmin,
  moderarFoto,
  obtenerEventoAdmin,
  publicarEvento,
  subirFoto,
} from '../services/vitrina.service.js';
import { mensajeDeError } from '../services/errorMessages.js';
import { Modal } from '../components/Modal.js';
import { showToast } from '../components/Toast.js';
import { skeletonTabla, skeletonTarjetas } from '../components/Skeleton.js';
import { escapeHtml, safeUrl } from '../utils/escapeHtml.js';
import {
  ETIQUETA_ZONA,
  aDatetimeLocal,
  desdeDatetimeLocal,
  formatearFecha,
} from '../utils/fechas.js';
import { bloquearHastaValido, validarCampo, type Validador } from '../utils/validacion.js';
import { ErrorImagen, procesarImagen, TIPOS_ACEPTADOS } from '../utils/imagen.js';
import {
  ETIQUETAS_ESTADO_EVENTO,
  ETIQUETAS_ESTADO_MEDIA,
  ETIQUETAS_TIPO_EVENTO,
  type DetalleEventoAdmin,
  type EntradaAgenda,
  type EntradaEvento,
  type EstadoEvento,
  type EstadoMedia,
  type EventoAdmin,
  type FichaCoordinacion,
  type TipoEvento,
} from '../types/vitrina.js';

export const MAX_FOTOS_POR_EVENTO = 40;
const MAX_ALT = 300;

const CLASE_BADGE_EVENTO: Record<EstadoEvento, string> = {
  borrador: 'badge--borrador',
  publicado: 'badge--aceptada',
  archivado: 'badge--cancelada',
};

export const CLASE_BADGE_MEDIA: Record<EstadoMedia, string> = {
  pendiente: 'badge--pendiente',
  aprobada: 'badge--aceptada',
  rechazada: 'badge--rechazada',
  retirada: 'badge--cancelada',
};

// ─── Validadores del formulario ────────────────────────────────────────────

const tituloValido: Validador = (v) => {
  const t = v.trim();
  if (t.length < 3) return 'Escribe un título de al menos 3 caracteres.';
  if (t.length > 200) return 'El título no puede pasar de 200 caracteres.';
  return null;
};

const cicloValido: Validador = (v) =>
  /^\d{4}[AB]$/.test(v.trim().toUpperCase()) ? null : 'Usa el formato 2026A o 2026B.';

/**
 * Años que acepta el formulario: del año pasado a dos años adelante. Sin
 * min/max, el selector deja escribir años de 5 o 6 dígitos. Al editar un
 * evento con fechas fuera de ese rango, el rango se abre hasta ellas para no
 * impedir que se guarde un cambio de título.
 */
interface RangoFechas {
  min: string;
  max: string;
  minAnio: number;
  maxAnio: number;
}

export function rangoFechas(ev: EventoAdmin | null, hoy = new Date()): RangoFechas {
  const anio = hoy.getFullYear();
  const propios = ev
    ? [aDatetimeLocal(ev.inicio), aDatetimeLocal(ev.fin)].map((f) => Number(f.slice(0, 4)))
    : [];
  const minAnio = Math.min(anio - 1, ...propios);
  const maxAnio = Math.max(anio + 2, ...propios);
  return { min: `${minAnio}-01-01T00:00`, max: `${maxAnio}-12-31T23:59`, minAnio, maxAnio };
}

export function fechaEnRango(valor: string, rango: RangoFechas): string | null {
  if (!valor) return 'Elige fecha y hora.';
  const m = /^(\d+)-/.exec(valor);
  const anio = m ? Number(m[1]) : NaN;
  if (!m || m[1].length !== 4 || anio < rango.minAnio || anio > rango.maxAnio) {
    return `Elige una fecha entre ${rango.minAnio} y ${rango.maxAnio}.`;
  }
  return null;
}

/** Ciclo que corresponde a hoy (enero-julio: A; agosto-diciembre: B). */
function cicloActual(hoy = new Date()): string {
  return `${hoy.getFullYear()}${hoy.getMonth() >= 7 ? 'B' : 'A'}`;
}

interface FotoEnCola {
  id: number;
  archivo: File;
  vista: string;
  alt: string;
  credito: string;
  estado: 'lista' | 'subiendo' | 'subida' | 'error';
  progreso: number;
  error?: string;
}

export class AdminEventosPage {
  private eventos: EventoAdmin[] = [];
  /** Los archivados se ocultan por defecto: son historia, no trabajo pendiente. */
  private mostrarArchivados = false;
  private detalle: DetalleEventoAdmin | null = null;
  private cola: FotoEnCola[] = [];
  private siguienteId = 1;
  private subiendo = false;

  constructor(private container: HTMLElement) {}

  render(): void {
    this.container.innerHTML = `
      <div class="section-header section-header--con-accion">
        <div>
          <h1>Eventos</h1>
          <p>Eventos públicos de la vitrina: presentaciones finales, ferias y demo days.</p>
        </div>
        <button type="button" class="btn btn--primary" id="btn-nuevo-evento">
          <span class="material-symbols-outlined" aria-hidden="true">add</span> Nuevo evento
        </button>
      </div>
      <div class="info-box">
        <span class="material-symbols-outlined" aria-hidden="true">info</span>
        <div>
          Un evento <strong>publicado</strong> aparece en <a href="/eventos">el sitio público</a>; cuando ya
          ocurrió se lista solo en “Pasados”, no hace falta archivarlo.
          <strong>Archivar oculta el evento del sitio público</strong> y no se puede deshacer.
          Un evento que <strong>nunca se publicó</strong> se puede eliminar.
        </div>
      </div>
      <div class="filtro-archivados">
        <label for="chk-archivados">
          <input type="checkbox" id="chk-archivados" /> Mostrar archivados
        </label>
      </div>
      <div id="tabla-eventos"></div>
      <section id="panel-fotos" class="panel-fotos" aria-live="polite" hidden></section>`;

    this.container
      .querySelector('#btn-nuevo-evento')!
      .addEventListener('click', () => this.abrirFormulario(null));
    const chk = this.container.querySelector<HTMLInputElement>('#chk-archivados')!;
    chk.addEventListener('change', () => {
      this.mostrarArchivados = chk.checked;
      this.pintarTabla();
    });
    void this.cargarTabla();
  }

  // ─── Tabla ───────────────────────────────────────────────────────────────

  private async cargarTabla(): Promise<void> {
    const cont = this.container.querySelector('#tabla-eventos') as HTMLElement;
    if (this.eventos.length === 0) cont.innerHTML = skeletonTabla(3, 6);
    try {
      this.eventos = await listarEventosAdmin();
    } catch (err) {
      cont.innerHTML = this.estadoError(mensajeDeError(err));
      cont.querySelector('[data-reintentar]')!.addEventListener('click', () => {
        void this.cargarTabla();
      });
      return;
    }
    this.pintarTabla();
  }

  /** Pinta la tabla con lo ya cargado, aplicando el filtro de archivados. */
  private pintarTabla(): void {
    const cont = this.container.querySelector('#tabla-eventos') as HTMLElement;
    const visibles = this.mostrarArchivados
      ? this.eventos
      : this.eventos.filter((e) => e.estado !== 'archivado');
    const ocultos = this.eventos.length - visibles.length;

    if (this.eventos.length === 0) {
      cont.innerHTML = `
        <div class="state-empty">
          <span class="material-symbols-outlined" aria-hidden="true">event</span>
          <div class="state-empty__title">Aún no hay eventos</div>
          <div class="state-empty__msg">Crea el primero con “Nuevo evento”.</div>
        </div>`;
      return;
    }

    if (visibles.length === 0) {
      cont.innerHTML = `
        <div class="state-empty">
          <span class="material-symbols-outlined" aria-hidden="true">inventory_2</span>
          <div class="state-empty__title">No hay eventos activos</div>
          <div class="state-empty__msg">Hay ${ocultos} ${ocultos === 1 ? 'evento archivado' : 'eventos archivados'}; marca “Mostrar archivados” para verlos.</div>
        </div>`;
      return;
    }

    cont.innerHTML = `
      ${ocultos > 0 ? `<p class="text-muted filtro-archivados__nota">${ocultos} ${ocultos === 1 ? 'evento archivado oculto' : 'eventos archivados ocultos'}.</p>` : ''}
      <div class="table-wrap" tabindex="0" role="region" aria-labelledby="caption-eventos">
        <table class="table">
          <caption id="caption-eventos" class="sr-only">Eventos de la vitrina, del más reciente al más antiguo</caption>
          <thead>
            <tr>
              <th scope="col">Evento</th>
              <th scope="col">Tipo</th>
              <th scope="col">Ciclo</th>
              <th scope="col">Fecha</th>
              <th scope="col">Estado</th>
              <th scope="col">Fotos</th>
              <th scope="col"><span class="sr-only">Acciones</span></th>
            </tr>
          </thead>
          <tbody>
            ${visibles.map((e) => this.fila(e)).join('')}
          </tbody>
        </table>
      </div>`;

    cont.querySelectorAll<HTMLButtonElement>('[data-accion]').forEach((btn) => {
      const id = Number(btn.dataset.id);
      const ev = this.eventos.find((x) => x.id_evento === id)!;
      btn.addEventListener('click', () => {
        const accion = btn.dataset.accion;
        if (accion === 'editar') this.abrirFormulario(ev);
        else if (accion === 'fotos') void this.abrirFotos(id);
        else if (accion === 'agenda') void this.abrirAgenda(ev);
        else if (accion === 'publicar') void this.publicar(ev, btn);
        else if (accion === 'archivar') this.confirmarArchivo(ev);
        else if (accion === 'eliminar') this.confirmarEliminacion(ev);
      });
    });
  }

  private fila(e: EventoAdmin): string {
    const titulo =
      e.estado === 'publicado'
        ? `<a href="/eventos/${encodeURIComponent(e.slug)}">${escapeHtml(e.titulo)}</a>`
        : escapeHtml(e.titulo);
    const nombre = escapeHtml(e.titulo);
    const boton = (accion: string, texto: string, icono: string, clase = 'btn--ghost') =>
      `<button type="button" class="btn ${clase} btn--sm" data-accion="${accion}" data-id="${e.id_evento}">
         <span class="material-symbols-outlined" aria-hidden="true">${icono}</span>
         ${texto}<span class="sr-only"> ${nombre}</span>
       </button>`;
    const archivado = e.estado === 'archivado';
    return `
      <tr>
        <td>${titulo}</td>
        <td>${ETIQUETAS_TIPO_EVENTO[e.tipo]}</td>
        <td>${escapeHtml(e.ciclo)}</td>
        <td>${formatearFecha(e.inicio)}</td>
        <td><span class="badge ${CLASE_BADGE_EVENTO[e.estado]}">${ETIQUETAS_ESTADO_EVENTO[e.estado]}</span></td>
        <td>${e.fotos_aprobadas ?? 0}${e.fotos_pendientes ? ` <span class="text-muted">(+${e.fotos_pendientes} pend.)</span>` : ''}</td>
        <td class="tabla-acciones">
          ${archivado ? '' : boton('editar', 'Editar', 'edit')}
          ${archivado ? '' : boton('fotos', 'Fotos', 'photo_library')}
          ${archivado ? '' : boton('agenda', 'Agenda', 'view_agenda')}
          ${e.estado === 'borrador' ? boton('publicar', 'Publicar', 'public', 'btn--secondary') : ''}
          ${archivado ? '' : boton('archivar', 'Archivar', 'archive')}
          ${this.eliminable(e) ? boton('eliminar', 'Eliminar', 'delete', 'btn--ghost btn--peligro') : ''}
        </td>
      </tr>`;
  }

  /**
   * Solo los que nunca se publicaron. El backend vuelve a comprobarlo (estado
   * actual y auditoría) y responde 409 si no; esto solo evita ofrecer un
   * botón que fallaría. Si el campo no llega, no se ofrece.
   */
  private eliminable(e: EventoAdmin): boolean {
    return e.estado !== 'publicado' && e.publicado_alguna_vez === false;
  }

  private estadoError(mensaje: string): string {
    return `
      <div class="state-empty" role="alert">
        <span class="material-symbols-outlined" aria-hidden="true">error</span>
        <div class="state-empty__title">No se pudo cargar</div>
        <div class="state-empty__msg">${escapeHtml(mensaje)}</div>
        <button type="button" class="btn btn--primary" data-reintentar>Reintentar</button>
      </div>`;
  }

  // ─── Crear / editar ──────────────────────────────────────────────────────

  private abrirFormulario(ev: EventoAdmin | null): void {
    const tipos = Object.entries(ETIQUETAS_TIPO_EVENTO) as [TipoEvento, string][];
    const v = (s: string | null | undefined) => escapeHtml(s ?? '');
    const rango = rangoFechas(ev);
    const campoError = (id: string) => `<span class="form-error hidden" id="${id}-error"></span>`;

    const modal = new Modal({
      id: 'modal-evento',
      title: ev ? 'Editar evento' : 'Nuevo evento',
      confirmLabel: ev ? 'Guardar cambios' : 'Crear borrador',
      contentHtml: `
        <form id="form-evento" class="form-evento" novalidate>
          <div class="form-group">
            <label class="form-label" for="ev-titulo">Título</label>
            <input id="ev-titulo" class="form-control" maxlength="200" required value="${v(ev?.titulo)}" />
            ${campoError('ev-titulo')}
          </div>
          <div class="form-evento__fila">
            <div class="form-group">
              <label class="form-label" for="ev-tipo">Tipo</label>
              <select id="ev-tipo" class="form-control">
                ${tipos.map(([val, l]) => `<option value="${val}" ${ev?.tipo === val ? 'selected' : ''}>${l}</option>`).join('')}
              </select>
            </div>
            <div class="form-group">
              <label class="form-label" for="ev-ciclo">Ciclo</label>
              <input id="ev-ciclo" class="form-control" maxlength="5" placeholder="2026B" required
                     value="${v(ev?.ciclo ?? cicloActual())}" aria-describedby="ev-ciclo-error" />
              ${campoError('ev-ciclo')}
            </div>
          </div>
          <div class="form-evento__fila form-evento__fila--fechas">
            <div class="form-group">
              <label class="form-label" for="ev-inicio">Inicio <span class="form-label__zona">(${ETIQUETA_ZONA})</span></label>
              <input id="ev-inicio" type="datetime-local" class="form-control" required
                     min="${rango.min}" max="${rango.max}"
                     value="${ev ? aDatetimeLocal(ev.inicio) : ''}" />
              ${campoError('ev-inicio')}
            </div>
            <div class="form-group">
              <label class="form-label" for="ev-fin">Fin <span class="form-label__zona">(${ETIQUETA_ZONA})</span></label>
              <input id="ev-fin" type="datetime-local" class="form-control" required
                     min="${rango.min}" max="${rango.max}"
                     value="${ev ? aDatetimeLocal(ev.fin) : ''}" />
              ${campoError('ev-fin')}
            </div>
          </div>
          <div class="form-group">
            <label class="form-label" for="ev-lugar">Lugar <span class="text-muted">(opcional)</span></label>
            <input id="ev-lugar" class="form-control" maxlength="300" value="${v(ev?.lugar)}" />
          </div>
          <div class="form-group">
            <label class="form-label" for="ev-descripcion">Descripción <span class="text-muted">(opcional)</span></label>
            <textarea id="ev-descripcion" class="form-control" rows="4" maxlength="5000">${v(ev?.descripcion)}</textarea>
          </div>
          ${
            ev?.estado === 'publicado'
              ? '<p class="form-hint">El enlace público del evento no cambia aunque edites el título.</p>'
              : ''
          }
        </form>`,
      onConfirm: async (m) => {
        const datos = this.leerFormulario(m.bodyEl);
        if (!datos) return;
        m.setLoading(true);
        try {
          if (ev) await actualizarEvento(ev.id_evento, datos);
          else await crearEvento(datos);
          m.close();
          m.destroy();
          showToast(ev ? 'Evento actualizado.' : 'Evento creado como borrador.', {
            type: 'success',
          });
          await this.cargarTabla();
          if (ev && this.detalle?.evento.id_evento === ev.id_evento) {
            await this.abrirFotos(ev.id_evento);
          }
        } catch (err) {
          m.setLoading(false);
          showToast(mensajeDeError(err), { type: 'error' });
        }
      },
    });

    const cuerpo = modal.bodyEl;
    const input = (id: string) => cuerpo.querySelector(`#${id}`) as HTMLInputElement;
    const error = (id: string) => cuerpo.querySelector(`#${id}-error`) as HTMLElement;
    const inicioValido: Validador = (valor) => fechaEnRango(valor, rango);
    const finValido: Validador = (valor) => {
      const fuera = fechaEnRango(valor, rango);
      if (fuera) return fuera;
      const inicio = input('ev-inicio').value;
      if (inicio && new Date(valor) < new Date(inicio)) {
        return 'El fin no puede ser antes del inicio.';
      }
      return null;
    };
    const campos = [
      validarCampo({
        input: input('ev-titulo'),
        errorEl: error('ev-titulo'),
        validar: tituloValido,
      }),
      validarCampo({ input: input('ev-ciclo'), errorEl: error('ev-ciclo'), validar: cicloValido }),
      validarCampo({
        input: input('ev-inicio'),
        errorEl: error('ev-inicio'),
        validar: inicioValido,
      }),
      validarCampo({ input: input('ev-fin'), errorEl: error('ev-fin'), validar: finValido }),
    ];
    const revisar = bloquearHastaValido(modal.confirmBtn, campos);
    cuerpo.querySelectorAll('input, textarea, select').forEach((el) => {
      el.addEventListener('input', revisar);
      el.addEventListener('change', revisar);
    });
    cuerpo.querySelector('#form-evento')!.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!modal.confirmBtn.disabled) modal.confirmBtn.click();
    });
    modal.open();
  }

  private leerFormulario(cuerpo: HTMLElement): EntradaEvento | null {
    const val = (id: string) =>
      (cuerpo.querySelector(`#${id}`) as HTMLInputElement | HTMLTextAreaElement).value;
    const inicio = val('ev-inicio');
    const fin = val('ev-fin');
    if (!inicio || !fin) return null;
    return {
      titulo: val('ev-titulo').trim(),
      tipo: val('ev-tipo') as TipoEvento,
      ciclo: val('ev-ciclo').trim().toUpperCase(),
      inicio: desdeDatetimeLocal(inicio),
      fin: desdeDatetimeLocal(fin),
      lugar: val('ev-lugar').trim() || null,
      descripcion: val('ev-descripcion').trim() || null,
    };
  }

  // ─── Publicar / archivar ─────────────────────────────────────────────────

  private async publicar(ev: EventoAdmin, btn: HTMLButtonElement): Promise<void> {
    btn.disabled = true;
    try {
      await publicarEvento(ev.id_evento);
      showToast(`“${escapeHtml(ev.titulo)}” ya está en el sitio público.`, { type: 'success' });
      await this.cargarTabla();
    } catch (err) {
      btn.disabled = false;
      showToast(mensajeDeError(err), { type: 'error' });
    }
  }

  private confirmarArchivo(ev: EventoAdmin): void {
    const modal = new Modal({
      id: 'modal-archivar',
      title: 'Archivar evento',
      confirmLabel: 'Archivar',
      confirmClass: 'btn--danger',
      contentHtml: `
        <p><strong>Archivar oculta el evento del sitio público</strong>, junto con su galería.
        No se borra nada, pero en esta versión no se puede deshacer.</p>
        <p>Si el evento solo ya pasó, no hace falta archivarlo: sigue visible en “Eventos pasados”.</p>
        <p>¿Archivar <strong>${escapeHtml(ev.titulo)}</strong>?</p>`,
      onConfirm: async (m) => {
        m.setLoading(true);
        try {
          await archivarEvento(ev.id_evento);
          m.close();
          m.destroy();
          showToast('Evento archivado.', { type: 'success' });
          if (this.detalle?.evento.id_evento === ev.id_evento) this.cerrarFotos();
          await this.cargarTabla();
        } catch (err) {
          m.setLoading(false);
          showToast(mensajeDeError(err), { type: 'error' });
        }
      },
    });
    modal.open();
  }

  private confirmarEliminacion(ev: EventoAdmin): void {
    const fotos = ev.fotos_activas ?? 0;
    const modal = new Modal({
      id: 'modal-eliminar-evento',
      title: 'Eliminar evento',
      confirmLabel: 'Eliminar definitivamente',
      confirmClass: 'btn--danger',
      contentHtml: `
        <p>Este evento <strong>nunca se publicó</strong>, así que se puede eliminar.
        Se borran el evento, su agenda${fotos ? ` y sus ${fotos} ${fotos === 1 ? 'foto' : 'fotos'}` : ' y sus fotos'}.
        <strong>No se puede deshacer.</strong></p>
        <p>Queda constancia en el historial de auditoría.</p>
        <p>¿Eliminar <strong>${escapeHtml(ev.titulo)}</strong>?</p>`,
      onConfirm: async (m) => {
        m.setLoading(true);
        try {
          await eliminarEvento(ev.id_evento);
          m.close();
          m.destroy();
          showToast('Evento eliminado.', { type: 'success' });
          if (this.detalle?.evento.id_evento === ev.id_evento) this.cerrarFotos();
          await this.cargarTabla();
        } catch (err) {
          m.setLoading(false);
          showToast(mensajeDeError(err), { type: 'error' });
        }
      },
    });
    modal.open();
  }

  // ─── Fotos del evento ────────────────────────────────────────────────────

  private panel(): HTMLElement {
    return this.container.querySelector('#panel-fotos') as HTMLElement;
  }

  private cerrarFotos(): void {
    this.cola.forEach((f) => URL.revokeObjectURL(f.vista));
    this.cola = [];
    this.detalle = null;
    this.panel().hidden = true;
    this.panel().innerHTML = '';
  }

  private async abrirFotos(idEvento: number): Promise<void> {
    const panel = this.panel();
    panel.hidden = false;
    if (this.detalle?.evento.id_evento !== idEvento) {
      this.cola.forEach((f) => URL.revokeObjectURL(f.vista));
      this.cola = [];
      panel.innerHTML = skeletonTarjetas(3);
    }
    try {
      this.detalle = await obtenerEventoAdmin(idEvento);
    } catch (err) {
      panel.innerHTML = this.estadoError(mensajeDeError(err));
      panel.querySelector('[data-reintentar]')!.addEventListener('click', () => {
        void this.abrirFotos(idEvento);
      });
      return;
    }
    this.renderPanel();
    panel.querySelector<HTMLElement>('#titulo-panel-fotos')?.focus();
  }

  private fotosActivas(): number {
    return this.detalle!.media.filter((m) => m.estado !== 'rechazada').length;
  }

  private renderPanel(): void {
    const { evento, media } = this.detalle!;
    const activas = this.fotosActivas();
    const visibles = media.filter((m) => m.estado !== 'rechazada');
    const panel = this.panel();

    panel.innerHTML = `
      <div class="panel-fotos__cabecera">
        <h2 id="titulo-panel-fotos" tabindex="-1">Fotos de “${escapeHtml(evento.titulo)}”</h2>
        <button type="button" class="btn btn--icon" data-cerrar-panel>
          <span class="material-symbols-outlined" aria-hidden="true">close</span><span class="sr-only">Cerrar panel de fotos</span>
        </button>
      </div>
      <p class="text-muted">${activas} de ${MAX_FOTOS_POR_EVENTO} fotos. Las fotos se reducen a 2000 px y se les
        quitan los metadatos (incluida la ubicación GPS) antes de subirlas.</p>

      <div class="subida">
        <!-- El input va antes del label para que el CSS le pase el foco visible
             (#input-fotos:focus-visible + label). -->
        <input type="file" id="input-fotos" class="sr-only subida__input" multiple
               accept="${TIPOS_ACEPTADOS.join(',')}" ${activas >= MAX_FOTOS_POR_EVENTO ? 'disabled' : ''} />
        <label class="btn btn--secondary subida__elegir" for="input-fotos">
          <span class="material-symbols-outlined" aria-hidden="true">add_photo_alternate</span> Elegir fotos
        </label>
        <span class="form-hint">JPG, PNG o WebP. Cada foto necesita una descripción (texto alternativo).</span>
        <ul class="subida__cola" id="cola-fotos" role="list"></ul>
        <button type="button" class="btn btn--primary" id="btn-subir" hidden>Subir fotos</button>
      </div>

      <h3 class="panel-fotos__subtitulo">Galería</h3>
      ${
        visibles.length === 0
          ? '<p class="text-muted">Este evento todavía no tiene fotos.</p>'
          : `<ul class="galeria galeria--admin" role="list">
               ${visibles
                 .map(
                   (m) => `
                 <li class="galeria__item">
                   <img src="${escapeHtml(safeUrl(m.url) ?? '')}" alt="${escapeHtml(m.texto_alt)}" loading="lazy" />
                   <div class="galeria__pie galeria__pie--admin">
                     <span class="badge ${CLASE_BADGE_MEDIA[m.estado]}">${ETIQUETAS_ESTADO_MEDIA[m.estado]}</span>
                     ${evento.id_portada === m.id_media ? '<span class="badge badge--folio">Portada</span>' : ''}
                     ${
                       m.estado === 'aprobada' && evento.id_portada !== m.id_media
                         ? `<button type="button" class="btn btn--ghost btn--sm" data-portada="${m.id_media}">
                              Usar como portada<span class="sr-only">: ${escapeHtml(m.texto_alt)}</span></button>`
                         : ''
                     }
                     ${
                       m.estado === 'aprobada'
                         ? `<button type="button" class="btn btn--ghost btn--sm" data-retirar="${m.id_media}">
                              Retirar<span class="sr-only">: ${escapeHtml(m.texto_alt)}</span></button>`
                         : ''
                     }
                   </div>
                 </li>`,
                 )
                 .join('')}
             </ul>`
      }`;

    panel.querySelector('[data-cerrar-panel]')!.addEventListener('click', () => this.cerrarFotos());
    panel.querySelector('#input-fotos')!.addEventListener('change', (e) => {
      const input = e.target as HTMLInputElement;
      this.agregarACola(Array.from(input.files ?? []));
      input.value = '';
    });
    panel.querySelector('#btn-subir')!.addEventListener('click', () => {
      void this.subirCola();
    });
    panel.querySelectorAll<HTMLButtonElement>('[data-portada]').forEach((b) =>
      b.addEventListener('click', () => {
        void this.usarComoPortada(Number(b.dataset.portada));
      }),
    );
    panel.querySelectorAll<HTMLButtonElement>('[data-retirar]').forEach((b) =>
      b.addEventListener('click', () => {
        void this.retirar(Number(b.dataset.retirar));
      }),
    );
    this.renderCola();
  }

  private agregarACola(archivos: File[]): void {
    const libres = MAX_FOTOS_POR_EVENTO - this.fotosActivas() - this.cola.length;
    const aceptados = archivos.filter((a) =>
      (TIPOS_ACEPTADOS as readonly string[]).includes(a.type),
    );
    if (aceptados.length < archivos.length) {
      showToast('Algunos archivos no son JPG, PNG o WebP y se omitieron.', { type: 'error' });
    }
    if (aceptados.length > libres) {
      showToast(`Solo caben ${Math.max(0, libres)} fotos más en este evento.`, { type: 'error' });
    }
    for (const archivo of aceptados.slice(0, Math.max(0, libres))) {
      this.cola.push({
        id: this.siguienteId++,
        archivo,
        vista: URL.createObjectURL(archivo),
        alt: '',
        credito: '',
        estado: 'lista',
        progreso: 0,
      });
    }
    this.renderCola();
    this.panel().querySelector<HTMLInputElement>('.subida__cola input')?.focus();
  }

  private renderCola(): void {
    const lista = this.panel().querySelector('#cola-fotos') as HTMLElement | null;
    const btn = this.panel().querySelector('#btn-subir') as HTMLButtonElement | null;
    if (!lista || !btn) return;
    const pendientes = this.cola.filter((f) => f.estado !== 'subida');

    lista.innerHTML = this.cola
      .map(
        (f) => `
      <li class="subida__item" data-cola="${f.id}">
        <img class="subida__vista" src="${f.vista}" alt="" />
        <div class="subida__campos">
          <span class="subida__nombre">${escapeHtml(f.archivo.name)}</span>
          <div class="form-group">
            <label class="form-label text-label-sm" for="alt-${f.id}">Texto alternativo (obligatorio)</label>
            <input id="alt-${f.id}" class="form-control" maxlength="${MAX_ALT}" data-campo="alt"
                   value="${escapeHtml(f.alt)}" placeholder="Describe lo que se ve en la foto"
                   ${f.estado === 'lista' || f.estado === 'error' ? '' : 'disabled'} />
          </div>
          <div class="form-group">
            <label class="form-label text-label-sm" for="credito-${f.id}">Crédito <span class="text-muted">(opcional)</span></label>
            <input id="credito-${f.id}" class="form-control" maxlength="150" data-campo="credito"
                   value="${escapeHtml(f.credito)}" ${f.estado === 'lista' || f.estado === 'error' ? '' : 'disabled'} />
          </div>
          <div class="subida__estado">
            <progress max="100" value="${Math.round(f.progreso * 100)}" aria-label="Progreso de ${escapeHtml(f.archivo.name)}"></progress>
            <span>${
              f.estado === 'subida'
                ? 'Subida'
                : f.estado === 'subiendo'
                  ? `${Math.round(f.progreso * 100)} %`
                  : f.estado === 'error'
                    ? `<span class="text-error">${escapeHtml(f.error ?? 'Error')}</span>`
                    : 'Lista para subir'
            }</span>
          </div>
        </div>
        ${
          f.estado === 'lista' || f.estado === 'error'
            ? `<button type="button" class="btn btn--icon" data-quitar="${f.id}">
                 <span class="material-symbols-outlined" aria-hidden="true">delete</span><span class="sr-only">Quitar ${escapeHtml(f.archivo.name)} de la cola</span></button>`
            : ''
        }
      </li>`,
      )
      .join('');

    btn.hidden = pendientes.length === 0;
    btn.textContent = this.subiendo
      ? 'Subiendo…'
      : `Subir ${pendientes.length} ${pendientes.length === 1 ? 'foto' : 'fotos'}`;
    this.revisarBotonSubir();

    lista.querySelectorAll<HTMLInputElement>('[data-campo]').forEach((input) => {
      input.addEventListener('input', () => {
        const id = Number(input.closest<HTMLElement>('[data-cola]')!.dataset.cola);
        const foto = this.cola.find((f) => f.id === id)!;
        if (input.dataset.campo === 'alt') foto.alt = input.value;
        else foto.credito = input.value;
        this.revisarBotonSubir();
      });
    });
    lista.querySelectorAll<HTMLButtonElement>('[data-quitar]').forEach((b) =>
      b.addEventListener('click', () => {
        const id = Number(b.dataset.quitar);
        const foto = this.cola.find((f) => f.id === id);
        if (foto) URL.revokeObjectURL(foto.vista);
        this.cola = this.cola.filter((f) => f.id !== id);
        this.renderCola();
      }),
    );
  }

  private revisarBotonSubir(): void {
    const btn = this.panel().querySelector('#btn-subir') as HTMLButtonElement | null;
    if (!btn) return;
    const pendientes = this.cola.filter((f) => f.estado === 'lista' || f.estado === 'error');
    btn.disabled =
      this.subiendo || pendientes.length === 0 || pendientes.some((f) => f.alt.trim() === '');
    btn.title = btn.disabled && !this.subiendo ? 'Falta el texto alternativo de alguna foto' : '';
  }

  /** Actualiza solo la barra de una foto, sin redibujar la cola entera. */
  private pintarProgreso(f: FotoEnCola): void {
    const item = this.panel().querySelector(`[data-cola="${f.id}"]`);
    const barra = item?.querySelector('progress');
    const texto = item?.querySelector('.subida__estado > span');
    if (barra) barra.value = Math.round(f.progreso * 100);
    if (texto) texto.textContent = `${Math.round(f.progreso * 100)} %`;
  }

  private async subirCola(): Promise<void> {
    if (!this.detalle) return;
    const idEvento = this.detalle.evento.id_evento;
    this.subiendo = true;
    let subidas = 0;

    for (const f of this.cola.filter((x) => x.estado === 'lista' || x.estado === 'error')) {
      f.estado = 'subiendo';
      f.progreso = 0;
      f.error = undefined;
      this.renderCola();
      try {
        const { blob } = await procesarImagen(f.archivo);
        await subirFoto(
          { idEvento, archivo: blob, textoAlt: f.alt.trim(), credito: f.credito.trim() },
          (p) => {
            f.progreso = p;
            this.pintarProgreso(f);
          },
        );
        f.estado = 'subida';
        f.progreso = 1;
        subidas++;
      } catch (err) {
        f.estado = 'error';
        f.error = err instanceof ErrorImagen ? err.message : mensajeDeError(err);
      }
      this.renderCola();
    }

    this.subiendo = false;
    const fallidas = this.cola.filter((f) => f.estado === 'error').length;
    if (subidas > 0) {
      showToast(`${subidas} ${subidas === 1 ? 'foto subida' : 'fotos subidas'}.`, {
        type: 'success',
      });
    }
    if (fallidas > 0) {
      showToast(`${fallidas} no se pudieron subir. Revisa el detalle en la lista.`, {
        type: 'error',
      });
    }
    // Las subidas salen de la cola; las fallidas se quedan para reintentar.
    this.cola.filter((f) => f.estado === 'subida').forEach((f) => URL.revokeObjectURL(f.vista));
    this.cola = this.cola.filter((f) => f.estado !== 'subida');
    await Promise.all([this.abrirFotos(idEvento), this.cargarTabla()]);
  }

  // ─── Agenda de proyectos ─────────────────────────────────────────────────

  /**
   * Qué proyectos se presentan en el evento, a qué hora y en qué sala. Solo
   * se pueden agendar fichas publicadas; si una deja de estarlo, sale sola de
   * la agenda pública.
   */
  private async abrirAgenda(ev: EventoAdmin): Promise<void> {
    let detalle: DetalleEventoAdmin;
    let fichas: FichaCoordinacion[];
    try {
      [detalle, fichas] = await Promise.all([
        obtenerEventoAdmin(ev.id_evento),
        listarFichasAdmin(),
      ]);
    } catch (err) {
      showToast(mensajeDeError(err), { type: 'error' });
      return;
    }
    const actual = new Map(detalle.agenda.map((a) => [a.id_ficha, a]));
    const publicadas = fichas.filter((f) => f.estado_publicacion === 'publicada');
    const filas = publicadas
      .map((f) => {
        const a = actual.get(f.id_ficha);
        const id = f.id_ficha;
        return `
          <tr data-ficha="${id}">
            <td><input type="checkbox" id="ag-${id}" ${a ? 'checked' : ''} /></td>
            <th scope="row"><label for="ag-${id}">${escapeHtml(f.nombre)}</label></th>
            <td data-columna="Horario"><label class="sr-only" for="ag-hora-${id}">Horario de ${escapeHtml(f.nombre)} (${ETIQUETA_ZONA})</label>
                <input type="datetime-local" class="form-control" id="ag-hora-${id}"
                       value="${a?.horario ? aDatetimeLocal(a.horario) : ''}" /></td>
            <td data-columna="Sala"><label class="sr-only" for="ag-sala-${id}">Sala de ${escapeHtml(f.nombre)}</label>
                <input class="form-control" id="ag-sala-${id}" maxlength="100" value="${escapeHtml(a?.sala ?? '')}" /></td>
          </tr>`;
      })
      .join('');
    const fuera = detalle.agenda.filter((a) => a.estado_publicacion !== 'publicada');

    const modal = new Modal({
      id: 'modal-agenda',
      title: `Agenda de “${escapeHtml(ev.titulo)}”`,
      confirmLabel: 'Guardar agenda',
      ancho: 'amplio',
      contentHtml:
        publicadas.length === 0
          ? '<p>Todavía no hay fichas publicadas para agendar.</p>'
          : `
        <p class="form-hint">Solo aparecen fichas publicadas. Horario en ${ETIQUETA_ZONA}; horario y sala son opcionales.</p>
        ${
          fuera.length > 0
            ? `<p class="text-error">Dejaron de estar publicadas y no se muestran: ${fuera.map((a) => escapeHtml(a.nombre)).join(', ')}. Al guardar salen de la agenda.</p>`
            : ''
        }
        <div class="table-wrap" tabindex="0" role="region" aria-labelledby="caption-agenda">
          <table class="table tabla-agenda">
            <caption id="caption-agenda" class="sr-only">Proyectos que se pueden agendar</caption>
            <thead><tr>
              <th scope="col"><span class="sr-only">Incluir</span></th>
              <th scope="col">Proyecto</th>
              <th scope="col">Horario</th>
              <th scope="col">Sala</th>
            </tr></thead>
            <tbody>${filas}</tbody>
          </table>
        </div>`,
      onConfirm: async (m) => {
        const proyectos: EntradaAgenda[] = [];
        m.bodyEl.querySelectorAll<HTMLTableRowElement>('tr[data-ficha]').forEach((tr) => {
          const id = Number(tr.dataset.ficha);
          if (!(tr.querySelector(`#ag-${id}`) as HTMLInputElement).checked) return;
          const hora = (tr.querySelector(`#ag-hora-${id}`) as HTMLInputElement).value;
          const sala = (tr.querySelector(`#ag-sala-${id}`) as HTMLInputElement).value.trim();
          proyectos.push({
            id_ficha: id,
            horario: hora ? desdeDatetimeLocal(hora) : null,
            sala: sala || null,
          });
        });
        m.setLoading(true);
        try {
          await asignarAgenda(ev.id_evento, proyectos);
          m.close();
          m.destroy();
          showToast(
            proyectos.length === 1
              ? 'Agenda guardada: 1 proyecto.'
              : `Agenda guardada: ${proyectos.length} proyectos.`,
            { type: 'success' },
          );
        } catch (err) {
          m.setLoading(false);
          showToast(mensajeDeError(err), { type: 'error' });
        }
      },
    });
    if (publicadas.length === 0) modal.confirmBtn.disabled = true;
    modal.open();
  }

  private async usarComoPortada(idMedia: number): Promise<void> {
    const e = this.detalle!.evento;
    try {
      await actualizarEvento(e.id_evento, {
        titulo: e.titulo,
        tipo: e.tipo,
        ciclo: e.ciclo,
        descripcion: e.descripcion,
        inicio: e.inicio,
        fin: e.fin,
        lugar: e.lugar,
        id_portada: idMedia,
      });
      showToast('Portada actualizada.', { type: 'success' });
      await this.abrirFotos(e.id_evento);
    } catch (err) {
      showToast(mensajeDeError(err), { type: 'error' });
    }
  }

  private async retirar(idMedia: number): Promise<void> {
    try {
      await moderarFoto(idMedia, 'retirar', 'Retirada por la coordinación');
      showToast('Foto retirada. Puedes restaurarla desde Moderación.', { type: 'success' });
      await Promise.all([this.abrirFotos(this.detalle!.evento.id_evento), this.cargarTabla()]);
    } catch (err) {
      showToast(mensajeDeError(err), { type: 'error' });
    }
  }
}
