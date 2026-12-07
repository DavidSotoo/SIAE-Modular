// #/mi-vitrina — el equipo arma la ficha pública de su proyecto: editor con
// vista previa, consentimiento de cada integrante (con el aviso y su versión),
// fotos (nacen pendientes de moderación) y envío a revisión del mentor.
import {
  darConsentimiento,
  enviarMiFicha,
  guardarMiFicha,
  obtenerMiFicha,
  retirarMiFicha,
  revocarConsentimiento,
  subirFoto,
} from '../services/vitrina.service.js';
import { getAreas, getSkills } from '../services/student.service.js';
import { ApiRequestError } from '../services/api.js';
import { mensajeDeError } from '../services/errorMessages.js';
import { Modal } from '../components/Modal.js';
import { showToast } from '../components/Toast.js';
import { skeletonPerfil } from '../components/Skeleton.js';
import { fijarTitulo } from '../components/PublicHeader.js';
import { hrefDeFicha, tarjetaFicha } from '../components/TarjetaFicha.js';
import { escapeHtml, safeUrl } from '../utils/escapeHtml.js';
import { formatearFecha } from '../utils/fechas.js';
import { ErrorImagen, procesarImagen, TIPOS_ACEPTADOS } from '../utils/imagen.js';
import { CLASE_BADGE_MEDIA } from './AdminEventosPage.js';
import {
  CLASE_BADGE_FICHA,
  ETIQUETAS_ESTADO_FICHA,
  ETIQUETAS_ESTADO_MEDIA,
  type EntradaFicha,
  type EstadoFicha,
  type MiFicha,
  type Tecnologia,
} from '../types/vitrina.js';
import type { Area, Skill } from '../types/index.js';

const MAX_RESUMEN = 600;
const MAX_TEXTO = 3000;
const MAX_TECNOLOGIAS = 15;
const MAX_ALT = 300;

const EXPLICACION_ESTADO: Record<EstadoFicha, string> = {
  borrador:
    'Todavía no es pública. Cuando esté lista y todo el equipo haya dado su consentimiento, envíala a revisión.',
  en_revision: 'Tu mentor la está revisando. Mientras tanto no se puede editar.',
  publicada:
    'Ya es pública en la vitrina. Para cambiarla, retírala o revoca un consentimiento: vuelve a borrador.',
  rechazada: 'Tu mentor pidió cambios. Corrígela y vuelve a enviarla.',
  retirada: 'No es pública. Si la editas y guardas, vuelve a borrador.',
};

export class MiVitrinaPage {
  private datos: MiFicha | null = null;
  private areas: Area[] = [];
  private skills: Skill[] = [];
  private tecnologias: Tecnologia[] = [];

  constructor(private container: HTMLElement) {}

  render(): void {
    fijarTitulo('Mi vitrina');
    void this.cargar();
  }

  private async cargar(): Promise<void> {
    this.container.innerHTML = `<h1 class="sr-only">Mi vitrina</h1>${skeletonPerfil()}`;
    try {
      const [datos, areas, skills] = await Promise.all([obtenerMiFicha(), getAreas(), getSkills()]);
      this.datos = datos;
      this.areas = areas;
      this.skills = skills;
      this.tecnologias = datos.ficha?.tecnologias ?? [];
    } catch (err) {
      this.renderError(err);
      return;
    }
    this.renderPagina();
  }

  private renderError(err: unknown): void {
    const sinProyecto = err instanceof ApiRequestError && err.code === 'SIN_PROYECTO';
    this.container.innerHTML = `
      <div class="section-header"><h1>Mi vitrina</h1></div>
      <div class="state-empty" ${sinProyecto ? '' : 'role="alert"'}>
        <span class="material-symbols-outlined" aria-hidden="true">${sinProyecto ? 'group_off' : 'cloud_off'}</span>
        <div class="state-empty__title">${sinProyecto ? 'Aún no tienes proyecto' : 'No pudimos cargar tu ficha'}</div>
        <div class="state-empty__msg">${
          sinProyecto
            ? 'La ficha de la vitrina es del equipo: primero únete a un proyecto o crea uno.'
            : escapeHtml(mensajeDeError(err))
        }</div>
        ${
          sinProyecto
            ? '<a class="btn btn--primary" href="#/proyecto">Ir a Mi Proyecto</a>'
            : '<button type="button" class="btn btn--primary" data-reintentar>Reintentar</button>'
        }
      </div>`;
    this.container.querySelector('[data-reintentar]')?.addEventListener('click', () => {
      void this.cargar();
    });
  }

  // ─── Página ──────────────────────────────────────────────────────────────

  private renderPagina(): void {
    const d = this.datos!;
    const ficha = d.ficha;

    if (!d.proyecto.puede_tener_ficha && !ficha) {
      this.container.innerHTML = `
        <div class="section-header"><h1>Mi vitrina</h1></div>
        <div class="state-empty">
          <span class="material-symbols-outlined" aria-hidden="true">pending_actions</span>
          <div class="state-empty__title">Tu proyecto todavía no está Registrado</div>
          <div class="state-empty__msg">La ficha pública se habilita cuando la coordinación registra el proyecto
            “${escapeHtml(d.proyecto.titulo)}” y le asigna su folio.</div>
          <a class="btn btn--secondary" href="#/proyecto">Ver Mi Proyecto</a>
        </div>`;
      return;
    }

    const estado = ficha?.estado_publicacion ?? 'borrador';
    const editable =
      !ficha || estado === 'borrador' || estado === 'rechazada' || estado === 'retirada';

    this.container.innerHTML = `
      <div class="section-header">
        <h1>Mi vitrina</h1>
        <p>La ficha pública de “${escapeHtml(d.proyecto.titulo)}”${
          d.proyecto.folio ? ` · Folio ${escapeHtml(d.proyecto.folio)}` : ''
        }. Se publica cuando todo el equipo da su consentimiento y tu mentor la aprueba.</p>
      </div>

      <div class="ficha-estado info-box" role="status" tabindex="-1">
        <span class="material-symbols-outlined" aria-hidden="true">info</span>
        <div>
          <p><strong>Estado:</strong>
            <span class="badge ${CLASE_BADGE_FICHA[estado]}">${ficha ? ETIQUETAS_ESTADO_FICHA[estado] : 'Sin crear'}</span></p>
          <p>${ficha ? EXPLICACION_ESTADO[estado] : 'Llena los datos y guarda para crear la ficha de tu equipo.'}</p>
          ${
            estado === 'rechazada' && ficha?.motivo_rechazo
              ? `<p><strong>Comentario de tu mentor:</strong> ${escapeHtml(ficha.motivo_rechazo)}</p>`
              : ''
          }
          ${
            estado === 'publicada' && ficha
              ? `<p><a href="${hrefDeFicha(ficha.slug)}">Ver la ficha pública</a></p>`
              : ''
          }
        </div>
      </div>

      <div class="mi-vitrina">
        <section class="card mi-vitrina__editor" aria-labelledby="titulo-editor">
          <h2 id="titulo-editor" class="text-title">Contenido de la ficha</h2>
          <form id="form-ficha" novalidate>
            <fieldset ${editable ? '' : 'disabled'} class="mi-vitrina__campos">
              <legend class="sr-only">Datos de la ficha</legend>
              ${this.campos()}
            </fieldset>
            <div class="mi-vitrina__acciones">
              <button type="submit" class="btn btn--primary" ${editable ? '' : 'disabled'}>
                <span class="material-symbols-outlined" aria-hidden="true">save</span> Guardar
              </button>
              <button type="button" class="btn btn--secondary" id="btn-enviar"
                      ${ficha && (estado === 'borrador' || estado === 'rechazada') ? '' : 'disabled'}
                      aria-describedby="ayuda-enviar">
                <span class="material-symbols-outlined" aria-hidden="true">send</span> Enviar a revisión
              </button>
              ${
                ficha && estado !== 'retirada'
                  ? `<button type="button" class="btn btn--ghost" id="btn-retirar">
                       <span class="material-symbols-outlined" aria-hidden="true">visibility_off</span> Retirar ficha
                     </button>`
                  : ''
              }
            </div>
            <p class="form-hint" id="ayuda-enviar">${
              d.consentimiento_completo
                ? 'Todo el equipo ya dio su consentimiento.'
                : 'Para enviarla falta el consentimiento de al menos un integrante (abajo).'
            } Guarda antes de enviar: se envía lo último guardado.</p>
          </form>
        </section>

        <section class="mi-vitrina__vista" aria-labelledby="titulo-vista">
          <h2 id="titulo-vista" class="text-title">Vista previa</h2>
          <p class="text-muted">Así se verá la tarjeta en el buscador.</p>
          <div id="vista-previa" aria-live="polite"></div>
        </section>
      </div>

      <section class="card mi-vitrina__bloque" aria-labelledby="titulo-consentimiento">
        <h2 id="titulo-consentimiento" class="text-title">Consentimiento del equipo</h2>
        ${this.consentimiento()}
      </section>

      <section class="card mi-vitrina__bloque" aria-labelledby="titulo-fotos">
        <h2 id="titulo-fotos" class="text-title">Fotos</h2>
        ${this.fotos(editable)}
      </section>`;

    this.conectar();
    this.pintarVistaPrevia();
  }

  private campos(): string {
    const f = this.datos!.ficha;
    const d = this.datos!;
    const v = (s: string | null | undefined) => escapeHtml(s ?? '');
    const contador = (id: string, max: number, valor: string | null | undefined) =>
      `<span class="form-hint" id="${id}-contador">${(valor ?? '').length} de ${max} caracteres</span>`;
    return `
      <div class="form-group">
        <label class="form-label" for="fi-nombre">Nombre del proyecto</label>
        <input id="fi-nombre" class="form-control" maxlength="200" required
               value="${v(f?.nombre ?? d.proyecto.titulo)}" />
        ${f?.slug_congelado ? '<span class="form-hint">El enlace público no cambia aunque edites el nombre.</span>' : ''}
      </div>
      <div class="form-group">
        <label class="form-label" for="fi-resumen">Resumen</label>
        <textarea id="fi-resumen" class="form-control" rows="3" maxlength="${MAX_RESUMEN}"
                  aria-describedby="fi-resumen-contador">${v(f?.resumen ?? d.proyecto.descripcion)}</textarea>
        ${contador('fi-resumen', MAX_RESUMEN, f?.resumen ?? d.proyecto.descripcion)}
      </div>
      <div class="form-group">
        <label class="form-label" for="fi-problema">¿Qué problema resuelve?</label>
        <textarea id="fi-problema" class="form-control" rows="4" maxlength="${MAX_TEXTO}">${v(f?.problema)}</textarea>
      </div>
      <div class="form-group">
        <label class="form-label" for="fi-solucion">¿Cómo lo resuelve?</label>
        <textarea id="fi-solucion" class="form-control" rows="4" maxlength="${MAX_TEXTO}">${v(f?.solucion)}</textarea>
      </div>
      <div class="form-evento__fila">
        <div class="form-group">
          <label class="form-label" for="fi-area">Área</label>
          <select id="fi-area" class="form-control">
            <option value="">Elige un área</option>
            ${this.areas
              .map(
                (a) =>
                  `<option value="${a.id_area}" ${f?.id_area === a.id_area ? 'selected' : ''}>${escapeHtml(a.nombre)}</option>`,
              )
              .join('')}
          </select>
        </div>
        <div class="form-group">
          <label class="form-label" for="fi-ciclo">Ciclo</label>
          <input id="fi-ciclo" class="form-control" maxlength="5" placeholder="2026B"
                 value="${v(f?.ciclo)}" aria-describedby="fi-ciclo-ayuda" />
          <span class="form-hint" id="fi-ciclo-ayuda">Formato 2026A o 2026B.</span>
        </div>
      </div>
      <div class="form-group">
        <label class="form-label" for="fi-tecnologia">Tecnologías</label>
        <div class="tecnologias-entrada">
          <input id="fi-tecnologia" class="form-control" list="lista-skills" autocomplete="off"
                 aria-describedby="fi-tecnologia-ayuda" />
          <button type="button" class="btn btn--secondary" id="btn-agregar-tecnologia">Agregar</button>
        </div>
        <datalist id="lista-skills">
          ${this.skills.map((s) => `<option value="${escapeHtml(s.nombre)}"></option>`).join('')}
        </datalist>
        <span class="form-hint" id="fi-tecnologia-ayuda">Escribe y elige del catálogo. Máximo ${MAX_TECNOLOGIAS}.</span>
        <ul class="ficha__chips" id="tecnologias-elegidas" aria-label="Tecnologías elegidas"></ul>
      </div>
      <div class="form-group">
        <label class="form-label" for="fi-demo">Enlace a la demo <span class="text-muted">(opcional, https://)</span></label>
        <input id="fi-demo" type="url" class="form-control" maxlength="500" value="${v(f?.demo_url)}" />
      </div>
      <div class="form-group">
        <label class="form-label" for="fi-repo">Enlace al repositorio <span class="text-muted">(opcional, https://)</span></label>
        <input id="fi-repo" type="url" class="form-control" maxlength="500" value="${v(f?.repo_url)}" />
      </div>
      <div class="form-group">
        <label class="form-label" for="fi-video">Enlace al video <span class="text-muted">(opcional, https://)</span></label>
        <input id="fi-video" type="url" class="form-control" maxlength="500" value="${v(f?.video_url)}" />
      </div>`;
  }

  private consentimiento(): string {
    const d = this.datos!;
    const yo = d.integrantes.find((i) => i.es_yo);
    const vigente = Boolean(yo?.vigente);
    return `
      <blockquote class="aviso-consentimiento">
        <p>${escapeHtml(d.aviso.texto)}</p>
        <footer class="text-muted">Versión del aviso: ${escapeHtml(d.aviso.version)}</footer>
      </blockquote>
      <ul class="consentimientos" aria-label="Consentimiento de cada integrante">
        ${d.integrantes
          .map(
            (i) => `
          <li class="consentimientos__item">
            <span class="material-symbols-outlined ${i.vigente ? 'text-exito' : 'text-muted'}" aria-hidden="true">${
              i.vigente ? 'check_circle' : 'schedule'
            }</span>
            <span>${escapeHtml(i.nombre)}${i.es_yo ? ' (tú)' : ''}${i.es_lider ? ' · Líder' : ''}</span>
            <span class="badge ${i.vigente ? 'badge--aceptada' : 'badge--pendiente'}">${
              i.vigente
                ? `Aceptó${i.otorgado_en ? ' el ' + formatearFecha(i.otorgado_en) : ''}`
                : 'Pendiente'
            }</span>
          </li>`,
          )
          .join('')}
      </ul>
      ${
        d.ficha
          ? vigente
            ? `<button type="button" class="btn btn--ghost" id="btn-revocar">
                 <span class="material-symbols-outlined" aria-hidden="true">block</span> Revocar mi consentimiento
               </button>`
            : `<button type="button" class="btn btn--primary" id="btn-consentir">
                 <span class="material-symbols-outlined" aria-hidden="true">how_to_reg</span> Acepto que se publique
               </button>`
          : '<p class="text-muted">Guarda la ficha para poder dar tu consentimiento.</p>'
      }`;
  }

  private fotos(editable: boolean): string {
    const d = this.datos!;
    if (!d.ficha) return '<p class="text-muted">Guarda la ficha para poder subir fotos.</p>';
    const activas = d.fotos.filter((m) => m.estado !== 'rechazada');
    const fotos = activas.filter((m) => m.tipo === 'foto').length;
    const posters = activas.filter((m) => m.tipo === 'poster').length;
    const puedeSubir = editable && (fotos < d.limites.fotos || posters < d.limites.posters);
    return `
      <p class="text-muted">${fotos} de ${d.limites.fotos} fotos y ${posters} de ${d.limites.posters} póster.
        Las fotos que suben los equipos las revisa la coordinación antes de publicarse.</p>
      ${
        d.fotos.length > 0
          ? `<ul class="galeria galeria--admin" role="list">
              ${d.fotos
                .map(
                  (m) => `<li class="galeria__item">
                    <img src="${escapeHtml(safeUrl(m.url) ?? '')}" alt="${escapeHtml(m.texto_alt)}" loading="lazy" />
                    <div class="galeria__pie galeria__pie--admin">
                      <span class="badge ${CLASE_BADGE_MEDIA[m.estado]}">${ETIQUETAS_ESTADO_MEDIA[m.estado]}</span>
                      ${m.tipo === 'poster' ? '<span class="badge badge--folio">Póster</span>' : ''}
                    </div>
                  </li>`,
                )
                .join('')}
            </ul>`
          : ''
      }
      ${
        puedeSubir
          ? `<form id="form-foto" class="subida-ficha" novalidate>
              <div class="form-group">
                <label class="form-label" for="foto-archivo">Archivo (JPG, PNG o WebP)</label>
                <input id="foto-archivo" type="file" class="form-control" accept="${TIPOS_ACEPTADOS.join(',')}" />
              </div>
              <div class="form-group">
                <label class="form-label" for="foto-tipo">Tipo</label>
                <select id="foto-tipo" class="form-control">
                  ${fotos < d.limites.fotos ? '<option value="foto">Foto</option>' : ''}
                  ${posters < d.limites.posters ? '<option value="poster">Póster</option>' : ''}
                </select>
              </div>
              <div class="form-group">
                <label class="form-label" for="foto-alt">Texto alternativo (obligatorio)</label>
                <input id="foto-alt" class="form-control" maxlength="${MAX_ALT}" placeholder="Describe lo que se ve en la foto" />
              </div>
              <div class="form-group">
                <label class="form-label" for="foto-credito">Crédito <span class="text-muted">(opcional)</span></label>
                <input id="foto-credito" class="form-control" maxlength="150" />
              </div>
              <progress id="foto-progreso" max="100" value="0" hidden aria-label="Progreso de la subida"></progress>
              <button type="submit" class="btn btn--secondary" id="btn-subir-foto">
                <span class="material-symbols-outlined" aria-hidden="true">upload</span> Subir foto
              </button>
            </form>`
          : editable
            ? '<p class="text-muted">Ya alcanzaste el máximo de fotos.</p>'
            : '<p class="text-muted">Solo se suben fotos mientras la ficha está en borrador o rechazada.</p>'
      }`;
  }

  // ─── Eventos ─────────────────────────────────────────────────────────────

  private conectar(): void {
    const c = this.container;
    const form = c.querySelector('#form-ficha') as HTMLFormElement;
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      void this.guardar();
    });
    form.addEventListener('input', () => this.pintarVistaPrevia());
    const resumen = c.querySelector('#fi-resumen') as HTMLTextAreaElement;
    resumen.addEventListener('input', () => {
      c.querySelector('#fi-resumen-contador')!.textContent =
        `${resumen.value.length} de ${MAX_RESUMEN} caracteres`;
    });

    const entrada = c.querySelector('#fi-tecnologia') as HTMLInputElement;
    const agregar = () => this.agregarTecnologia(entrada);
    c.querySelector('#btn-agregar-tecnologia')!.addEventListener('click', agregar);
    entrada.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        agregar();
      }
    });
    this.pintarTecnologias();

    c.querySelector('#btn-enviar')?.addEventListener('click', () => void this.enviar());
    c.querySelector('#btn-retirar')?.addEventListener('click', () => this.confirmarRetiro());
    c.querySelector('#btn-consentir')?.addEventListener('click', () => void this.consentir());
    c.querySelector('#btn-revocar')?.addEventListener('click', () => this.confirmarRevocar());
    c.querySelector('#form-foto')?.addEventListener('submit', (e) => {
      e.preventDefault();
      void this.subir();
    });
  }

  private agregarTecnologia(entrada: HTMLInputElement): void {
    const texto = entrada.value.trim().toLowerCase();
    if (!texto) return;
    const skill = this.skills.find((s) => s.nombre.toLowerCase() === texto);
    if (!skill) {
      showToast('Elige una tecnología del catálogo.', { type: 'error' });
      return;
    }
    if (this.tecnologias.some((t) => t.id_skill === skill.id_skill)) {
      entrada.value = '';
      return;
    }
    if (this.tecnologias.length >= MAX_TECNOLOGIAS) {
      showToast(`Máximo ${MAX_TECNOLOGIAS} tecnologías.`, { type: 'error' });
      return;
    }
    this.tecnologias.push({ id_skill: skill.id_skill, nombre: skill.nombre });
    entrada.value = '';
    this.pintarTecnologias();
    this.pintarVistaPrevia();
  }

  private pintarTecnologias(): void {
    const lista = this.container.querySelector('#tecnologias-elegidas') as HTMLElement;
    const deshabilitado = (
      this.container.querySelector('.mi-vitrina__campos') as HTMLFieldSetElement
    ).disabled;
    lista.innerHTML = this.tecnologias
      .map(
        (
          t,
        ) => `<li><button type="button" class="chip chip--quitar" data-quitar-skill="${t.id_skill}" ${
          deshabilitado ? 'disabled' : ''
        }>${escapeHtml(t.nombre)}<span class="material-symbols-outlined" aria-hidden="true">close</span>
          <span class="sr-only">(quitar)</span></button></li>`,
      )
      .join('');
    lista.querySelectorAll<HTMLButtonElement>('[data-quitar-skill]').forEach((b) =>
      b.addEventListener('click', () => {
        this.tecnologias = this.tecnologias.filter(
          (t) => t.id_skill !== Number(b.dataset.quitarSkill),
        );
        this.pintarTecnologias();
        this.pintarVistaPrevia();
        (this.container.querySelector('#fi-tecnologia') as HTMLInputElement).focus();
      }),
    );
  }

  private leerFormulario(): EntradaFicha {
    const val = (id: string) =>
      (this.container.querySelector(`#${id}`) as HTMLInputElement).value.trim();
    const area = val('fi-area');
    return {
      nombre: val('fi-nombre'),
      resumen: val('fi-resumen') || null,
      problema: val('fi-problema') || null,
      solucion: val('fi-solucion') || null,
      id_area: area ? Number(area) : null,
      ciclo: val('fi-ciclo').toUpperCase() || null,
      demo_url: val('fi-demo') || null,
      repo_url: val('fi-repo') || null,
      video_url: val('fi-video') || null,
      tecnologias: this.tecnologias.map((t) => t.id_skill),
    };
  }

  private pintarVistaPrevia(): void {
    const e = this.leerFormulario();
    const area = this.areas.find((a) => a.id_area === e.id_area)?.nombre ?? null;
    const foto = this.datos!.fotos.find((m) => m.estado === 'aprobada');
    const cont = this.container.querySelector('#vista-previa') as HTMLElement;
    cont.innerHTML = tarjetaFicha(
      {
        slug: this.datos!.ficha?.slug ?? 'vista-previa',
        nombre: e.nombre || 'Nombre del proyecto',
        resumen: e.resumen,
        ciclo: e.ciclo,
        area,
        es_historico: false,
        destacado: false,
        motivo_destacado: null,
        publicada_en: null,
        portada: foto ? { url: foto.url, texto_alt: foto.texto_alt } : null,
        tecnologias: this.tecnologias.map((t) => t.nombre),
      },
      3,
      false,
    );
  }

  private async accion(
    boton: HTMLButtonElement | null,
    fn: () => Promise<MiFicha>,
    exito: string,
  ): Promise<boolean> {
    if (boton) boton.disabled = true;
    try {
      this.datos = await fn();
      this.tecnologias = this.datos.ficha?.tecnologias ?? this.tecnologias;
      showToast(exito, { type: 'success' });
      this.renderPagina();
      this.container.querySelector<HTMLElement>('.ficha-estado')?.focus();
      return true;
    } catch (err) {
      if (boton) boton.disabled = false;
      showToast(mensajeDeError(err), { type: 'error' });
      return false;
    }
  }

  private async guardar(): Promise<void> {
    const entrada = this.leerFormulario();
    if (entrada.nombre.length < 3) {
      showToast('El nombre debe tener al menos 3 caracteres.', { type: 'error' });
      (this.container.querySelector('#fi-nombre') as HTMLInputElement).focus();
      return;
    }
    const boton = this.container.querySelector<HTMLButtonElement>('#form-ficha [type="submit"]');
    await this.accion(boton, () => guardarMiFicha(entrada), 'Ficha guardada.');
  }

  private async enviar(): Promise<void> {
    await this.accion(
      this.container.querySelector<HTMLButtonElement>('#btn-enviar'),
      enviarMiFicha,
      'Ficha enviada a revisión. Tu mentor la revisará.',
    );
  }

  private async consentir(): Promise<void> {
    await this.accion(
      this.container.querySelector<HTMLButtonElement>('#btn-consentir'),
      darConsentimiento,
      'Diste tu consentimiento.',
    );
  }

  private confirmarRevocar(): void {
    const estado = this.datos!.ficha?.estado_publicacion;
    const publica = estado === 'publicada' || estado === 'en_revision';
    const modal = new Modal({
      id: 'modal-revocar',
      title: 'Revocar mi consentimiento',
      confirmLabel: 'Revocar',
      confirmClass: 'btn--danger',
      contentHtml: publica
        ? '<p>La ficha <strong>dejará de ser pública de inmediato</strong> y volverá a borrador. Para publicarla otra vez, todo el equipo tendrá que aceptar y tu mentor aprobarla.</p>'
        : '<p>Mientras no vuelvas a aceptar, tu equipo no podrá enviar la ficha a revisión.</p>',
      onConfirm: async (m) => {
        m.setLoading(true);
        await this.accion(null, revocarConsentimiento, 'Revocaste tu consentimiento.');
        m.close();
        m.destroy();
      },
    });
    modal.open();
  }

  private confirmarRetiro(): void {
    const modal = new Modal({
      id: 'modal-retirar-ficha',
      title: 'Retirar la ficha',
      confirmLabel: 'Retirar',
      confirmClass: 'btn--danger',
      contentHtml: `
        <p>La ficha dejará de verse en la vitrina. Puedes retomarla después: al editarla vuelve a borrador.</p>
        <div class="form-group">
          <label class="form-label" for="retiro-ficha-motivo">Motivo (opcional)</label>
          <textarea id="retiro-ficha-motivo" class="form-control" rows="3" maxlength="1000"></textarea>
        </div>`,
      onConfirm: async (m) => {
        const motivo = (m.bodyEl.querySelector('#retiro-ficha-motivo') as HTMLTextAreaElement)
          .value;
        m.setLoading(true);
        await this.accion(
          null,
          () => retirarMiFicha(motivo.trim()),
          'Ficha retirada de la vitrina.',
        );
        m.close();
        m.destroy();
      },
    });
    modal.open();
  }

  private async subir(): Promise<void> {
    const c = this.container;
    const archivo = (c.querySelector('#foto-archivo') as HTMLInputElement).files?.[0];
    const alt = (c.querySelector('#foto-alt') as HTMLInputElement).value.trim();
    const credito = (c.querySelector('#foto-credito') as HTMLInputElement).value.trim();
    const tipo = (c.querySelector('#foto-tipo') as HTMLSelectElement).value as 'foto' | 'poster';
    if (!archivo) {
      showToast('Elige un archivo.', { type: 'error' });
      return;
    }
    if (!alt) {
      showToast('Describe la foto en el texto alternativo.', { type: 'error' });
      (c.querySelector('#foto-alt') as HTMLInputElement).focus();
      return;
    }
    const boton = c.querySelector('#btn-subir-foto') as HTMLButtonElement;
    const barra = c.querySelector('#foto-progreso') as HTMLProgressElement;
    boton.disabled = true;
    barra.hidden = false;
    try {
      const { blob } = await procesarImagen(archivo);
      await subirFoto(
        { idFicha: this.datos!.ficha!.id_ficha, tipo, archivo: blob, textoAlt: alt, credito },
        (p) => (barra.value = Math.round(p * 100)),
      );
      this.datos = await obtenerMiFicha();
      showToast('Foto subida. La coordinación la revisará antes de publicarla.', {
        type: 'success',
      });
      this.renderPagina();
    } catch (err) {
      boton.disabled = false;
      barra.hidden = true;
      showToast(err instanceof ErrorImagen ? err.message : mensajeDeError(err), { type: 'error' });
    }
  }
}
