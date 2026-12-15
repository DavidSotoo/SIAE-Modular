// #/admin/moderacion — cola de fotos pendientes, retiradas y con retiro
// solicitado. La coordinacion aprueba o rechaza las pendientes; restaura o
// rechaza las retiradas (las que alguien pidio quitar); y decide las
// solicitudes que el freno global no aplico al instante (la foto sigue
// visible): retirarla o mantenerla. Rechazar borra el archivo del almacenamiento.
import { colaModeracion, moderarFoto } from '../services/vitrina.service.js';
import { mensajeDeError } from '../services/errorMessages.js';
import { Modal } from '../components/Modal.js';
import { showToast } from '../components/Toast.js';
import { skeletonTarjetas } from '../components/Skeleton.js';
import { fijarTitulo } from '../components/PublicHeader.js';
import { escapeHtml, safeUrl } from '../utils/escapeHtml.js';
import { formatearFechaHora } from '../utils/fechas.js';
import type { AccionModeracion, FiltroModeracion, MediaModeracion } from '../types/vitrina.js';

type Pestana = Extract<FiltroModeracion, 'pendiente' | 'retirada' | 'retiro_solicitado'>;

const PESTANAS: Record<Pestana, { etiqueta: string; vacio: string }> = {
  pendiente: { etiqueta: 'Pendientes', vacio: 'No hay fotos pendientes de revisar.' },
  retirada: { etiqueta: 'Retiradas', vacio: 'No hay fotos retiradas por revisar.' },
  retiro_solicitado: {
    etiqueta: 'Retiro solicitado',
    vacio: 'No hay solicitudes de retiro en espera.',
  },
};

export class AdminModeracionPage {
  private pestana: Pestana = 'pendiente';
  private fotos: MediaModeracion[] = [];

  constructor(private container: HTMLElement) {}

  render(): void {
    fijarTitulo('Moderación de fotos');
    const ids = Object.keys(PESTANAS) as Pestana[];
    this.container.innerHTML = `
      <div class="section-header">
        <h1>Moderación de fotos</h1>
        <p>Revisa las fotos pendientes y las que alguien pidió retirar. Una foto retirada ya no se ve en el
        sitio público; puedes restaurarla o rechazarla. En “Retiro solicitado” están las solicitudes
        que llegaron cuando un evento recibió muchas en poco tiempo: esas fotos siguen visibles hasta que
        decidas.</p>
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

    panel.innerHTML = `<ul class="moderacion" role="list">${this.fotos.map((f) => this.tarjeta(f)).join('')}</ul>`;
    panel.querySelectorAll<HTMLButtonElement>('[data-accion]').forEach((b) =>
      b.addEventListener('click', () => {
        const foto = this.fotos.find((f) => f.id_media === Number(b.dataset.id))!;
        const accion = b.dataset.accion as AccionModeracion;
        if (accion === 'rechazar') this.confirmarRechazo(foto);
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
    const enEspera = f.estado === 'aprobada' && !!f.retiro_solicitado_en;
    const conMotivo = esRetirada || enEspera;
    const botones = enEspera
      ? `
            <button type="button" class="btn btn--danger btn--sm" data-accion="retirar" data-id="${f.id_media}">
              <span class="material-symbols-outlined" aria-hidden="true">visibility_off</span>
              Retirar<span class="sr-only">: ${alt}</span>
            </button>
            <button type="button" class="btn btn--ghost btn--sm" data-accion="mantener" data-id="${f.id_media}">
              <span class="material-symbols-outlined" aria-hidden="true">visibility</span>
              Mantener visible<span class="sr-only">: ${alt}</span>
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
            <div><dt>Fecha</dt><dd>${formatearFechaHora(conMotivo && f.fecha_retiro ? f.fecha_retiro : f.created_at)}</dd></div>
            ${
              conMotivo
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
    const modal = new Modal({
      id: 'modal-rechazo',
      title: 'Rechazar foto',
      confirmLabel: 'Rechazar y borrar',
      confirmClass: 'btn--danger',
      contentHtml: `
        <p>La foto se <strong>borra del almacenamiento</strong> y no se puede recuperar.</p>
        <div class="form-group">
          <label class="form-label" for="rechazo-comentario">Comentario interno (opcional)</label>
          <textarea id="rechazo-comentario" class="form-control" rows="2" maxlength="1000"></textarea>
        </div>`,
      onConfirm: async (m) => {
        const comentario = (m.bodyEl.querySelector('#rechazo-comentario') as HTMLTextAreaElement)
          .value;
        m.setLoading(true);
        const ok = await this.aplicar(f, 'rechazar', comentario);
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
        mantener: 'Solicitud desestimada: la foto sigue visible.',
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
