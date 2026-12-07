// #/admin/fichas — la coordinación ve todas las fichas de la vitrina, carga
// proyectos históricos, retira cualquier ficha y marca destacados.
import {
  accionFichaAdmin,
  crearHistorico,
  listarFichasAdmin,
} from '../services/vitrina.service.js';
import { getAreas } from '../services/student.service.js';
import { mensajeDeError } from '../services/errorMessages.js';
import { Modal } from '../components/Modal.js';
import { showToast } from '../components/Toast.js';
import { skeletonTabla } from '../components/Skeleton.js';
import { fijarTitulo } from '../components/PublicHeader.js';
import { hrefDeFicha } from '../components/TarjetaFicha.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { formatearFecha } from '../utils/fechas.js';
import {
  CLASE_BADGE_FICHA,
  ETIQUETAS_ESTADO_FICHA,
  type AccionAdminFicha,
  type EntradaHistorico,
  type FichaCoordinacion,
} from '../types/vitrina.js';
import type { Area } from '../types/index.js';

export class AdminFichasPage {
  private fichas: FichaCoordinacion[] = [];
  private areas: Area[] = [];

  constructor(private container: HTMLElement) {}

  render(): void {
    fijarTitulo('Fichas de la vitrina');
    this.container.innerHTML = `
      <div class="section-header section-header--con-accion">
        <div>
          <h1>Fichas de la vitrina</h1>
          <p>Las fichas de los equipos las aprueba su mentor. Aquí puedes retirarlas, destacarlas y cargar proyectos históricos.</p>
        </div>
        <button type="button" class="btn btn--primary" id="btn-historico">
          <span class="material-symbols-outlined" aria-hidden="true">history_edu</span> Cargar histórico
        </button>
      </div>
      <div id="tabla-fichas"></div>`;
    this.container
      .querySelector('#btn-historico')!
      .addEventListener('click', () => void this.abrirHistorico());
    void this.cargar();
  }

  private async cargar(): Promise<void> {
    const cont = this.container.querySelector('#tabla-fichas') as HTMLElement;
    if (this.fichas.length === 0) cont.innerHTML = skeletonTabla(3, 6);
    try {
      this.fichas = await listarFichasAdmin();
    } catch (err) {
      cont.innerHTML = `
        <div class="state-empty" role="alert">
          <span class="material-symbols-outlined" aria-hidden="true">error</span>
          <div class="state-empty__title">No se pudo cargar</div>
          <div class="state-empty__msg">${escapeHtml(mensajeDeError(err))}</div>
          <button type="button" class="btn btn--primary" data-reintentar>Reintentar</button>
        </div>`;
      cont.querySelector('[data-reintentar]')!.addEventListener('click', () => void this.cargar());
      return;
    }
    if (this.fichas.length === 0) {
      cont.innerHTML = `
        <div class="state-empty">
          <span class="material-symbols-outlined" aria-hidden="true">storefront</span>
          <div class="state-empty__title">Aún no hay fichas</div>
          <div class="state-empty__msg">Aparecerán cuando los equipos con proyecto Registrado armen la suya.</div>
        </div>`;
      return;
    }
    cont.innerHTML = `
      <div class="table-wrap" tabindex="0" role="region" aria-labelledby="caption-fichas">
        <table class="table">
          <caption id="caption-fichas" class="sr-only">Fichas de la vitrina, de la más reciente a la más antigua</caption>
          <thead>
            <tr>
              <th scope="col">Ficha</th>
              <th scope="col">Origen</th>
              <th scope="col">Ciclo</th>
              <th scope="col">Estado</th>
              <th scope="col">Actualizada</th>
              <th scope="col"><span class="sr-only">Acciones</span></th>
            </tr>
          </thead>
          <tbody>${this.fichas.map((f) => this.fila(f)).join('')}</tbody>
        </table>
      </div>`;
    cont
      .querySelectorAll<HTMLButtonElement>('[data-accion]')
      .forEach((b) =>
        b.addEventListener('click', () =>
          this.confirmar(Number(b.dataset.id), b.dataset.accion as AccionAdminFicha),
        ),
      );
  }

  private fila(f: FichaCoordinacion): string {
    const nombre = escapeHtml(f.nombre);
    const titulo =
      f.estado_publicacion === 'publicada'
        ? `<a href="${hrefDeFicha(f.slug)}">${nombre}</a>`
        : nombre;
    const boton = (accion: AccionAdminFicha, texto: string, icono: string) =>
      `<button type="button" class="btn btn--ghost btn--sm" data-accion="${accion}" data-id="${f.id_ficha}">
         <span class="material-symbols-outlined" aria-hidden="true">${icono}</span>
         ${texto}<span class="sr-only"> ${nombre}</span>
       </button>`;
    const publicada = f.estado_publicacion === 'publicada';
    return `
      <tr>
        <th scope="row">${titulo}${f.destacado ? ' <span class="badge badge--folio">Destacada</span>' : ''}</th>
        <td>${f.es_historico ? 'Histórico' : escapeHtml(f.proyecto_titulo ?? 'Equipo')}${
          f.codigo_folio ? `<br><span class="text-muted">${escapeHtml(f.codigo_folio)}</span>` : ''
        }</td>
        <td>${escapeHtml(f.ciclo ?? '—')}</td>
        <td><span class="badge ${CLASE_BADGE_FICHA[f.estado_publicacion]}">${ETIQUETAS_ESTADO_FICHA[f.estado_publicacion]}</span>${
          f.fotos_pendientes
            ? `<br><a href="#/admin/moderacion" class="text-muted">${f.fotos_pendientes} foto(s) por moderar</a>`
            : ''
        }</td>
        <td>${formatearFecha(f.updated_at)}</td>
        <td class="tabla-acciones">
          ${publicada && !f.destacado ? boton('destacar', 'Destacar', 'star') : ''}
          ${f.destacado ? boton('quitar_destacado', 'Quitar destacado', 'star_border') : ''}
          ${f.estado_publicacion !== 'retirada' ? boton('retirar', 'Retirar', 'visibility_off') : ''}
          ${f.es_historico && f.estado_publicacion === 'retirada' ? boton('restaurar', 'Restaurar', 'restore') : ''}
        </td>
      </tr>`;
  }

  private confirmar(id: number, accion: AccionAdminFicha): void {
    const f = this.fichas.find((x) => x.id_ficha === id)!;
    const textos: Record<
      AccionAdminFicha,
      { titulo: string; boton: string; cuerpo: string; campo?: string }
    > = {
      retirar: {
        titulo: 'Retirar ficha',
        boton: 'Retirar',
        cuerpo: 'La ficha dejará de verse en la vitrina pública.',
        campo: 'Motivo (opcional; queda en el historial)',
      },
      restaurar: {
        titulo: 'Restaurar histórico',
        boton: 'Restaurar',
        cuerpo: 'El histórico volverá a publicarse en la vitrina.',
      },
      destacar: {
        titulo: 'Destacar ficha',
        boton: 'Destacar',
        cuerpo: 'Aparecerá en la portada de la vitrina.',
        campo: 'Motivo (se muestra en la ficha, p. ej. “Primer lugar de la feria 2026B”)',
      },
      quitar_destacado: {
        titulo: 'Quitar destacado',
        boton: 'Quitar',
        cuerpo: 'Dejará de aparecer en la portada.',
      },
    };
    const t = textos[accion];
    const modal = new Modal({
      id: 'modal-accion-ficha',
      title: t.titulo,
      confirmLabel: t.boton,
      confirmClass: accion === 'retirar' ? 'btn--danger' : 'btn--primary',
      contentHtml: `
        <p>${t.cuerpo}</p><p><strong>${escapeHtml(f.nombre)}</strong></p>
        ${
          t.campo
            ? `<div class="form-group">
                 <label class="form-label" for="accion-comentario">${t.campo}</label>
                 <textarea id="accion-comentario" class="form-control" rows="2" maxlength="300"></textarea>
               </div>`
            : ''
        }`,
      onConfirm: async (m) => {
        const comentario =
          m.bodyEl.querySelector<HTMLTextAreaElement>('#accion-comentario')?.value.trim() ?? '';
        m.setLoading(true);
        try {
          await accionFichaAdmin(id, accion, comentario);
          m.close();
          m.destroy();
          showToast('Listo.', { type: 'success' });
          await this.cargar();
        } catch (err) {
          m.setLoading(false);
          showToast(mensajeDeError(err), { type: 'error' });
        }
      },
    });
    modal.open();
  }

  private async abrirHistorico(): Promise<void> {
    if (this.areas.length === 0) {
      try {
        this.areas = await getAreas();
      } catch (err) {
        showToast(mensajeDeError(err), { type: 'error' });
        return;
      }
    }
    const modal = new Modal({
      id: 'modal-historico',
      title: 'Cargar proyecto histórico',
      confirmLabel: 'Publicar histórico',
      contentHtml: `
        <form id="form-historico" class="form-evento" novalidate>
          <p class="form-hint">Para proyectos anteriores al sistema. Se publica de inmediato.</p>
          <div class="form-group">
            <label class="form-label" for="hi-nombre">Nombre del proyecto</label>
            <input id="hi-nombre" class="form-control" maxlength="200" required />
          </div>
          <div class="form-group">
            <label class="form-label" for="hi-resumen">Resumen</label>
            <textarea id="hi-resumen" class="form-control" rows="3" maxlength="600"></textarea>
          </div>
          <div class="form-group">
            <label class="form-label" for="hi-problema">Problema</label>
            <textarea id="hi-problema" class="form-control" rows="3" maxlength="3000"></textarea>
          </div>
          <div class="form-group">
            <label class="form-label" for="hi-solucion">Solución</label>
            <textarea id="hi-solucion" class="form-control" rows="3" maxlength="3000"></textarea>
          </div>
          <div class="form-evento__fila">
            <div class="form-group">
              <label class="form-label" for="hi-ciclo">Ciclo</label>
              <input id="hi-ciclo" class="form-control" maxlength="5" placeholder="2019A" required />
            </div>
            <div class="form-group">
              <label class="form-label" for="hi-area">Área</label>
              <select id="hi-area" class="form-control">
                <option value="">Sin área</option>
                ${this.areas.map((a) => `<option value="${a.id_area}">${escapeHtml(a.nombre)}</option>`).join('')}
              </select>
            </div>
          </div>
          <div class="form-group">
            <label class="form-label" for="hi-integrantes">Integrantes (uno por línea)</label>
            <textarea id="hi-integrantes" class="form-control" rows="3" maxlength="1000"></textarea>
          </div>
          <div class="form-group">
            <label class="form-label" for="hi-mentor">Mentor</label>
            <input id="hi-mentor" class="form-control" maxlength="200" />
          </div>
          <div class="form-group buscador__check">
            <input id="hi-con-nombres" type="checkbox" />
            <label for="hi-con-nombres">Los integrantes y el mentor aceptaron que se muestren sus nombres</label>
          </div>
          <p class="form-hint">Sin esa casilla, la ficha se publica sin nombres.</p>
          <div class="form-group">
            <label class="form-label" for="hi-repo">Repositorio <span class="text-muted">(opcional, https://)</span></label>
            <input id="hi-repo" type="url" class="form-control" maxlength="500" />
          </div>
        </form>`,
      onConfirm: async (m) => {
        const val = (id: string) =>
          (m.bodyEl.querySelector(`#${id}`) as HTMLInputElement).value.trim();
        const entrada: EntradaHistorico = {
          nombre: val('hi-nombre'),
          resumen: val('hi-resumen') || null,
          problema: val('hi-problema') || null,
          solucion: val('hi-solucion') || null,
          ciclo: val('hi-ciclo').toUpperCase() || null,
          id_area: val('hi-area') ? Number(val('hi-area')) : null,
          integrantes_texto: val('hi-integrantes') || null,
          mentor_texto: val('hi-mentor') || null,
          historico_con_nombres: (m.bodyEl.querySelector('#hi-con-nombres') as HTMLInputElement)
            .checked,
          demo_url: null,
          repo_url: val('hi-repo') || null,
          video_url: null,
          tecnologias: [],
        };
        m.setLoading(true);
        try {
          await crearHistorico(entrada);
          m.close();
          m.destroy();
          showToast('Histórico publicado.', { type: 'success' });
          await this.cargar();
        } catch (err) {
          m.setLoading(false);
          showToast(mensajeDeError(err), { type: 'error' });
        }
      },
    });
    modal.open();
  }
}
