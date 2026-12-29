// #/revisiones-vitrina — el mentor revisa las fichas que sus equipos enviaron
// a la vitrina: las aprueba (se publican con su nombre como mentor) o las
// rechaza con un motivo que el equipo ve.
import { aprobarFicha, listarRevisiones, rechazarFicha } from '../services/vitrina.service.js';
import { mensajeDeError } from '../services/errorMessages.js';
import { Modal } from '../components/Modal.js';
import { showToast } from '../components/Toast.js';
import { skeletonTarjetas } from '../components/Skeleton.js';
import { insigniaConsentimiento } from '../components/EstadoConsentimiento.js';
import { escapeHtml, safeUrl } from '../utils/escapeHtml.js';
import { formatearFecha } from '../utils/fechas.js';
import type { FichaEnRevision } from '../types/vitrina.js';

export const AVISO_APROBAR = 'Al aprobar, tu nombre aparecerá como mentor en la ficha pública';
const MAX_MOTIVO = 1000;

export class RevisionesVitrinaPage {
  private fichas: FichaEnRevision[] = [];

  constructor(private container: HTMLElement) {}

  render(): void {
    this.container.innerHTML = `
      <div class="section-header">
        <h1>Revisiones de vitrina</h1>
        <p>Fichas que tus equipos enviaron para publicarse en la vitrina pública de proyectos.</p>
      </div>
      <div id="lista-revisiones"></div>`;
    void this.cargar();
  }

  private lista(): HTMLElement {
    return this.container.querySelector('#lista-revisiones') as HTMLElement;
  }

  private async cargar(): Promise<void> {
    const cont = this.lista();
    cont.innerHTML = skeletonTarjetas(2);
    try {
      this.fichas = await listarRevisiones();
    } catch (err) {
      cont.innerHTML = `
        <div class="state-empty" role="alert">
          <span class="material-symbols-outlined" aria-hidden="true">cloud_off</span>
          <div class="state-empty__title">No pudimos cargar las revisiones</div>
          <div class="state-empty__msg">${escapeHtml(mensajeDeError(err))}</div>
          <button type="button" class="btn btn--primary" data-reintentar>Reintentar</button>
        </div>`;
      cont.querySelector('[data-reintentar]')!.addEventListener('click', () => {
        void this.cargar();
      });
      return;
    }
    this.pintar();
  }

  private pintar(): void {
    const cont = this.lista();
    if (this.fichas.length === 0) {
      cont.innerHTML = `
        <div class="state-empty">
          <span class="material-symbols-outlined" aria-hidden="true">task_alt</span>
          <div class="state-empty__title">Nada por revisar</div>
          <div class="state-empty__msg">Cuando uno de tus equipos envíe su ficha, aparecerá aquí.</div>
        </div>`;
      return;
    }
    cont.innerHTML = `
      <p class="info-box"><span class="material-symbols-outlined" aria-hidden="true">info</span>
        <span>${AVISO_APROBAR}.</span></p>
      <ul class="revisiones" role="list">${this.fichas.map((f) => this.tarjeta(f)).join('')}</ul>`;
    cont
      .querySelectorAll<HTMLButtonElement>('[data-aprobar]')
      .forEach((b) =>
        b.addEventListener('click', () => this.confirmarAprobar(Number(b.dataset.aprobar))),
      );
    cont
      .querySelectorAll<HTMLButtonElement>('[data-rechazar]')
      .forEach((b) =>
        b.addEventListener('click', () => this.pedirRechazo(Number(b.dataset.rechazar))),
      );
  }

  private tarjeta(f: FichaEnRevision): string {
    const enlaces = [
      ['Demo', f.demo_url],
      ['Repositorio', f.repo_url],
      ['Video', f.video_url],
    ]
      .map(([t, u]) => [t, safeUrl(u)] as const)
      .filter(([, u]) => u);
    const nombre = escapeHtml(f.nombre);
    return `
      <li class="card revision">
        <h2 class="text-title" id="revision-${f.id_ficha}">${nombre}</h2>
        <p class="text-muted">
          ${f.proyecto_titulo ? `Proyecto “${escapeHtml(f.proyecto_titulo)}”` : ''}${f.folio ? ` · Folio ${escapeHtml(f.folio)}` : ''}
          · Enviada el ${formatearFecha(f.enviada_en)}
        </p>
        <dl class="revision__datos">
          ${f.resumen ? `<div><dt>Resumen</dt><dd>${escapeHtml(f.resumen)}</dd></div>` : ''}
          ${f.problema ? `<div><dt>Problema</dt><dd>${escapeHtml(f.problema)}</dd></div>` : ''}
          ${f.solucion ? `<div><dt>Solución</dt><dd>${escapeHtml(f.solucion)}</dd></div>` : ''}
          <div><dt>Ciclo y área</dt><dd>${escapeHtml(f.ciclo ?? '—')} · ${escapeHtml(f.area ?? '—')}</dd></div>
          ${f.tecnologias.length ? `<div><dt>Tecnologías</dt><dd>${f.tecnologias.map(escapeHtml).join(', ')}</dd></div>` : ''}
          ${
            enlaces.length
              ? `<div><dt>Enlaces</dt><dd>${enlaces
                  .map(
                    ([t, u]) =>
                      `<a href="${escapeHtml(u!)}" target="_blank" rel="noopener noreferrer">${t}<span class="sr-only"> (se abre en otra pestaña)</span></a>`,
                  )
                  .join(' · ')}</dd></div>`
              : ''
          }
          <div><dt>Aprobación del equipo</dt><dd>
            <p>${f.aprobacion.aprobadas} de ${f.aprobacion.integrantes}; ${
              f.aprobacion.suficiente ? 'hay mayoría' : 'todavía no hay mayoría'
            }</p>
            <ul class="consentimientos">${f.integrantes
              .map(
                (i) =>
                  `<li class="consentimientos__item"><span>${escapeHtml(i.nombre)}</span>
                   ${insigniaConsentimiento(i.estado)}</li>`,
              )
              .join('')}</ul>
          </dd></div>
        </dl>
        ${
          f.fotos_pendientes > 0
            ? `<p class="text-muted">${f.fotos_pendientes} ${f.fotos_pendientes === 1 ? 'foto pendiente' : 'fotos pendientes'} de moderación (las revisa la coordinación).</p>`
            : ''
        }
        <p class="form-hint">${AVISO_APROBAR}.</p>
        <div class="revision__acciones">
          <button type="button" class="btn btn--primary" data-aprobar="${f.id_ficha}"
                  ${f.aprobacion.suficiente ? '' : `disabled aria-describedby="sin-mayoria-${f.id_ficha}"`}>
            <span class="material-symbols-outlined" aria-hidden="true">check</span> Aprobar<span class="sr-only"> ${nombre}</span>
          </button>
          <button type="button" class="btn btn--ghost" data-rechazar="${f.id_ficha}">
            <span class="material-symbols-outlined" aria-hidden="true">undo</span> Pedir cambios<span class="sr-only"> a ${nombre}</span>
          </button>
        </div>
        ${
          f.aprobacion.suficiente
            ? ''
            : `<p class="text-error" id="sin-mayoria-${f.id_ficha}">El equipo no tiene la mayoría de aprobaciones de esta versión (${f.aprobacion.aprobadas} de ${f.aprobacion.integrantes}; se necesitan ${f.aprobacion.necesarias}): no se puede publicar todavía. Pueden aprobarla sin editarla.</p>`
        }
      </li>`;
  }

  private confirmarAprobar(id: number): void {
    const f = this.fichas.find((x) => x.id_ficha === id)!;
    const modal = new Modal({
      id: 'modal-aprobar-ficha',
      title: 'Aprobar y publicar la ficha',
      confirmLabel: 'Aprobar y publicar',
      contentHtml: `
        <p>“${escapeHtml(f.nombre)}” se publicará en la vitrina pública con los nombres completos de
          todos los integrantes.</p>
        <p><strong>${AVISO_APROBAR}.</strong></p>`,
      onConfirm: async (m) => {
        m.setLoading(true);
        try {
          await aprobarFicha(id);
          m.close();
          m.destroy();
          showToast('Ficha aprobada: ya es pública.', { type: 'success' });
          this.fichas = this.fichas.filter((x) => x.id_ficha !== id);
          this.pintar();
          this.container.querySelector<HTMLElement>('h1')?.focus();
        } catch (err) {
          m.setLoading(false);
          showToast(mensajeDeError(err), { type: 'error' });
        }
      },
    });
    modal.open();
  }

  private pedirRechazo(id: number): void {
    const f = this.fichas.find((x) => x.id_ficha === id)!;
    const modal = new Modal({
      id: 'modal-rechazar-ficha',
      title: 'Pedir cambios',
      confirmLabel: 'Enviar comentario',
      contentHtml: `
        <p>La ficha “${escapeHtml(f.nombre)}” regresará al equipo con tu comentario.</p>
        <div class="form-group">
          <label class="form-label" for="motivo-rechazo">Motivo (obligatorio)</label>
          <textarea id="motivo-rechazo" class="form-control" rows="4" maxlength="${MAX_MOTIVO}" required
                    aria-describedby="motivo-rechazo-error"></textarea>
          <span class="form-error hidden" id="motivo-rechazo-error">Escribe qué debe corregir el equipo.</span>
        </div>`,
      onConfirm: async (m) => {
        const campo = m.bodyEl.querySelector('#motivo-rechazo') as HTMLTextAreaElement;
        const error = m.bodyEl.querySelector('#motivo-rechazo-error') as HTMLElement;
        const motivo = campo.value.trim();
        if (!motivo) {
          error.classList.remove('hidden');
          campo.setAttribute('aria-invalid', 'true');
          campo.focus();
          return;
        }
        m.setLoading(true);
        try {
          await rechazarFicha(id, motivo);
          m.close();
          m.destroy();
          showToast('Enviaste tus comentarios al equipo.', { type: 'success' });
          this.fichas = this.fichas.filter((x) => x.id_ficha !== id);
          this.pintar();
        } catch (err) {
          m.setLoading(false);
          showToast(mensajeDeError(err), { type: 'error' });
        }
      },
    });
    modal.open();
  }
}
