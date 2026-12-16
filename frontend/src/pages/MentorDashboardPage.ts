import {
  listMentorAdvisorRequests,
  acceptAdvisorRequest,
  rejectAdvisorRequest,
} from '../services/mentor.service.js';
import {
  getMentorProjects,
  getProjectHistory,
  downloadProtocol,
  validateProject,
  rejectProject,
} from '../services/project.service.js';
import { mensajeDeError } from '../services/errorMessages.js';
import { showToast } from '../components/Toast.js';
import { Modal } from '../components/Modal.js';
import type { AdvisorRequest, Project } from '../types/index.js';
import { formatearFecha, formatearFechaHora } from '../utils/fechas.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { estadoBadge, etiquetaDeEstado } from '../components/EstadoBadge.js';
import { skeletonTabla, skeletonLineas } from '../components/Skeleton.js';

export class MentorDashboardPage {
  private container: HTMLElement;
  private projects: Project[] = [];

  constructor(container: HTMLElement) {
    this.container = container;
  }

  async render() {
    this.container.innerHTML = skeletonTabla(4, 4);
    try {
      this.buildLayout();
    } catch (err) {
      this.container.innerHTML =
        '<div class="state-empty"><span class="material-symbols-outlined" aria-hidden="true">error</span><div class="state-empty__title">Error</div><div class="state-empty__msg">' +
        mensajeDeError(err) +
        '</div></div>';
    }
  }

  private buildLayout() {
    this.container.innerHTML = `
      <div class="section-header">
        <h1>Panel de Asesor</h1>
        <p>Revisa solicitudes de asesoría y da seguimiento a los protocolos de tus proyectos.</p>
      </div>

      <h2 class="text-title mb-4">Solicitudes de Asesoría</h2>
      <div id="requests-container" class="cards-grid mb-8"></div>

      <h2 class="text-title mb-4">Mis Proyectos Asesorados</h2>
      <div id="projects-container"></div>
    `;

    this.loadRequests();
    this.loadProjects();
  }

  // ─── Solicitudes de asesoría ─────────────────────────────────────────────

  private async loadRequests() {
    const container = document.getElementById('requests-container')!;
    container.innerHTML = skeletonLineas(3);

    try {
      const requests = await listMentorAdvisorRequests();
      const pendientes = requests.filter((r) => r.estado === 'pendiente');

      if (pendientes.length === 0) {
        container.innerHTML =
          '<p class="text-muted">No tienes solicitudes de asesoría pendientes.</p>';
        return;
      }

      container.innerHTML = pendientes.map((r) => this.renderRequestCard(r)).join('');

      container
        .querySelectorAll('.btn-accept-req')
        .forEach((btn) =>
          btn.addEventListener('click', (e) => this.handleRequestAction(e, 'accept')),
        );
      container
        .querySelectorAll('.btn-reject-req')
        .forEach((btn) =>
          btn.addEventListener('click', (e) => this.handleRequestAction(e, 'reject')),
        );
    } catch (err) {
      container.innerHTML = '<div class="text-error">' + mensajeDeError(err) + '</div>';
    }
  }

  private renderRequestCard(r: AdvisorRequest): string {
    return `
      <div class="request-card">
        <div class="request-card__header">
          <div class="request-card__from">${r.titulo_proyecto ? escapeHtml(r.titulo_proyecto) : 'Proyecto #' + r.id_proyecto}</div>
          <div class="badge badge--pendiente">PENDIENTE</div>
        </div>
        ${r.mensaje ? `<div class="request-card__msg">"${escapeHtml(r.mensaje)}"</div>` : ''}
        <div class="request-card__meta">Recibida: ${formatearFecha(r.created_at)}</div>
        <div class="request-card__actions">
          <button class="btn btn--sm btn--primary btn-accept-req" data-id="${r.id_solicitud}">Aceptar</button>
          <button class="btn btn--sm btn--ghost btn-reject-req" data-id="${r.id_solicitud}">Rechazar</button>
        </div>
      </div>
    `;
  }

  private async handleRequestAction(e: Event, action: 'accept' | 'reject') {
    const btn = e.currentTarget as HTMLButtonElement;
    const id = Number(btn.getAttribute('data-id'));
    const originalText = btn.textContent;

    try {
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner"></span>';

      if (action === 'accept') await acceptAdvisorRequest(id);
      else await rejectAdvisorRequest(id);

      showToast(action === 'accept' ? 'Solicitud aceptada' : 'Solicitud rechazada', {
        type: 'success',
      });
      this.loadRequests();
      this.loadProjects();
    } catch (err) {
      showToast(mensajeDeError(err), { type: 'error' });
      btn.disabled = false;
      btn.textContent = originalText;
    }
  }

  // ─── Proyectos asesorados ────────────────────────────────────────────────

  private async loadProjects() {
    const container = document.getElementById('projects-container')!;
    container.innerHTML = skeletonLineas(3);

    try {
      this.projects = await getMentorProjects();

      if (this.projects.length === 0) {
        container.innerHTML =
          '<div class="state-empty"><span class="material-symbols-outlined" aria-hidden="true">folder_off</span><div class="state-empty__title">Sin proyectos asignados</div><div class="state-empty__msg">Cuando aceptes una solicitud de asesoría, el proyecto aparecerá aquí.</div></div>';
        return;
      }

      container.innerHTML = `
        <div class="table-wrap" tabindex="0" role="region" aria-labelledby="caption-asesorados">
          <table class="table">
            <caption id="caption-asesorados" class="sr-only">Proyectos que asesoras; elige uno para ver su detalle</caption>
            <thead>
              <tr>
                <th scope="col">Folio</th>
                <th scope="col">Título</th>
                <th scope="col">Estado</th>
                <th scope="col">Equipo</th>
              </tr>
            </thead>
            <tbody>
              ${this.projects
                .map(
                  (p) => `
                <tr data-id="${p.id_proyecto}">
                  <td data-label="Folio">${p.codigo_folio ?? '<span class="text-muted">—</span>'}</td>
                  <td data-label="Título">${escapeHtml(p.titulo)}</td>
                  <td data-label="Estado">${estadoBadge(p.estado_actual)}</td>
                  <td data-label="Equipo">${p.miembros.map((m) => escapeHtml(m.nombre) + (m.es_lider ? ' (líder)' : '')).join(', ')}</td>
                </tr>
              `,
                )
                .join('')}
            </tbody>
          </table>
        </div>
      `;

      container.querySelectorAll('tr[data-id]').forEach((row) => {
        row.addEventListener('click', () => {
          const id = Number(row.getAttribute('data-id'));
          const project = this.projects.find((p) => p.id_proyecto === id)!;
          this.openProjectModal(project);
        });
      });
    } catch (err) {
      container.innerHTML =
        '<div class="state-empty"><span class="material-symbols-outlined" aria-hidden="true">error</span><div class="state-empty__title">Error</div><div class="state-empty__msg">' +
        mensajeDeError(err) +
        '</div></div>';
    }
  }

  private async openProjectModal(project: Project) {
    const canReview = project.estado_actual === 'pendiente';
    let visualizado = !!project.pdf_visualizado;

    const modal = new Modal({
      id: 'mentor-project-modal',
      title: escapeHtml(project.titulo),
      contentHtml: skeletonLineas(4),
      confirmLabel: 'Cerrar',
      confirmClass: 'btn--ghost',
      onConfirm: (m) => m.close(),
    });
    modal.open();

    const viewBtnHtml = project.tiene_pdf
      ? '<button class="btn btn--ghost btn--sm" id="btn-view-protocol"><span class="material-symbols-outlined" aria-hidden="true">description</span> Ver protocolo</button>'
      : '<div class="text-muted">Aún no se ha subido un protocolo.</div>';

    const reviewActionsHtml = canReview
      ? `
      <div class="mt-4" style="display:flex; gap: var(--sp-2); align-items:center;">
        <button class="btn btn--primary btn--sm" id="btn-approve" ${visualizado ? '' : 'disabled'} title="${visualizado ? '' : 'Debes abrir el protocolo antes de aprobarlo'}">Aprobar protocolo</button>
        <button class="btn btn--danger btn--sm" id="btn-reject">Rechazar con correcciones</button>
        ${visualizado ? '' : '<span class="text-label-sm text-muted" id="approve-hint">Abre el protocolo primero</span>'}
      </div>
    `
      : '';

    const validatedNoticeHtml =
      project.estado_actual === 'validado'
        ? '<div class="banner-alert banner-alert--neutral mt-4"><span class="material-symbols-outlined" aria-hidden="true">info</span><div>Ya aprobaste este protocolo. Falta que administración emita el folio oficial para registrarlo.</div></div>'
        : '';

    modal.bodyEl.innerHTML = `
      <div class="mb-4" style="display:flex; gap: var(--sp-6); align-items:center;">
        ${estadoBadge(project.estado_actual)}
        ${project.codigo_folio ? `<span class="badge badge--folio">Folio: ${project.codigo_folio}</span>` : ''}
      </div>
      <div class="mb-4">
        <div class="text-label-sm text-muted mb-2">DESCRIPCIÓN</div>
        <p style="white-space: pre-line; margin: 0;">${project.descripcion ? escapeHtml(project.descripcion) : '<span class="text-muted">Sin descripción</span>'}</p>
      </div>
      <div class="mb-4">
        <div class="text-label-sm text-muted mb-2">EQUIPO</div>
        ${project.miembros.map((m) => `<div class="text-label">${escapeHtml(m.nombre)} <span class="text-muted">(${m.codigo_cucei})</span>${m.es_lider ? ' <span class="badge badge--lider">Líder</span>' : ''}</div>`).join('')}
      </div>
      <hr class="divider">
      <div class="mb-4">
        <div class="text-label-sm text-muted mb-2">DOCUMENTACIÓN</div>
        ${viewBtnHtml}
        ${reviewActionsHtml}
        ${validatedNoticeHtml}
      </div>
      <hr class="divider">
      <div>
        <div class="text-label-sm text-muted mb-2">HISTORIAL</div>
        <div id="mentor-history">Cargando...</div>
      </div>
    `;

    const viewBtn = document.getElementById('btn-view-protocol');
    viewBtn?.addEventListener('click', async () => {
      try {
        const blob = await downloadProtocol(project.id_proyecto);
        window.open(URL.createObjectURL(blob), '_blank');

        if (!visualizado) {
          visualizado = true;
          const approveBtn = document.getElementById('btn-approve') as HTMLButtonElement | null;
          if (approveBtn) {
            approveBtn.disabled = false;
            approveBtn.title = '';
          }
          document.getElementById('approve-hint')?.remove();
        }
      } catch (err) {
        showToast(mensajeDeError(err), { type: 'error' });
      }
    });

    document.getElementById('btn-approve')?.addEventListener('click', async () => {
      try {
        await validateProject(project.id_proyecto);
        showToast('Protocolo aprobado. Queda pendiente que administración emita el folio.', {
          type: 'success',
        });
        modal.close();
        this.loadProjects();
      } catch (err) {
        showToast(mensajeDeError(err), { type: 'error' });
      }
    });

    document.getElementById('btn-reject')?.addEventListener('click', () => {
      modal.close();
      this.openRejectModal(project);
    });

    try {
      const history = await getProjectHistory(project.id_proyecto);
      const historyContainer = document.getElementById('mentor-history')!;
      if (history.length === 0) {
        historyContainer.innerHTML = '<div class="text-muted">Sin historial registrado.</div>';
      } else {
        historyContainer.innerHTML =
          '<div class="timeline">' +
          history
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
      }
    } catch {
      const historyContainer = document.getElementById('mentor-history');
      if (historyContainer)
        historyContainer.innerHTML = '<div class="text-muted">Historial no disponible.</div>';
    }
  }

  private openRejectModal(project: Project) {
    const modal = new Modal({
      id: 'mentor-reject-modal',
      title: 'Rechazar protocolo — ' + escapeHtml(project.titulo),
      contentHtml: `
        <div class="form-group">
          <label class="form-label" for="reject-comentario">Comentario de corrección (obligatorio)</label>
          <textarea id="reject-comentario" class="form-control" placeholder="Explica qué debe corregir el equipo antes de volver a enviar el protocolo..."></textarea>
        </div>
      `,
      confirmLabel: 'Rechazar',
      confirmClass: 'btn--danger',
      onConfirm: async (m) => {
        const comentario = comentarioInput.value.trim();
        if (!comentario) {
          showToast('El comentario es obligatorio', { type: 'error' });
          return;
        }
        try {
          m.setLoading(true);
          await rejectProject(project.id_proyecto, comentario);
          showToast('Proyecto rechazado con comentarios', { type: 'success' });
          m.close();
          this.loadProjects();
        } catch (err) {
          showToast(mensajeDeError(err), { type: 'error' });
        } finally {
          m.setLoading(false);
        }
      },
    });

    // Se declara aqui, despues de construir el modal: onConfirm solo se
    // ejecuta al pulsar, cuando esta constante ya esta inicializada.
    const comentarioInput = modal.bodyEl.querySelector('#reject-comentario') as HTMLTextAreaElement;
    modal.open();
  }
}
