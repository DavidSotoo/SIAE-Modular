// #/admin/moderacion — cola de fotos de eventos y fichas. La coordinacion
// aprueba o rechaza las pendientes, busca y retira las aprobadas (por ejemplo,
// cuando alguien pide que se quite una) y restaura o rechaza las retiradas.
// Rechazar borra el archivo del almacenamiento.
import { colaModeracion, moderarFoto } from '../services/vitrina.service.js';
import { mensajeDeError } from '../services/errorMessages.js';
import { Modal } from '../components/Modal.js';
import { showToast } from '../components/Toast.js';
import { skeletonTarjetas } from '../components/Skeleton.js';
import { escapeHtml, safeUrl } from '../utils/escapeHtml.js';
import { formatearFechaHora } from '../utils/fechas.js';
import type { AccionModeracion, EstadoMedia, MediaModeracion } from '../types/vitrina.js';

type Pestana = Extract<EstadoMedia, 'pendiente' | 'aprobada' | 'retirada'>;

const PESTANAS: Record<Pestana, { etiqueta: string; vacio: string }> = {
  pendiente: { etiqueta: 'Pendientes', vacio: 'No hay fotos pendientes de revisar.' },
  aprobada: { etiqueta: 'Aprobadas', vacio: 'No hay fotos aprobadas.' },
  retirada: { etiqueta: 'Retiradas', vacio: 'No hay fotos retiradas.' },
};

/** Sin acentos ni mayúsculas, para buscar. */
const normalizar = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

/** Lo que se puede buscar de una foto: descripción, crédito, evento o proyecto, y quién la subió. */
const textoDeFoto = (f: MediaModeracion) =>
  normalizar(
    [f.texto_alt, f.credito, f.evento_titulo, f.ficha_nombre, f.subido_por_nombre].join(' '),
  );

export class AdminModeracionPage {
  private pestana: Pestana = 'pendiente';
  private fotos: MediaModeracion[] = [];
  private busqueda = '';

  constructor(private container: HTMLElement) {}

  render(): void {
    const ids = Object.keys(PESTANAS) as Pestana[];
    this.container.innerHTML = `
      <div class="section-header">
        <h1>Moderación de fotos</h1>
        <p>Revisa las fotos pendientes de eventos y proyectos. Si alguien pide que se quite una foto,
        búscala en Aprobadas y retírala: deja de verse en el sitio público. En Retiradas puedes restaurarla
        o rechazarla.</p>
      </div>
      <div class="tabs" role="tablist" aria-label="Cola de moderación">
        ${ids
          .map(
            (p) => `
          <button type="button" role="tab" class="tab-btn ${p === this.pestana ? 'active' : ''}"
                  id="tab-${p}" aria-controls="panel-moderacion" data-pestana="${p}"
                  aria-selected="${p === this.pestana}" tabindex="${p === this.pestana ? '0' : '-1'}">
            ${PESTANAS[p].etiqueta}
          </button>`,
          )
          .join('')}
      </div>
      <div id="panel-moderacion" role="tabpanel" aria-labelledby="tab-${this.pestana}" tabindex="0"></div>`;

    const tabs = Array.from(this.container.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    tabs.forEach((t, i) => {
      t.addEventListener('click', () => this.cambiarPestana(t.dataset.pestana as Pestana));
      // Flechas para moverse entre pestanas (patron de tabs de WAI-ARIA).
      t.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
        e.preventDefault();
        const otra = tabs[(i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
        otra.focus();
        this.cambiarPestana(otra.dataset.pestana as Pestana);
      });
    });
    void this.cargar();
  }

  private cambiarPestana(p: Pestana): void {
    this.pestana = p;
    this.container.querySelectorAll<HTMLButtonElement>('[role="tab"]').forEach((t) => {
      const activa = t.dataset.pestana === p;
      t.classList.toggle('active', activa);
      t.setAttribute('aria-selected', String(activa));
      t.tabIndex = activa ? 0 : -1;
    });
    this.container.querySelector('#panel-moderacion')!.setAttribute('aria-labelledby', `tab-${p}`);
    void this.cargar();
  }

  private async cargar(): Promise<void> {
    const panel = this.container.querySelector('#panel-moderacion') as HTMLElement;
    panel.innerHTML = skeletonTarjetas(3);
    const pestana = this.pestana;
    try {
      const fotos = await colaModeracion(pestana);
      if (pestana !== this.pestana) return; // el usuario ya cambio de pestana
      this.fotos = fotos;
    } catch (err) {
      panel.innerHTML = `
        <div class="state-empty" role="alert">
          <span class="material-symbols-outlined" aria-hidden="true">error</span>
          <div class="state-empty__title">No se pudo cargar la cola</div>
          <div class="state-empty__msg">${escapeHtml(mensajeDeError(err))}</div>
          <button type="button" class="btn btn--primary" data-reintentar>Reintentar</button>
        </div>`;
      panel.querySelector('[data-reintentar]')!.addEventListener('click', () => {
        void this.cargar();
      });
      return;
    }

    if (this.fotos.length === 0) {
      panel.innerHTML = `
        <div class="state-empty">
          <span class="material-symbols-outlined" aria-hidden="true">task_alt</span>
          <div class="state-empty__msg">${PESTANAS[pestana].vacio}</div>
        </div>`;
      return;
    }

    // Las aprobadas pueden ser muchas: se buscan aquí mismo, sin otra petición.
    panel.innerHTML = `
      ${
        pestana === 'aprobada'
          ? `<div class="form-group moderacion__buscar">
               <label class="form-label" for="buscar-foto">Buscar foto</label>
               <input id="buscar-foto" type="search" class="form-control" autocomplete="off"
                      aria-describedby="buscar-foto-ayuda" value="${escapeHtml(this.busqueda)}" />
               <span class="form-hint" id="buscar-foto-ayuda">Por descripción, evento, proyecto, crédito o quién la subió.</span>
             </div>
             <p class="text-muted" id="buscar-foto-total" role="status"></p>`
          : ''
      }
      <div data-lista></div>`;
    panel.querySelector<HTMLInputElement>('#buscar-foto')?.addEventListener('input', (e) => {
      this.busqueda = (e.currentTarget as HTMLInputElement).value;
      this.pintarLista(panel);
    });
    this.pintarLista(panel);
  }

  /** Pinta las tarjetas; en Aprobadas, solo las que coinciden con la búsqueda. */
  private pintarLista(panel: HTMLElement): void {
    const buscando = this.pestana === 'aprobada';
    const palabras = buscando ? normalizar(this.busqueda).split(/\s+/).filter(Boolean) : [];
    const visibles = this.fotos.filter((f) => {
      const texto = textoDeFoto(f);
      return palabras.every((p) => texto.includes(p));
    });
    const total = panel.querySelector('#buscar-foto-total');
    if (total) {
      total.textContent = `${visibles.length} de ${this.fotos.length} ${this.fotos.length === 1 ? 'foto' : 'fotos'}`;
    }
    const lista = panel.querySelector('[data-lista]') as HTMLElement;
    lista.innerHTML =
      visibles.length === 0
        ? `<div class="state-empty">
             <span class="material-symbols-outlined" aria-hidden="true">search_off</span>
             <div class="state-empty__msg">Ninguna foto coincide con tu búsqueda.</div>
           </div>`
        : `<ul class="moderacion" role="list">${visibles.map((f) => this.tarjeta(f)).join('')}</ul>`;
    lista.querySelectorAll<HTMLButtonElement>('[data-accion]').forEach((b) =>
      b.addEventListener('click', () => {
        const foto = this.fotos.find((f) => f.id_media === Number(b.dataset.id))!;
        const accion = b.dataset.accion as AccionModeracion;
        if (accion === 'rechazar') this.confirmarRechazo(foto);
        else if (accion === 'retirar') this.confirmarRetiro(foto);
        else void this.aplicar(foto, accion);
      }),
    );
  }

  private tarjeta(f: MediaModeracion): string {
    const alt = escapeHtml(f.texto_alt);
    // Una foto es de un evento o de la ficha de un proyecto (Fase 2).
    const evento = f.evento_titulo
      ? f.evento_slug
        ? `<a href="/eventos/${encodeURIComponent(f.evento_slug)}">${escapeHtml(f.evento_titulo)}</a>`
        : escapeHtml(f.evento_titulo)
      : f.ficha_nombre
        ? `Ficha: ${escapeHtml(f.ficha_nombre)}`
        : '—';
    const esRetirada = f.estado === 'retirada';
    const botones =
      f.estado === 'aprobada'
        ? `
            <button type="button" class="btn btn--danger btn--sm" data-accion="retirar" data-id="${f.id_media}">
              <span class="material-symbols-outlined" aria-hidden="true">visibility_off</span>
              Retirar<span class="sr-only">: ${alt}</span>
            </button>`
        : `
            <button type="button" class="btn btn--primary btn--sm" data-accion="aprobar" data-id="${f.id_media}">
              <span class="material-symbols-outlined" aria-hidden="true">${esRetirada ? 'restore' : 'check'}</span>
              ${esRetirada ? 'Restaurar' : 'Aprobar'}<span class="sr-only">: ${alt}</span>
            </button>
            <button type="button" class="btn btn--danger btn--sm" data-accion="rechazar" data-id="${f.id_media}">
              <span class="material-symbols-outlined" aria-hidden="true">block</span>
              Rechazar<span class="sr-only">: ${alt}</span>
            </button>`;
    return `
      <li class="moderacion__item">
        <img class="moderacion__img" src="${escapeHtml(safeUrl(f.url) ?? '')}" alt="${alt}" loading="lazy" />
        <div class="moderacion__datos">
          <p class="moderacion__alt">${alt}</p>
          <dl class="moderacion__meta">
            <div><dt>${f.id_ficha ? 'Proyecto' : 'Evento'}</dt><dd>${evento}</dd></div>
            <div><dt>Subida por</dt><dd>${escapeHtml(f.subido_por_nombre ?? '—')}</dd></div>
            <div><dt>Fecha</dt><dd>${formatearFechaHora(esRetirada && f.fecha_retiro ? f.fecha_retiro : f.created_at)}</dd></div>
            ${
              esRetirada
                ? `<div class="moderacion__motivo"><dt>Motivo del retiro</dt><dd>${escapeHtml(f.motivo_retiro ?? 'Sin motivo')}</dd></div>`
                : ''
            }
          </dl>
          <div class="moderacion__acciones">${botones}
          </div>
        </div>
      </li>`;
  }

  private confirmarRechazo(f: MediaModeracion): void {
    this.confirmar(f, 'rechazar', {
      titulo: 'Rechazar foto',
      boton: 'Rechazar y borrar',
      texto: 'La foto se <strong>borra del almacenamiento</strong> y no se puede recuperar.',
      etiqueta: 'Comentario interno (opcional)',
    });
  }

  private confirmarRetiro(f: MediaModeracion): void {
    this.confirmar(f, 'retirar', {
      titulo: 'Retirar foto',
      boton: 'Retirar foto',
      texto:
        'La foto <strong>deja de verse en el sitio público de inmediato</strong>. La encuentras en Retiradas, donde puedes restaurarla o rechazarla.',
      etiqueta: 'Motivo (opcional, solo lo ve la coordinación)',
    });
  }

  private confirmar(
    f: MediaModeracion,
    accion: AccionModeracion,
    t: { titulo: string; boton: string; texto: string; etiqueta: string },
  ): void {
    const modal = new Modal({
      id: `modal-${accion}-foto`,
      title: t.titulo,
      confirmLabel: t.boton,
      confirmClass: 'btn--danger',
      contentHtml: `
        <p>${t.texto}</p>
        <p class="text-muted">${escapeHtml(f.texto_alt)}</p>
        <div class="form-group">
          <label class="form-label" for="moderacion-comentario">${t.etiqueta}</label>
          <textarea id="moderacion-comentario" class="form-control" rows="2" maxlength="1000"></textarea>
        </div>`,
      onConfirm: async (m) => {
        const comentario = (m.bodyEl.querySelector('#moderacion-comentario') as HTMLTextAreaElement)
          .value;
        m.setLoading(true);
        const ok = await this.aplicar(f, accion, comentario);
        if (ok) {
          m.close();
          m.destroy();
        } else {
          m.setLoading(false);
        }
      },
    });
    modal.open();
  }

  private async aplicar(
    f: MediaModeracion,
    accion: AccionModeracion,
    comentario?: string,
  ): Promise<boolean> {
    try {
      await moderarFoto(f.id_media, accion, comentario);
      const mensajes: Record<AccionModeracion, string> = {
        aprobar: f.estado === 'retirada' ? 'Foto restaurada.' : 'Foto aprobada.',
        rechazar: 'Foto rechazada y borrada.',
        retirar: 'Foto retirada.',
      };
      showToast(mensajes[accion], { type: 'success' });
      await this.cargar();
      (this.container.querySelector('#panel-moderacion') as HTMLElement).focus();
      return true;
    } catch (err) {
      showToast(mensajeDeError(err), { type: 'error' });
      return false;
    }
  }
}
