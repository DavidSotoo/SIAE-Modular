import {
  listAdminProjects,
  getAdminStats,
  getAdminProjectDetail,
  exportProjectsCsv,
  exportProjectsXlsx,
  triggerBlobDownload,
} from '../services/admin.service.js';
import { registerProject } from '../services/project.service.js';
import { mensajeDeError } from '../services/errorMessages.js';
import { showToast } from '../components/Toast.js';
import { Modal } from '../components/Modal.js';
import type { AdminProjectRow, AdminProjectFilters, ProjectState } from '../types/index.js';
import { formatearFecha, formatearFechaHora } from '../utils/fechas.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { estadoBadge, etiquetaDeEstado } from '../components/EstadoBadge.js';
import { skeletonTabla, skeletonLineas } from '../components/Skeleton.js';

const ESTADOS: ProjectState[] = [
  'borrador',
  'pendiente',
  'validado',
  'registrado',
  'correccion',
  'cancelado',
];

export class AdminDashboardPage {
  private container: HTMLElement;
  private filters: AdminProjectFilters = {};

  constructor(container: HTMLElement) {
    this.container = container;
  }

  async render() {
    this.container.innerHTML = skeletonTabla(4, 5);
    try {
      await this.buildLayout();
    } catch (err) {
      this.container.innerHTML =
        '<div class="state-empty"><span class="material-symbols-outlined" aria-hidden="true">error</span><div class="state-empty__title">Error</div><div class="state-empty__msg">' +
        mensajeDeError(err) +
        '</div></div>';
    }
  }

  private async buildLayout() {
    const stats = await getAdminStats();

    const statTiles = [
      { label: 'Proyectos totales', value: stats.total_proyectos },
      { label: 'En revisión', value: stats.por_estado['pendiente'] ?? 0 },
      { label: 'Validados (falta folio)', value: stats.por_estado['validado'] ?? 0 },
      { label: 'Registrados', value: stats.por_estado['registrado'] ?? 0 },
      { label: 'Folios emitidos', value: stats.total_folios },
    ];

    this.container.innerHTML = `
      <div class="section-header">
        <h1>Panel Administrativo</h1>
        <p>Consulta todos los proyectos y folios del sistema, y expórtalos para reportes.</p>
      </div>

      <div class="cards-grid" style="grid-template-columns: repeat(5, 1fr); margin-bottom: var(--sp-6);">
        ${statTiles
          .map(
            (t) => `
          <div class="stat-tile">
            <div class="stat-tile__value">${t.value}</div>
            <div class="stat-tile__label">${t.label}</div>
          </div>
        `,
          )
          .join('')}
      </div>

      <form id="admin-filters" class="filters-bar">
        <div class="form-group">
          <label class="form-label text-label-sm" for="filter-estado">Estado</label>
          <select id="filter-estado" class="form-control">
            <option value="">Cualquiera</option>
            ${ESTADOS.map((e) => `<option value="${e}">${e.charAt(0).toUpperCase() + e.slice(1)}</option>`).join('')}
          </select>
        </div>
        <div class="form-group" style="flex: 2;">
          <label class="form-label text-label-sm" for="filter-search">Buscar por título o folio</label>
          <input type="text" id="filter-search" class="form-control" placeholder="Ej. Sistema Integral, A001-26A...">
        </div>
        <div class="form-group" style="flex: 0 0 auto;">
          <button type="submit" class="btn btn--primary"><span class="material-symbols-outlined" aria-hidden="true">search</span> Filtrar</button>
        </div>
        <div class="form-group" style="flex: 0 0 auto; display: flex; gap: var(--sp-2);">
          <button type="button" class="btn btn--secondary btn--sm" id="btn-export-csv"><span class="material-symbols-outlined" aria-hidden="true">download</span> CSV</button>
          <button type="button" class="btn btn--secondary btn--sm" id="btn-export-xlsx"><span class="material-symbols-outlined" aria-hidden="true">download</span> Excel</button>
        </div>
      </form>

      <div id="admin-table-container"></div>
    `;

    const form = document.getElementById('admin-filters') as HTMLFormElement;
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const estado = (document.getElementById('filter-estado') as HTMLSelectElement).value;
      const search = (document.getElementById('filter-search') as HTMLInputElement).value.trim();
      this.filters = {
        estado: estado ? (estado as ProjectState) : undefined,
        search: search || undefined,
      };
      this.loadTable();
    });

    document
      .getElementById('btn-export-csv')!
      .addEventListener('click', () => this.handleExport('csv'));
    document
      .getElementById('btn-export-xlsx')!
      .addEventListener('click', () => this.handleExport('xlsx'));

    await this.loadTable();
  }

  private async loadTable() {
    const tableContainer = document.getElementById('admin-table-container')!;
    tableContainer.innerHTML = skeletonTabla(4, 5);

    try {
      const projects = await listAdminProjects(this.filters);

      if (projects.length === 0) {
        tableContainer.innerHTML =
          '<div class="state-empty"><span class="material-symbols-outlined" aria-hidden="true">folder_off</span><div class="state-empty__title">Sin resultados</div><div class="state-empty__msg">No hay proyectos que coincidan con los filtros.</div></div>';
        return;
      }

      tableContainer.innerHTML = `
        <div class="table-wrap" tabindex="0" role="region" aria-labelledby="caption-proyectos">
          <table class="table">
            <caption id="caption-proyectos" class="sr-only">Proyectos modulares registrados; elige uno para ver su detalle</caption>
            <thead>
              <tr>
                <th scope="col">Folio</th>
                <th scope="col">Título</th>
                <th scope="col">Estado</th>
                <th scope="col">Mentor</th>
                <th scope="col">Integrantes</th>
                <th scope="col">Creado</th>
              </tr>
            </thead>
            <tbody>
              ${projects.map((p) => this.renderRow(p)).join('')}
            </tbody>
          </table>
        </div>
      `;

      tableContainer.querySelectorAll('tr[data-id]').forEach((row) => {
        row.addEventListener('click', () => {
          const id = Number(row.getAttribute('data-id'));
          this.openDetailModal(id);
        });
      });
    } catch (err) {
      tableContainer.innerHTML =
        '<div class="state-empty"><span class="material-symbols-outlined" aria-hidden="true">error</span><div class="state-empty__title">Error</div><div class="state-empty__msg">' +
        mensajeDeError(err) +
        '</div></div>';
    }
  }

  private renderRow(p: AdminProjectRow): string {
    const fecha = formatearFecha(p.created_at);
    return `
      <tr data-id="${p.id_proyecto}">
        <td data-label="Folio">${p.codigo_folio ?? '<span class="text-muted">—</span>'}</td>
        <td data-label="Título">${escapeHtml(p.titulo)}</td>
        <td data-label="Estado">${estadoBadge(p.estado_actual)}</td>
        <td data-label="Mentor">${p.mentor_nombre ?? '<span class="text-muted">Sin asignar</span>'}</td>
        <td data-label="Integrantes">${p.num_integrantes}</td>
        <td data-label="Creado">${fecha}</td>
      </tr>
    `;
  }

  private async openDetailModal(id_proyecto: number) {
    const modal = new Modal({
      id: 'admin-detail-modal',
      title: 'Detalle del Proyecto',
      contentHtml: skeletonLineas(4),
      confirmLabel: 'Cerrar',
      confirmClass: 'btn--ghost',
      onConfirm: (m) => m.close(),
    });
    modal.open();

    try {
      const detail = await getAdminProjectDetail(id_proyecto);

      const membersHtml = detail.miembros
        .map(
          (m) =>
            `<div class="text-label">${escapeHtml(m.nombre)} <span class="text-muted">(${m.codigo_cucei})</span>${m.es_lider ? ' <span class="badge badge--lider">Líder</span>' : ''}</div>`,
        )
        .join('');

      const historyHtml =
        detail.historial.length === 0
          ? '<div class="text-muted">Sin historial registrado.</div>'
          : '<div class="timeline">' +
            detail.historial
              .map(
                (log) => `
            <div class="timeline-item">
              <div class="timeline-marker"></div>
              <div class="timeline-content">
                <div class="text-label-sm text-muted">${formatearFechaHora(log.timestamp)}</div>
                <div>Cambio de <strong>${etiquetaDeEstado(log.estado_anterior)}</strong> a <strong>${etiquetaDeEstado(log.estado_nuevo)}</strong></div>
                ${log.comentario ? `<div class="text-label mt-1 text-muted">"${escapeHtml(log.comentario)}"</div>` : ''}
              </div>
            </div>
          `,
              )
              .join('') +
            '</div>';

      modal.bodyEl.innerHTML = `
        <div class="mb-4">
          <div class="text-label-sm text-muted">TÍTULO</div>
          <div class="text-title">${escapeHtml(detail.titulo)}</div>
        </div>
        <div class="mb-4">
          <div class="text-label-sm text-muted">DESCRIPCIÓN</div>
          <p style="white-space: pre-line; margin: 0;">${detail.descripcion ? escapeHtml(detail.descripcion) : '<span class="text-muted">Sin descripción</span>'}</p>
        </div>
        <div class="mb-4" style="display:flex; gap: var(--sp-6);">
          <div>
            <div class="text-label-sm text-muted">ESTADO</div>
            ${estadoBadge(detail.estado_actual)}
          </div>
          <div>
            <div class="text-label-sm text-muted">FOLIO</div>
            <div class="text-label">${detail.codigo_folio ?? '—'}</div>
          </div>
          <div>
            <div class="text-label-sm text-muted">MENTOR</div>
            <div class="text-label">${detail.mentor_nombre ?? 'Sin asignar'}</div>
          </div>
        </div>
        <hr class="divider">
        <div class="mb-4">
          <div class="text-label-sm text-muted mb-2">EQUIPO</div>
          ${membersHtml}
        </div>
        ${
          detail.estado_actual === 'validado'
            ? `
          <hr class="divider">
          <div class="mb-4">
            <button class="btn btn--primary btn--sm" id="btn-register"><span class="material-symbols-outlined" aria-hidden="true">verified</span> Emitir folio y registrar</button>
          </div>
        `
            : ''
        }
        <hr class="divider">
        <div>
          <div class="text-label-sm text-muted mb-2">HISTORIAL</div>
          ${historyHtml}
        </div>
      `;

      document.getElementById('btn-register')?.addEventListener('click', async () => {
        try {
          const result = await registerProject(id_proyecto);
          showToast('Proyecto registrado. Folio: ' + result.codigo_folio, { type: 'success' });
          modal.close();
          this.loadTable();
        } catch (err) {
          showToast(mensajeDeError(err), { type: 'error' });
        }
      });
    } catch (err) {
      modal.bodyEl.innerHTML = `<div class="state-empty"><span class="material-symbols-outlined" aria-hidden="true">error</span><div class="state-empty__msg">${mensajeDeError(err)}</div></div>`;
    }
  }

  private async handleExport(format: 'csv' | 'xlsx') {
    try {
      showToast('Generando exportación...', { type: 'info' });
      const blob =
        format === 'csv'
          ? await exportProjectsCsv(this.filters)
          : await exportProjectsXlsx(this.filters);
      const filename = format === 'csv' ? 'proyectos_siae.csv' : 'proyectos_siae.xlsx';
      triggerBlobDownload(blob, filename);
      showToast('Exportación descargada.', { type: 'success' });
    } catch (err) {
      showToast(mensajeDeError(err), { type: 'error' });
    }
  }
}
