// #/mi-vitrina — el equipo arma la ficha pública de su proyecto: editor con
// vista previa, aprobación de cada integrante (con el aviso y su versión), fotos
// (nacen pendientes de moderación) y envío a revisión del mentor.
import {
  darConsentimiento,
  enviarMiFicha,
  guardarMiFicha,
  obtenerMiFicha,
  revocarConsentimiento,
  subirFoto,
} from '../services/vitrina.service.js';
import { getAreas, getSkills } from '../services/student.service.js';
import { ApiRequestError } from '../services/api.js';
import { mensajeDeError } from '../services/errorMessages.js';
import { Modal } from '../components/Modal.js';
import { showToast } from '../components/Toast.js';
import { skeletonPerfil } from '../components/Skeleton.js';
import { hrefDeFicha, tarjetaFicha } from '../components/TarjetaFicha.js';
import { explicarMotivos, insigniaConsentimiento } from '../components/EstadoConsentimiento.js';
import { escapeHtml, safeUrl } from '../utils/escapeHtml.js';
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
    'Todavía no es pública. Cuando esté lista y la mayoría del equipo la apruebe, envíala a revisión.',
  en_revision: 'Tu mentor la está revisando. Mientras tanto no se puede editar.',
  publicada: 'Ya es pública en la vitrina.',
  rechazada: 'Tu mentor pidió cambios. Corrígela y vuelve a enviarla.',
  retirada: 'No es pública. Si la editas y guardas, vuelve a borrador.',
};

/** Por qué no se puede editar (solo los estados que el servidor no deja editar). */
const MOTIVO_NO_EDITABLE: Partial<Record<EstadoFicha, string>> = {
  en_revision:
    'No puedes editar la ficha mientras tu mentor la revisa. Si pide cambios, vuelve a ser editable. Para cambiarla antes, el equipo retira aprobaciones hasta perder la mayoría: la ficha vuelve a borrador.',
  publicada:
    'No puedes editar una ficha publicada. Para cambiarla o quitarla, el equipo retira aprobaciones hasta perder la mayoría: deja de ser pública y vuelve a borrador.',
};

/**
 * Errores que significan "la ficha cambió de estado en otra pestaña o en otra
 * sesión" (el mentor la aprobó, un compañero la envió o retiró su aprobación): en vez de solo
 * avisar, se recarga la ficha para que la vista muestre el estado real.
 */
const CODIGOS_DESFASADOS = new Set([
  'FICHA_NO_EDITABLE',
  'TRANSICION_INVALIDA',
  'SIN_CONSENTIMIENTO',
  'LIMITE_FOTOS',
  'REFERENCIA_REQUERIDA',
]);

/** Por qué no se puede aprobar con cambios sin guardar (se aprueba lo guardado). */
const AYUDA_CAMBIOS_SIN_GUARDAR =
  'Tienes cambios sin guardar. Guarda la ficha antes de aprobar: se aprueba lo que está guardado.';

/** Enlaces de la ficha: el servidor solo acepta https con dominio (ficha.service). */
const ENLACES = [
  { id: 'fi-demo', nombre: 'de la demo' },
  { id: 'fi-repo', nombre: 'del repositorio' },
  { id: 'fi-video', nombre: 'del video' },
] as const;

function errorDeEnlace(valor: string, nombre: string): string | null {
  const t = valor.trim();
  if (!t) return null;
  const mensaje = `El enlace ${nombre} debe ser una dirección https:// válida (por ejemplo, https://github.com/equipo/proyecto).`;
  try {
    const url = new URL(t);
    if (url.protocol !== 'https:' || !url.hostname.includes('.') || url.username || url.password) {
      return mensaje;
    }
    return null;
  } catch {
    return mensaje;
  }
}

/** "falta 1" / "faltan 2". */
const cuantasFaltan = (n: number) => (n === 1 ? 'falta 1' : `faltan ${n}`);

/** Avance hacia la mayoría, en una línea. Los números los calcula el servidor. */
function progresoAprobacion(d: MiFicha): string {
  const { aprobadas, integrantes, necesarias, suficiente } = d.aprobacion;
  const van = `${aprobadas} de ${integrantes} ${integrantes === 1 ? 'aprobación' : 'aprobaciones'}`;
  const faltan = cuantasFaltan(necesarias - aprobadas);
  switch (d.ficha?.estado_publicacion) {
    case 'en_revision':
      return `${van}; ${suficiente ? 'hay mayoría' : `${faltan} para que se pueda publicar`}`;
    case 'publicada':
      return `${van} de esta versión`;
    case 'retirada':
      return van;
    default:
      if (!suficiente) return `${van}; ${faltan} para poder enviarla`;
      return d.campos_faltantes.length > 0
        ? `${van}; completa: ${d.campos_faltantes.join(', ')}`
        : `${van}; ya se puede enviar`;
  }
}

export class MiVitrinaPage {
  private datos: MiFicha | null = null;
  private areas: Area[] = [];
  private skills: Skill[] = [];
  private tecnologias: Tecnologia[] = [];
  /** El formulario tal como se pintó (lo guardado); para saber si hay cambios sin guardar. */
  private formularioGuardado = '';
  /** Recién guardado: se ofrece "Aprobar esta versión" junto a Guardar. */
  private ofrecerAceptar = false;

  constructor(private container: HTMLElement) {}

  render(): void {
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
    // Igual que el servidor: se edita en borrador o rechazada; una retirada se
    // puede editar y al guardarla vuelve a borrador (guardarMiFicha).
    const editable =
      !ficha || estado === 'borrador' || estado === 'rechazada' || estado === 'retirada';
    const motivoNoEditable = editable
      ? null
      : (MOTIVO_NO_EDITABLE[estado] ?? 'En este estado no se puede editar la ficha.');
    // Enviar exige ficha guardada y completa, en borrador o rechazada, y la
    // aprobación vigente de la mayoría (la cuenta la hace el servidor).
    const puedeEnviar =
      Boolean(ficha) &&
      (estado === 'borrador' || estado === 'rechazada') &&
      d.aprobacion.suficiente &&
      d.campos_faltantes.length === 0;

    this.container.innerHTML = `
      <div class="section-header">
        <h1>Mi vitrina</h1>
        <p>La ficha pública de “${escapeHtml(d.proyecto.titulo)}”${
          d.proyecto.folio ? ` · Folio ${escapeHtml(d.proyecto.folio)}` : ''
        }. Se publica cuando la mayoría del equipo la aprueba y tu mentor o la coordinación da el visto bueno.</p>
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
            ${
              motivoNoEditable
                ? `<p class="info-box mi-vitrina__bloqueo" id="ayuda-no-editable">
                     <span class="material-symbols-outlined" aria-hidden="true">lock</span>
                     <span>${motivoNoEditable}</span>
                   </p>`
                : ''
            }
            <fieldset ${editable ? '' : 'disabled aria-describedby="ayuda-no-editable"'} class="mi-vitrina__campos">
              <legend class="sr-only">Datos de la ficha</legend>
              ${this.campos(editable)}
            </fieldset>
            <div class="mi-vitrina__acciones">
              <button type="submit" class="btn btn--primary" ${editable ? '' : 'disabled'}>
                <span class="material-symbols-outlined" aria-hidden="true">save</span> Guardar
              </button>
              <button type="button" class="btn btn--secondary" id="btn-enviar"
                      ${puedeEnviar ? '' : 'disabled'}
                      aria-describedby="ayuda-enviar">
                <span class="material-symbols-outlined" aria-hidden="true">send</span> Enviar a revisión
              </button>
            </div>
            <p class="form-hint" id="ayuda-enviar">${this.ayudaEnviar(estado, puedeEnviar)}</p>
            ${this.ofertaAceptar()}
          </form>
        </section>

        <section class="mi-vitrina__vista" aria-labelledby="titulo-vista">
          <h2 id="titulo-vista" class="text-title">Vista previa</h2>
          <p class="text-muted">Así se verá la tarjeta en el buscador.</p>
          <div id="vista-previa" aria-live="polite"></div>
        </section>
      </div>

      <section class="card mi-vitrina__bloque" aria-labelledby="titulo-consentimiento">
        <h2 id="titulo-consentimiento" class="text-title" tabindex="-1">Aprobación del equipo</h2>
        ${this.consentimiento()}
      </section>

      <section class="card mi-vitrina__bloque" aria-labelledby="titulo-fotos">
        <h2 id="titulo-fotos" class="text-title">Fotos</h2>
        ${this.fotos(editable)}
      </section>`;

    this.conectar();
    this.pintarVistaPrevia();
  }

  /** Texto bajo "Enviar a revisión": por qué no se puede todavía, o qué falta. */
  private ayudaEnviar(estado: EstadoFicha, puedeEnviar: boolean): string {
    const d = this.datos!;
    if (!d.ficha) return 'Guarda la ficha para poder enviarla a revisión.';
    if (estado !== 'borrador' && estado !== 'rechazada') {
      return estado === 'retirada'
        ? 'Para volver a enviarla, edítala y guárdala: regresa a borrador.'
        : 'Ya no está en borrador: no hay nada que enviar.';
    }
    const progreso = escapeHtml(progresoAprobacion(d));
    return puedeEnviar
      ? `${progreso}. Guarda antes de enviar: se envía lo último guardado.`
      : `${progreso}.`;
  }

  private campos(editable: boolean): string {
    const f = this.datos!.ficha;
    const d = this.datos!;
    const v = (s: string | null | undefined) => escapeHtml(s ?? '');
    // Además del <fieldset disabled>, cada control lleva su propio disabled:
    // así no depende de que el campo siga dentro del fieldset.
    const dis = editable ? '' : 'disabled';
    const contador = (id: string, max: number, valor: string | null | undefined) =>
      `<span class="form-hint" id="${id}-contador">${(valor ?? '').length} de ${max} caracteres</span>`;
    const campoError = (id: string) =>
      `<span class="form-error hidden" id="${id}-error" role="alert"></span>`;
    const enlace = (id: string, etiqueta: string, valor: string | null | undefined) => `
      <div class="form-group">
        <label class="form-label" for="${id}">${etiqueta} <span class="text-muted">(opcional, https://)</span></label>
        <input id="${id}" type="url" class="form-control" maxlength="500" value="${v(valor)}" ${dis} />
        ${campoError(id)}
      </div>`;
    return `
      <div class="form-group">
        <label class="form-label" for="fi-nombre">Nombre del proyecto</label>
        <input id="fi-nombre" class="form-control" maxlength="200" required
               value="${v(f?.nombre ?? d.proyecto.titulo)}" ${dis} />
        ${campoError('fi-nombre')}
        ${f?.slug_congelado ? '<span class="form-hint">El enlace público no cambia aunque edites el nombre.</span>' : ''}
      </div>
      <div class="form-group">
        <label class="form-label" for="fi-resumen">Resumen</label>
        <textarea id="fi-resumen" class="form-control" rows="3" maxlength="${MAX_RESUMEN}"
                  aria-describedby="fi-resumen-contador" ${dis}>${v(f?.resumen ?? d.proyecto.descripcion)}</textarea>
        ${contador('fi-resumen', MAX_RESUMEN, f?.resumen ?? d.proyecto.descripcion)}
      </div>
      <div class="form-group">
        <label class="form-label" for="fi-problema">¿Qué problema resuelve?</label>
        <textarea id="fi-problema" class="form-control" rows="4" maxlength="${MAX_TEXTO}" ${dis}>${v(f?.problema)}</textarea>
      </div>
      <div class="form-group">
        <label class="form-label" for="fi-solucion">¿Cómo lo resuelve?</label>
        <textarea id="fi-solucion" class="form-control" rows="4" maxlength="${MAX_TEXTO}" ${dis}>${v(f?.solucion)}</textarea>
      </div>
      <div class="form-evento__fila">
        <div class="form-group">
          <label class="form-label" for="fi-area">Área</label>
          <select id="fi-area" class="form-control" ${dis}>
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
                 value="${v(f?.ciclo)}" aria-describedby="fi-ciclo-ayuda" ${dis} />
          <span class="form-hint" id="fi-ciclo-ayuda">Formato 2026A o 2026B.</span>
        </div>
      </div>
      <div class="form-group">
        <label class="form-label" for="fi-tecnologia">Tecnologías</label>
        <div class="tecnologias-entrada">
          <input id="fi-tecnologia" class="form-control" list="lista-skills" autocomplete="off"
                 aria-describedby="fi-tecnologia-ayuda" ${dis} />
          <button type="button" class="btn btn--secondary" id="btn-agregar-tecnologia" ${dis}>Agregar</button>
        </div>
        <datalist id="lista-skills">
          ${this.skills.map((s) => `<option value="${escapeHtml(s.nombre)}"></option>`).join('')}
        </datalist>
        <span class="form-hint" id="fi-tecnologia-ayuda">Escribe y elige del catálogo. Máximo ${MAX_TECNOLOGIAS}.</span>
        <ul class="ficha__chips" id="tecnologias-elegidas" aria-label="Tecnologías elegidas"></ul>
      </div>
      ${enlace('fi-demo', 'Enlace a la demo', f?.demo_url)}
      ${enlace('fi-repo', 'Enlace al repositorio', f?.repo_url)}
      ${enlace('fi-video', 'Enlace al video', f?.video_url)}`;
  }

  /**
   * Justo después de guardar, si la propia aprobación no cubre lo que se acaba
   * de guardar: se ofrece aprobar ahí mismo (cada persona aprueba por sí
   * misma; guardar no aprueba por nadie).
   */
  private ofertaAceptar(): string {
    const d = this.datos!;
    const yo = d.integrantes.find((i) => i.es_yo);
    if (!this.ofrecerAceptar || !d.ficha || !yo || yo.estado === 'aceptado') return '';
    return `
      <div class="info-box mi-vitrina__oferta" id="oferta-aceptar" tabindex="-1">
        <span class="material-symbols-outlined" aria-hidden="true">how_to_reg</span>
        <div>
          <p><strong>Guardaste los cambios.</strong> Tu aprobación no cubre esta versión todavía.
            Si estás de acuerdo con lo que guardaste y con el
            <a href="#titulo-consentimiento" data-ir-aviso>aviso</a>, apruébala.</p>
          <button type="button" class="btn btn--primary" data-aceptar id="btn-aceptar-guardado"
                  aria-describedby="ayuda-aceptar-cambios">
            <span class="material-symbols-outlined" aria-hidden="true">how_to_reg</span> Aprobar esta versión
          </button>
        </div>
      </div>`;
  }

  private consentimiento(): string {
    const d = this.datos!;
    const yo = d.integrantes.find((i) => i.es_yo);
    const publicada = d.ficha?.estado_publicacion === 'publicada';
    const botonAceptar = (texto: string) => `
      <button type="button" class="btn btn--primary" id="btn-consentir" data-aceptar
              aria-describedby="ayuda-aceptar-cambios">
        <span class="material-symbols-outlined" aria-hidden="true">how_to_reg</span> ${texto}
      </button>`;
    const botonRevocar = `
      <button type="button" class="btn btn--ghost" id="btn-revocar">
        <span class="material-symbols-outlined" aria-hidden="true">block</span> Retirar mi aprobación
      </button>`;

    let explicacion = '';
    let acciones = '';
    if (!d.ficha) {
      acciones = '<p class="text-muted">Guarda la ficha para poder aprobarla.</p>';
    } else if (yo?.estado === 'aceptado') {
      acciones = botonRevocar;
    } else if (yo?.estado === 'desactualizado') {
      const porque = explicarMotivos(yo.motivos, d.aviso.version);
      if (publicada) {
        // Publicada: sigue pública; aprobar esta versión ayuda a conservar la
        // mayoría si alguien retira la suya.
        explicacion = `<p class="info-box" id="explicacion-consentimiento">
            <span class="material-symbols-outlined" aria-hidden="true">info</span>
            <span>Tu ficha sigue publicada. ${escapeHtml(porque)} Si estás de acuerdo, aprueba esta versión:
              solo cuentan las aprobaciones de la versión actual.</span>
          </p>`;
      } else {
        explicacion = `<p class="info-box" id="explicacion-consentimiento">
            <span class="material-symbols-outlined" aria-hidden="true">history</span>
            <span><strong>Tu aprobación ya no corresponde a esta versión.</strong> ${escapeHtml(porque)}
              Revisa la ficha y el aviso; si estás de acuerdo, aprueba esta versión.</span>
          </p>`;
      }
      acciones = botonAceptar('Aprobar esta versión') + botonRevocar;
    } else {
      acciones = botonAceptar('Aprobar la ficha');
    }

    return `
      <blockquote class="aviso-consentimiento">
        <p>${escapeHtml(d.aviso.texto)}</p>
        <footer class="text-muted">Versión del aviso: ${escapeHtml(d.aviso.version)}</footer>
      </blockquote>
      ${d.ficha ? `<p id="progreso-aprobacion"><strong>${escapeHtml(progresoAprobacion(d))}</strong></p>` : ''}
      <ul class="consentimientos" aria-label="Aprobación de cada integrante">
        ${d.integrantes
          .map(
            (i) => `
          <li class="consentimientos__item">
            <span>${escapeHtml(i.nombre)}${i.es_yo ? ' (tú)' : ''}${i.es_lider ? ' · Líder' : ''}</span>
            ${insigniaConsentimiento(i.estado, { esYo: i.es_yo, publicada, otorgadoEn: i.otorgado_en })}
          </li>`,
          )
          .join('')}
      </ul>
      ${explicacion}
      <div class="mi-vitrina__acciones">${acciones}</div>
      <p class="form-hint" id="ayuda-aceptar-cambios" hidden>${AYUDA_CAMBIOS_SIN_GUARDAR}</p>`;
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
    form.addEventListener('input', () => {
      this.pintarVistaPrevia();
      this.actualizarAceptar();
    });
    form.addEventListener('change', () => this.actualizarAceptar());
    // Un campo ya marcado con error se revisa mientras se corrige: el mensaje
    // desaparece en cuanto el valor es válido.
    for (const e of ENLACES) {
      const input = c.querySelector(`#${e.id}`) as HTMLInputElement;
      input.addEventListener('input', () => {
        if (input.getAttribute('aria-invalid') !== 'true') return;
        const mensaje = errorDeEnlace(input.value, e.nombre);
        if (mensaje) this.marcarError(e.id, mensaje);
        else this.limpiarError(e.id);
      });
    }
    const nombre = c.querySelector('#fi-nombre') as HTMLInputElement;
    nombre.addEventListener('input', () => {
      if (nombre.getAttribute('aria-invalid') === 'true' && nombre.value.trim().length >= 3) {
        this.limpiarError('fi-nombre');
      }
    });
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
    // Lo que se acaba de pintar es lo guardado: punto de comparación.
    this.formularioGuardado = this.firmaFormulario();
    this.actualizarAceptar();

    c.querySelector('#btn-enviar')?.addEventListener('click', () => void this.enviar());
    c.querySelectorAll<HTMLButtonElement>('[data-aceptar]').forEach((b) =>
      b.addEventListener('click', () => void this.consentir(b)),
    );
    c.querySelector('[data-ir-aviso]')?.addEventListener('click', (e) => {
      e.preventDefault();
      c.querySelector<HTMLElement>('#titulo-consentimiento')?.focus();
    });
    c.querySelector<HTMLButtonElement>('#btn-revocar')?.addEventListener('click', (e) => {
      void this.confirmarRetirarAprobacion(e.currentTarget as HTMLButtonElement);
    });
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
    this.actualizarAceptar();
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
        this.actualizarAceptar();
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

  /** El formulario como texto comparable (el orden de las tecnologías no cuenta). */
  private firmaFormulario(): string {
    const e = this.leerFormulario();
    return JSON.stringify({ ...e, tecnologias: [...e.tecnologias].sort((a, b) => a - b) });
  }

  private hayCambiosSinGuardar(): boolean {
    return Boolean(this.datos?.ficha) && this.firmaFormulario() !== this.formularioGuardado;
  }

  /** Con cambios sin guardar no se puede aprobar: primero se guarda. */
  private actualizarAceptar(): void {
    const sucio = this.hayCambiosSinGuardar();
    this.container
      .querySelectorAll<HTMLButtonElement>('[data-aceptar]')
      .forEach((b) => (b.disabled = sucio));
    const ayuda = this.container.querySelector<HTMLElement>('#ayuda-aceptar-cambios');
    if (ayuda) ayuda.hidden = !sucio;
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
    opciones: { ofrecerAceptar?: boolean; manejarError?: (err: unknown) => Promise<boolean> } = {},
  ): Promise<boolean> {
    if (boton) boton.disabled = true;
    try {
      this.datos = await fn();
      this.tecnologias = this.datos.ficha?.tecnologias ?? this.tecnologias;
      this.ofrecerAceptar = Boolean(opciones.ofrecerAceptar);
      showToast(exito, { type: 'success' });
      this.renderPagina();
      const oferta = this.container.querySelector<HTMLElement>('#oferta-aceptar');
      (oferta ?? this.container.querySelector<HTMLElement>('.ficha-estado'))?.focus();
      return true;
    } catch (err) {
      if (boton) boton.disabled = false;
      if (opciones.manejarError && (await opciones.manejarError(err))) return false;
      if (err instanceof ApiRequestError && err.code === 'ENLACE_INVALIDO') {
        // El servidor dice cuál enlace falló ("El enlace de la demo…").
        const campo = ENLACES.find((e) => err.message.includes(e.nombre));
        if (campo) {
          this.marcarError(campo.id, err.message);
          (this.container.querySelector(`#${campo.id}`) as HTMLInputElement).focus();
        }
      }
      showToast(mensajeDeError(err), { type: 'error' });
      if (err instanceof ApiRequestError && err.code && CODIGOS_DESFASADOS.has(err.code)) {
        await this.resincronizar();
      }
      return false;
    }
  }

  /**
   * La vista quedó vieja (otra sesión cambió la ficha): se vuelve a pedir y se
   * pinta con el estado real; el foco va al cuadro de estado, que lo explica.
   */
  private async resincronizar(foco = '.ficha-estado'): Promise<void> {
    try {
      this.datos = await obtenerMiFicha();
    } catch {
      return;
    }
    this.tecnologias = this.datos.ficha?.tecnologias ?? [];
    this.ofrecerAceptar = false;
    this.renderPagina();
    this.container.querySelector<HTMLElement>(foco)?.focus();
  }

  // ─── Errores junto al campo ──────────────────────────────────────────────

  private marcarError(id: string, mensaje: string): void {
    const input = this.container.querySelector(`#${id}`) as HTMLInputElement;
    const error = this.container.querySelector(`#${id}-error`) as HTMLElement;
    input.classList.add('is-invalid');
    input.setAttribute('aria-invalid', 'true');
    input.setAttribute('aria-describedby', error.id);
    error.textContent = mensaje;
    error.classList.remove('hidden');
  }

  private limpiarError(id: string): void {
    const input = this.container.querySelector(`#${id}`) as HTMLInputElement;
    const error = this.container.querySelector(`#${id}-error`) as HTMLElement;
    input.classList.remove('is-invalid');
    input.removeAttribute('aria-invalid');
    input.removeAttribute('aria-describedby');
    error.textContent = '';
    error.classList.add('hidden');
  }

  /** Valida nombre y enlaces; marca cada error junto a su campo y enfoca el primero. */
  private validarFormulario(): boolean {
    const valor = (id: string) =>
      (this.container.querySelector(`#${id}`) as HTMLInputElement).value;
    const errores: [string, string | null][] = [
      [
        'fi-nombre',
        valor('fi-nombre').trim().length < 3 ? 'El nombre debe tener al menos 3 caracteres.' : null,
      ],
      ...ENLACES.map(
        (e) => [e.id, errorDeEnlace(valor(e.id), e.nombre)] as [string, string | null],
      ),
    ];
    let primero: string | null = null;
    for (const [id, mensaje] of errores) {
      if (mensaje) {
        this.marcarError(id, mensaje);
        primero ??= id;
      } else {
        this.limpiarError(id);
      }
    }
    if (primero) (this.container.querySelector(`#${primero}`) as HTMLInputElement).focus();
    return primero === null;
  }

  private async guardar(): Promise<void> {
    if (!this.validarFormulario()) {
      showToast('Revisa los campos marcados.', { type: 'error' });
      return;
    }
    const entrada = this.leerFormulario();
    const boton = this.container.querySelector<HTMLButtonElement>('#form-ficha [type="submit"]');
    await this.accion(boton, () => guardarMiFicha(entrada), 'Ficha guardada.', {
      ofrecerAceptar: true,
    });
  }

  private async enviar(): Promise<void> {
    await this.accion(
      this.container.querySelector<HTMLButtonElement>('#btn-enviar'),
      enviarMiFicha,
      'Ficha enviada a revisión. Tu mentor la revisará.',
    );
  }

  /**
   * Aprueba lo que se está viendo: manda la referencia que vino con esta vista.
   * Si la ficha o el aviso cambió mientras se leía (409), se recarga el
   * contenido, se anuncia el cambio y NO se aprueba solo: hay que revisarlo y
   * volver a pulsar.
   */
  private async consentir(boton: HTMLButtonElement): Promise<void> {
    const referencia = this.datos?.referencia_contenido;
    if (!referencia || this.hayCambiosSinGuardar()) {
      this.actualizarAceptar();
      return;
    }
    await this.accion(boton, () => darConsentimiento(referencia), 'Aprobaste la ficha.', {
      manejarError: async (err) => {
        if (!(err instanceof ApiRequestError) || err.code !== 'FICHA_CAMBIO_AL_ACEPTAR') {
          return false;
        }
        await this.resincronizar('#titulo-consentimiento');
        // El aviso sale por el contenedor de avisos (aria-live, siempre en la
        // página), así el lector de pantalla lo anuncia aunque se repinte todo.
        showToast(`${err.message} Ya se muestra la versión actual; tu aprobación no se guardó.`, {
          type: 'error',
        });
        return true;
      },
    });
  }

  /**
   * Antes de retirar la aprobación se vuelve a pedir la ficha: un compañero
   * pudo retirar la suya con esta página abierta, y el diálogo debe decir si
   * ESTE retiro la regresa a borrador.
   */
  private async confirmarRetirarAprobacion(boton: HTMLButtonElement): Promise<void> {
    boton.disabled = true;
    let actual: MiFicha;
    try {
      actual = await obtenerMiFicha();
    } catch (err) {
      showToast(mensajeDeError(err), { type: 'error' });
      return;
    } finally {
      boton.disabled = false;
    }
    if (!boton.isConnected) return;
    const estado = actual.ficha?.estado_publicacion;
    const enJuego = estado === 'publicada' || estado === 'en_revision';
    const regresa = actual.retirar_regresa_a_borrador;
    const deja = estado === 'publicada' ? 'dejará de ser pública' : 'dejará de estar en revisión';
    let efecto = '';
    if (regresa) {
      efecto = `<p class="info-box" id="retiro-efecto">
          <span class="material-symbols-outlined" aria-hidden="true">warning</span>
          <span><strong>Con este retiro el equipo se queda sin mayoría: la ficha ${deja} de inmediato y
            volverá a borrador.</strong> Para publicarla otra vez habrá que reunir la mayoría, enviarla a
            revisión y que tu mentor o la coordinación dé el visto bueno.</span>
        </p>`;
    } else if (enJuego) {
      efecto = `<p id="retiro-efecto">Por ahora el equipo conserva la mayoría sin tu aprobación.</p>`;
    }
    const regla = enJuego
      ? `<p>Si queda la mayoría, la ficha sigue igual. Si se pierde, deja de ser pública o de estar en
          revisión de inmediato y vuelve a borrador; así es como el equipo puede editarla. Tu nombre aparece
          en la ficha mientras esté publicada, aunque retires tu aprobación.</p>`
      : `<p>Sin la mayoría del equipo, la ficha no se puede enviar a revisión. Si la mayoría la aprueba y se
          publica, tu nombre aparecerá en ella aunque retires tu aprobación.</p>`;
    const modal = new Modal({
      id: 'modal-retirar-aprobacion',
      title: 'Retirar mi aprobación',
      confirmLabel: regresa ? 'Retirar y volver a borrador' : 'Retirar mi aprobación',
      confirmClass: 'btn--danger',
      contentHtml: `${efecto}${regla}
        <p class="text-muted">Después no recibirás avisos para aprobarla otra vez, aunque la ficha cambie.
          Puedes volver a aprobarla cuando quieras desde Mi vitrina.</p>`,
      onConfirm: async (m) => {
        m.setLoading(true);
        await this.accion(null, revocarConsentimiento, 'Retiraste tu aprobación.');
        m.close();
        m.destroy();
      },
    });
    // Al deshabilitarlo perdió el foco: sin esto, Cancelar no sabría a dónde
    // devolverlo.
    boton.focus();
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
      this.ofrecerAceptar = false;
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
