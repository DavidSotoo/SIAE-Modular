// Fichas de proyecto (vitrina, Fase 2): edición por el equipo, aprobación de
// la mayoría de sus integrantes, revisión del mentor y coordinación.
// (En la base y en el código la aprobación del equipo se llama consentimiento.)
//
// Reglas:
//   - Una ficha no histórica solo existe para un proyecto 'registrado'. El
//     folio que se muestra es el que emitió la coordinación; aquí nunca se genera.
//   - El equipo edita solo en borrador o rechazada.
//   - Enviar a revisión y aprobar exigen la mayoría de los integrantes
//     actuales (aprobacionEquipo.service) con su aprobación vigente: versión
//     actual del aviso, misma huella del contenido y sin fotos nuevas del
//     equipo después de aprobar (#36; consentimiento.model y huellaFicha.service).
//   - Aprobar (el equipo) exige la referencia de lo que la persona vio (GET mi-ficha). Si
//     la ficha o el aviso cambió mientras lo leía: 409 y no se guarda nada.
//   - Publica el mentor asignado (projects.id_mentor) o la coordinación.
//   - En revisión o publicada, si se pierde la mayoría (alguien retira su
//     aprobación o entra un integrante) vuelve a borrador en la misma
//     transacción, con la fila de la ficha bloqueada. El equipo no la retira de
//     otra forma; la coordinación sí puede (accionCoordinacion).
//   - Orden de bloqueo en todos los flujos: proyecto → ficha → usuarios. Los de
//     este archivo empiezan en la ficha; el único que bloquea el proyecto y los
//     usuarios es aceptar a un integrante (teamRequest.service).
// Toda transición queda en vitrina_auditoria (entidad 'ficha').
//   - Los avisos (notificacion.service) van en la misma transacción que el
//     cambio; sus correos se programan después del COMMIT.
import type pg from 'pg';
import { withSnapshot, withTransaction } from '../config/db.js';
import {
  actualizarDatosFicha,
  bloquearFicha,
  bloquearFichaDeProyecto,
  cambiarDestacado,
  cambiarEstadoFicha,
  contarSkillsExistentes,
  esIntegrante,
  existeArea,
  insertarFicha,
  insertarHistorico,
  listarEnRevision,
  listarTodasLasFichas,
  nombreDeArea,
  obtenerFicha,
  obtenerFichaDeProyecto,
  obtenerProyectoDeFicha,
  proyectoDeIntegrante,
  reemplazarTecnologias,
  slugsDeFichaParecidos,
  tecnologiasDeFicha,
  type CambioEstadoFicha,
  type DatosFicha,
  type EstadoFicha,
  type FichaConProyectoRow,
  type FichaRow,
  type ProyectoDeFichaRow,
  type TecnologiaRow,
} from '../models/ficha.model.js';
import {
  historialDeConsentimientos,
  integrantesConConsentimiento,
  otorgarConsentimiento,
  registrarEventoConsentimiento,
  revocarConsentimiento,
  type EstadoConsentimiento,
  type EventoConsentimientoRow,
  type IntegranteConsentimientoRow,
  type MotivoDesactualizado,
} from '../models/consentimiento.model.js';
import { resumirAprobacion, type ResumenAprobacion } from './aprobacionEquipo.service.js';
import { huellaActual, huellaDeContenido, referenciaActual } from './huellaFicha.service.js';
import {
  agendaAdminDeEvento,
  estadosDeFichas,
  reemplazarAgenda,
  type AgendaAdminRow,
} from '../models/fichaPublica.model.js';
import { bloquearEvento } from '../models/evento.model.js';
import { listarMediaDeFicha, type MediaRow } from '../models/media.model.js';
import {
  historialDe,
  insertarAuditoria,
  type RegistroAuditoria,
} from '../models/vitrinaAuditoria.model.js';
import type { Rol } from '../models/user.model.js';
import { asegurarTransicionFicha } from './vitrinaEstados.service.js';
import { elegirSlugLibre, esChoqueDeSlug, generarSlugBase } from './slug.service.js';
import { normalizarTexto, validarCiclo } from './vitrinaValidacion.service.js';
import {
  avisarConsentimientoPendiente,
  avisarFichaCambios,
  avisarFichaEnRevision,
  avisarFichaPublicada,
  avisarFichaRetirada,
  avisarFichaSinMayoria,
  omitirConsentimientoPendienteSuperado,
  type CausaSinMayoria,
  type FichaParaAviso,
} from './notificacion.service.js';
import { programarEnvio } from './correo.service.js';
import { AppError, badRequest, conflict, forbidden, notFound } from '../utils/errors.js';

// ─── Constantes ────────────────────────────────────────────────────────────

export const MAX_FOTOS_FICHA = 8;
export const MAX_POSTERS_FICHA = 1;
export const MAX_TECNOLOGIAS = 15;
const MAX_RESUMEN = 600;
const MAX_TEXTO_LARGO = 3000;
const MAX_MOTIVO = 1000;
const MAX_MOTIVO_DESTACADO = 300;
const MAX_INTEGRANTES_TEXTO = 1000;
const MAX_MENTOR_TEXTO = 200;
const MAX_URL = 500;

/** Estados en los que el equipo puede editar la ficha y subirle fotos. */
const ESTADOS_EDITABLES: readonly EstadoFicha[] = ['borrador', 'rechazada'];

/**
 * Aviso que se muestra antes de aprobar. Si el texto cambia, sube la versión:
 * las aprobaciones de versiones anteriores dejan de contar para enviar o
 * publicar (las fichas ya publicadas siguen publicadas).
 * v3: basta la mayoría del equipo y aparecen los nombres de todos, aunque
 * alguien no apruebe.
 */
export const AVISO_CONSENTIMIENTO = {
  version: '2026-12-v3',
  texto:
    'La ficha de tu proyecto modular será pública en la vitrina del CUCEI: cualquier persona ' +
    'podrá verla sin iniciar sesión. Aparecerán los nombres completos de todos los integrantes ' +
    'del equipo, aunque alguien no la apruebe, junto con el contenido de la ficha, el nombre ' +
    'del mentor y las fotos aprobadas por la coordinación. No se publica tu correo ni tu ' +
    'código de alumno. Para enviarla a revisión y publicarla basta con que la apruebe la ' +
    'mayoría del equipo (más de la mitad de los integrantes); después la aprueba el mentor o ' +
    'la coordinación. Al aprobar confirmas que revisaste el contenido guardado. Si el ' +
    'contenido cambia o el equipo sube una foto nueva, se aprueba otra vez. Puedes retirar tu ' +
    'aprobación cuando quieras: la ficha sigue igual mientras quede la mayoría; si se pierde, ' +
    'deja de ser pública de inmediato y vuelve a borrador. Para pedir que se quite una foto, o ' +
    'si tienes dudas sobre tu nombre, acude a la coordinación de proyectos modulares.',
} as const;

let versionAvisoVigente: string = AVISO_CONSENTIMIENTO.version;

export function versionAviso(): string {
  return versionAvisoVigente;
}

/** Solo pruebas: simula un cambio en el texto del aviso. */
export function fijarVersionAvisoParaPruebas(version: string | null): void {
  versionAvisoVigente = version ?? AVISO_CONSENTIMIENTO.version;
}

// ─── Tipos de entrada y salida ─────────────────────────────────────────────

export interface Actor {
  id: number;
  rol: Rol;
}

export interface EntradaFicha {
  nombre: string;
  resumen?: string | null;
  problema?: string | null;
  solucion?: string | null;
  id_area?: number | null;
  ciclo?: string | null;
  demo_url?: string | null;
  repo_url?: string | null;
  video_url?: string | null;
  tecnologias?: number[];
}

export interface EntradaHistorico extends EntradaFicha {
  integrantes_texto?: string | null;
  mentor_texto?: string | null;
  historico_con_nombres: boolean;
}

export type AccionAdminFicha = 'retirar' | 'restaurar' | 'destacar' | 'quitar_destacado';

export interface EntradaAgenda {
  id_ficha: number;
  horario?: string | null;
  sala?: string | null;
}

/**
 * Estado de la aprobación que ve OTRA persona (compañero o mentor): que
 * alguien la retiró nunca sale de la API para otros; se ve como "pendiente"
 * (no ha aprobado), sin fecha ni motivo que permita deducirlo.
 */
export type EstadoConsentimientoVisible = Exclude<EstadoConsentimiento, 'revocado'>;

/** Integrante tal como lo ve su equipo (sin ids ni correos). */
export interface IntegranteVisible {
  nombre: string;
  es_lider: boolean;
  es_yo: boolean;
  /** 'revocado' solo para la propia persona (es_yo). */
  estado: EstadoConsentimiento;
  vigente: boolean;
  /** Fecha de la aceptación (vigente o de una versión anterior); null en otro caso. */
  otorgado_en: string | null;
  /** Por qué quedó desactualizado; solo para la propia persona, vacío para los demás. */
  motivos: MotivoDesactualizado[];
}

/** Integrante tal como lo ve el mentor en sus revisiones. */
export interface IntegranteRevision {
  nombre: string;
  estado: EstadoConsentimientoVisible;
  vigente: boolean;
}

export interface FichaDeEquipo {
  id_ficha: number;
  slug: string;
  nombre: string;
  resumen: string | null;
  problema: string | null;
  solucion: string | null;
  id_area: number | null;
  area: string | null;
  ciclo: string | null;
  demo_url: string | null;
  repo_url: string | null;
  video_url: string | null;
  estado_publicacion: EstadoFicha;
  motivo_rechazo: string | null;
  publicada_en: string | null;
  slug_congelado: boolean;
  tecnologias: TecnologiaRow[];
}

export interface MiFicha {
  proyecto: {
    titulo: string;
    descripcion: string | null;
    estado: string;
    folio: string | null;
    mentor: string | null;
    puede_tener_ficha: boolean;
  };
  ficha: FichaDeEquipo | null;
  integrantes: IntegranteVisible[];
  /** Avance hacia la mayoría (aprobacionEquipo.service). */
  aprobacion: ResumenAprobacion;
  /** true si retirar la aprobación propia ahora regresaría la ficha a borrador. */
  retirar_regresa_a_borrador: boolean;
  /** Lo que falta llenar para poder enviarla; vacío si está completa o sin ficha. */
  campos_faltantes: string[];
  aviso: { version: string; texto: string };
  /**
   * Referencia de lo que esta respuesta muestra (versión del aviso, contenido
   * y fotos que cuentan). POST consentimiento la exige. null sin ficha.
   */
  referencia_contenido: string | null;
  fotos: MediaRow[];
  limites: { fotos: number; posters: number };
}

export interface FichaEnRevision {
  id_ficha: number;
  slug: string;
  nombre: string;
  resumen: string | null;
  problema: string | null;
  solucion: string | null;
  ciclo: string | null;
  area: string | null;
  demo_url: string | null;
  repo_url: string | null;
  video_url: string | null;
  proyecto_titulo: string | null;
  folio: string | null;
  mentor: string | null;
  enviada_en: string;
  integrantes: IntegranteRevision[];
  aprobacion: ResumenAprobacion;
  tecnologias: string[];
  fotos_pendientes: number;
}

export interface FichaCoordinacion extends FichaConProyectoRow {
  historial: RegistroAuditoria[];
}

// ─── Validación ────────────────────────────────────────────────────────────

function textoAcotado(
  valor: string | null | undefined,
  max: number,
  mensaje: string,
  codigo: string,
): string | null {
  const t = normalizarTexto(valor);
  if (t !== null && t.length > max) throw badRequest(mensaje, codigo);
  return t;
}

const NOMBRES_ENLACE = {
  demo_url: 'de la demo',
  repo_url: 'del repositorio',
  video_url: 'del video',
} as const;

/** Solo https, con dominio y sin usuario ni contraseña embebidos. */
function validarEnlace(
  valor: string | null | undefined,
  campo: keyof typeof NOMBRES_ENLACE,
): string | null {
  const t = normalizarTexto(valor);
  if (t === null) return null;
  const mensaje = `El enlace ${NOMBRES_ENLACE[campo]} debe ser una dirección https:// válida`;
  if (t.length > MAX_URL) throw badRequest(mensaje, 'ENLACE_INVALIDO');
  let url: URL;
  try {
    url = new URL(t);
  } catch {
    throw badRequest(mensaje, 'ENLACE_INVALIDO');
  }
  if (url.protocol !== 'https:' || !url.hostname.includes('.') || url.username || url.password) {
    throw badRequest(mensaje, 'ENLACE_INVALIDO');
  }
  return url.toString();
}

async function validarDatos(
  e: EntradaFicha,
): Promise<{ datos: DatosFicha; tecnologias: number[] }> {
  const nombre = e.nombre.trim();
  if (nombre.length < 3 || nombre.length > 200) {
    throw badRequest('El nombre debe tener entre 3 y 200 caracteres', 'NOMBRE_INVALIDO');
  }
  const resumen = textoAcotado(
    e.resumen,
    MAX_RESUMEN,
    `El resumen no puede pasar de ${MAX_RESUMEN} caracteres`,
    'RESUMEN_INVALIDO',
  );
  const problema = textoAcotado(
    e.problema,
    MAX_TEXTO_LARGO,
    `El problema no puede pasar de ${MAX_TEXTO_LARGO} caracteres`,
    'PROBLEMA_INVALIDO',
  );
  const solucion = textoAcotado(
    e.solucion,
    MAX_TEXTO_LARGO,
    `La solución no puede pasar de ${MAX_TEXTO_LARGO} caracteres`,
    'SOLUCION_INVALIDA',
  );
  const ciclo = normalizarTexto(e.ciclo) === null ? null : validarCiclo(e.ciclo ?? '');

  const idArea = e.id_area ?? null;
  if (idArea !== null && !(await existeArea(idArea))) {
    throw badRequest('El área elegida no existe', 'AREA_INVALIDA');
  }

  const tecnologias = [...new Set(e.tecnologias ?? [])];
  if (tecnologias.length > MAX_TECNOLOGIAS) {
    throw badRequest(`Elige como máximo ${MAX_TECNOLOGIAS} tecnologías`, 'DEMASIADAS_TECNOLOGIAS');
  }
  if ((await contarSkillsExistentes(tecnologias)) !== tecnologias.length) {
    throw badRequest('Alguna de las tecnologías elegidas no existe', 'TECNOLOGIA_INVALIDA');
  }

  return {
    datos: {
      nombre,
      resumen,
      problema,
      solucion,
      id_area: idArea,
      ciclo,
      demo_url: validarEnlace(e.demo_url, 'demo_url'),
      repo_url: validarEnlace(e.repo_url, 'repo_url'),
      video_url: validarEnlace(e.video_url, 'video_url'),
    },
    tecnologias,
  };
}

type CamposMinimos = Pick<FichaRow, 'resumen' | 'problema' | 'solucion' | 'id_area' | 'ciclo'>;

/**
 * Lo mínimo para que una ficha se pueda revisar y publicar. Es la única
 * lista: la usan el envío a revisión, Mi vitrina y el aviso #7.
 */
function camposFaltantes(f: CamposMinimos): string[] {
  const faltan: string[] = [];
  if (!f.resumen) faltan.push('resumen');
  if (!f.problema) faltan.push('problema');
  if (!f.solucion) faltan.push('solución');
  if (f.id_area === null) faltan.push('área');
  if (!f.ciclo) faltan.push('ciclo');
  return faltan;
}

function asegurarFichaCompleta(f: CamposMinimos): void {
  const faltan = camposFaltantes(f);
  if (faltan.length > 0) {
    throw new AppError(
      `Completa estos campos antes de enviar: ${faltan.join(', ')}`,
      400,
      'FICHA_INCOMPLETA',
      { campos_faltantes: faltan },
    );
  }
}

// ─── Utilidades internas ───────────────────────────────────────────────────

/** Devuelve el id_auditoria (identifica el evento en las llaves de los avisos). */
async function auditar(
  idFicha: number,
  de: EstadoFicha | null,
  a: EstadoFicha,
  idUsuario: number,
  comentario: string | null,
  client: pg.PoolClient,
): Promise<number> {
  return insertarAuditoria(
    {
      entidad: 'ficha',
      idEntidad: idFicha,
      estadoAnterior: de,
      estadoNuevo: a,
      idUsuario,
      comentario,
    },
    client,
  );
}

/** Valida la transición, la aplica y la audita. Devuelve el id_auditoria. */
async function transicionar(
  ficha: FichaRow,
  cambio: CambioEstadoFicha,
  idUsuario: number,
  comentario: string | null,
  client: pg.PoolClient,
): Promise<number> {
  asegurarTransicionFicha(ficha.estado_publicacion, cambio.estado);
  await cambiarEstadoFicha(ficha.id_ficha, cambio, client);
  return auditar(
    ficha.id_ficha,
    ficha.estado_publicacion,
    cambio.estado,
    idUsuario,
    comentario,
    client,
  );
}

/** Integrantes actuales con su aprobación frente a la ficha guardada. */
async function equipoConAprobacion(
  idProyecto: number,
  ficha: FichaRow,
  client: pg.PoolClient,
): Promise<IntegranteConsentimientoRow[]> {
  return integrantesConConsentimiento(
    idProyecto,
    ficha.id_ficha,
    versionAviso(),
    await huellaActual(ficha, client),
    client,
  );
}

/**
 * Exige que la mayoría del equipo tenga su aprobación vigente (regla #36).
 * Responde cuántas van y cuántas se necesitan, sin nombres: nadie en
 * particular es indispensable. Se llama con la fila de la ficha bloqueada.
 */
async function asegurarMayoria(
  idProyecto: number,
  ficha: FichaRow,
  client: pg.PoolClient,
): Promise<void> {
  const aprobacion = resumirAprobacion(await equipoConAprobacion(idProyecto, ficha, client));
  if (!aprobacion.suficiente) {
    throw new AppError(
      `Faltan aprobaciones del equipo: van ${aprobacion.aprobadas} de ${aprobacion.integrantes} y se necesitan ${aprobacion.necesarias}.`,
      409,
      'CONSENTIMIENTO_INCOMPLETO',
      { aprobacion },
    );
  }
}

const COMENTARIO_SIN_MAYORIA: Record<CausaSinMayoria, string> = {
  retiro:
    'Un integrante retiró su aprobación y el equipo perdió la mayoría: la ficha vuelve a borrador',
  equipo:
    'Cambió el número de integrantes y el equipo perdió la mayoría: la ficha vuelve a borrador',
};

/**
 * En revisión o publicada y sin mayoría vigente: vuelve a borrador en la misma
 * transacción, con el #11. Con mayoría (o en otro estado) no hace nada ni
 * avisa. Se llama con la fila de la ficha bloqueada y después del cambio que
 * pudo quitar la mayoría. Devuelve true si la regresó.
 */
async function regresarSiNoHayMayoria(
  ficha: FichaRow,
  e: { causa: CausaSinMayoria; actor: number; sinAvisarA: number },
  client: pg.PoolClient,
): Promise<boolean> {
  const anterior = ficha.estado_publicacion;
  if (ficha.id_proyecto === null) return false;
  if (anterior !== 'en_revision' && anterior !== 'publicada') return false;
  const aprobacion = resumirAprobacion(await equipoConAprobacion(ficha.id_proyecto, ficha, client));
  if (aprobacion.suficiente) return false;
  const idAuditoria = await transicionar(
    ficha,
    { estado: 'borrador', aprobadaPor: null },
    e.actor,
    COMENTARIO_SIN_MAYORIA[e.causa],
    client,
  );
  await avisarFichaSinMayoria(client, {
    ficha: paraAviso(ficha),
    id_auditoria: idAuditoria,
    actor: e.sinAvisarA,
    estadoAnterior: anterior,
    causa: e.causa,
    aprobacion,
  });
  return true;
}

async function proyectoDelAlumno(
  idUsuario: number,
  client?: pg.PoolClient,
): Promise<ProyectoDeFichaRow> {
  const proyecto = await proyectoDeIntegrante(idUsuario, client);
  if (!proyecto) throw notFound('No perteneces a ningún proyecto', 'SIN_PROYECTO');
  return proyecto;
}

function asegurarRegistrado(proyecto: ProyectoDeFichaRow): void {
  if (proyecto.estado_actual !== 'registrado') {
    throw conflict(
      'Solo un proyecto en estado Registrado puede tener ficha en la vitrina',
      'PROYECTO_NO_REGISTRADO',
    );
  }
}

function asegurarEditable(ficha: FichaRow): void {
  if (!ESTADOS_EDITABLES.includes(ficha.estado_publicacion)) {
    throw conflict(
      'Solo puedes editar la ficha mientras está en borrador o rechazada',
      'FICHA_NO_EDITABLE',
    );
  }
}

/** Slug nuevo mientras no se haya publicado nunca; después queda congelado. */
async function slugPara(
  ficha: FichaRow | null,
  nombre: string,
  client: pg.PoolClient,
): Promise<string> {
  if (ficha && (ficha.publicada_en !== null || ficha.nombre === nombre)) return ficha.slug;
  const base = generarSlugBase(nombre, 'proyecto');
  const ocupados = (await slugsDeFichaParecidos(base, client)).filter((s) => s !== ficha?.slug);
  return elegirSlugLibre(base, ocupados);
}

/** Reintenta si dos altas simultáneas eligen el mismo slug. */
async function conReintentoDeSlug<T>(fn: () => Promise<T>): Promise<T> {
  for (let intento = 0; intento < 5; intento++) {
    try {
      return await fn();
    } catch (err) {
      if (!esChoqueDeSlug(err, 'vitrina_fichas_slug_key')) throw err;
    }
  }
  throw conflict('No se pudo generar un identificador único para la ficha, intenta de nuevo');
}

async function aFichaDeEquipo(f: FichaRow, db: pg.PoolClient): Promise<FichaDeEquipo> {
  // Secuencial: un mismo client no admite consultas en paralelo.
  const tecnologias = await tecnologiasDeFicha(f.id_ficha, db);
  const area = await nombreDeArea(f.id_area, db);
  return {
    id_ficha: f.id_ficha,
    slug: f.slug,
    nombre: f.nombre,
    resumen: f.resumen,
    problema: f.problema,
    solucion: f.solucion,
    id_area: f.id_area,
    area,
    ciclo: f.ciclo,
    demo_url: f.demo_url,
    repo_url: f.repo_url,
    video_url: f.video_url,
    estado_publicacion: f.estado_publicacion,
    motivo_rechazo: f.motivo_rechazo,
    publicada_en: f.publicada_en ? f.publicada_en.toISOString() : null,
    slug_congelado: f.publicada_en !== null,
    tecnologias,
  };
}

function paraAviso(f: FichaRow): FichaParaAviso {
  return { id_ficha: f.id_ficha, id_proyecto: f.id_proyecto, nombre: f.nombre, slug: f.slug };
}

/**
 * Lo que ve otra persona de la aprobación de un integrante. "La retiró" se
 * muestra como "no ha aprobado", igual que quien no ha respondido: ni la
 * fecha ni el motivo permiten distinguirlos.
 */
function estadoParaOtros(i: IntegranteConsentimientoRow): EstadoConsentimientoVisible {
  return i.estado === 'revocado' ? 'pendiente' : i.estado;
}

function aIntegranteVisible(i: IntegranteConsentimientoRow, idYo: number): IntegranteVisible {
  const esYo = i.id_usuario === idYo;
  const estado = esYo ? i.estado : estadoParaOtros(i);
  const conFecha = (estado === 'aceptado' || estado === 'desactualizado') && i.otorgado_en;
  return {
    nombre: i.nombre,
    es_lider: i.es_lider,
    es_yo: esYo,
    estado,
    vigente: i.vigente,
    otorgado_en: conFecha ? i.otorgado_en!.toISOString() : null,
    motivos: esYo ? i.motivos : [],
  };
}

/**
 * #7 con la ficha ya completa (misma regla que el envío): avisa a quien no
 * ha respondido y a quien aceptó una versión anterior. Con la ficha
 * incompleta todavía no hay nada que aceptar. Recibe la ficha releída DESPUÉS
 * del cambio (con la fila bloqueada), en la misma transacción.
 * La usan guardarMiFicha y el registro de una foto del equipo (media.service).
 */
export async function avisarConsentimientoSiCompleta(
  ficha: FichaRow,
  actor: number,
  client: pg.PoolClient,
): Promise<number[]> {
  if (ficha.id_proyecto === null || camposFaltantes(ficha).length > 0) return [];
  return avisarConsentimientoPendiente(client, {
    ficha: paraAviso(ficha),
    version: versionAviso(),
    huella: await huellaActual(ficha, client),
    actor,
  });
}

// ─── Alumno: mi ficha ──────────────────────────────────────────────────────

/**
 * Todo sale de UNA foto de la base (withSnapshot): el contenido, las fotos y
 * la referencia que POST consentimiento exige describen exactamente lo mismo,
 * aunque alguien guarde mientras se arma la respuesta.
 */
export async function obtenerMiFicha(idUsuario: number): Promise<MiFicha> {
  return withSnapshot((client) => armarMiFicha(idUsuario, client));
}

async function armarMiFicha(idUsuario: number, client: pg.PoolClient): Promise<MiFicha> {
  const proyecto = await proyectoDelAlumno(idUsuario, client);
  const ficha = await obtenerFichaDeProyecto(proyecto.id_proyecto, client);
  const version = versionAviso();
  const huella = ficha ? await huellaActual(ficha, client) : null;
  const integrantes = await integrantesConConsentimiento(
    proyecto.id_proyecto,
    ficha?.id_ficha ?? null,
    version,
    huella,
    client,
  );
  // ¿Seguiría la mayoría sin mi aprobación? Con la misma función de siempre.
  const sinMi = integrantes.map((i) => ({ vigente: i.vigente && i.id_usuario !== idUsuario }));
  const enJuego =
    ficha?.estado_publicacion === 'en_revision' || ficha?.estado_publicacion === 'publicada';
  const fichaDeEquipo = ficha ? await aFichaDeEquipo(ficha, client) : null;
  const fotos = ficha ? await listarMediaDeFicha(ficha.id_ficha, client) : [];
  const referencia =
    ficha && huella ? await referenciaActual(ficha, version, huella, client) : null;
  return {
    proyecto: {
      titulo: proyecto.titulo,
      descripcion: proyecto.descripcion,
      estado: proyecto.estado_actual,
      folio: proyecto.codigo_folio,
      mentor: proyecto.mentor_nombre,
      puede_tener_ficha: proyecto.estado_actual === 'registrado',
    },
    ficha: fichaDeEquipo,
    integrantes: integrantes.map((i) => aIntegranteVisible(i, idUsuario)),
    aprobacion: resumirAprobacion(integrantes),
    retirar_regresa_a_borrador: enJuego && !resumirAprobacion(sinMi).suficiente,
    campos_faltantes: ficha ? camposFaltantes(ficha) : [],
    aviso: { version, texto: AVISO_CONSENTIMIENTO.texto },
    referencia_contenido: referencia,
    fotos,
    limites: { fotos: MAX_FOTOS_FICHA, posters: MAX_POSTERS_FICHA },
  };
}

/**
 * Crea o actualiza la ficha del equipo. Solo en borrador o rechazada; una
 * ficha retirada que se vuelve a editar regresa a borrador (queda auditado).
 */
export async function guardarMiFicha(idUsuario: number, entrada: EntradaFicha): Promise<MiFicha> {
  const { datos, tecnologias } = await validarDatos(entrada);

  /** #7 sobre la ficha tal como quedó guardada (releída en la transacción). */
  const avisarSiCompleta = async (idFicha: number, client: pg.PoolClient) =>
    avisarConsentimientoSiCompleta((await obtenerFicha(idFicha, client))!, idUsuario, client);

  const correos = await conReintentoDeSlug(() =>
    withTransaction(async (client) => {
      const proyecto = await proyectoDelAlumno(idUsuario, client);
      asegurarRegistrado(proyecto);
      const actual = await bloquearFichaDeProyecto(proyecto.id_proyecto, client);
      const slug = await slugPara(actual, datos.nombre, client);

      if (!actual) {
        const nueva = await insertarFicha(proyecto.id_proyecto, slug, datos, client);
        await reemplazarTecnologias(nueva.id_ficha, tecnologias, client);
        await auditar(
          nueva.id_ficha,
          null,
          'borrador',
          idUsuario,
          'Ficha creada por el equipo',
          client,
        );
        return avisarSiCompleta(nueva.id_ficha, client);
      }

      if (actual.estado_publicacion === 'retirada') {
        await transicionar(
          actual,
          { estado: 'borrador' },
          idUsuario,
          'El equipo retomó la ficha retirada',
          client,
        );
      } else {
        asegurarEditable(actual);
      }
      await actualizarDatosFicha(actual.id_ficha, slug, datos, client);
      await reemplazarTecnologias(actual.id_ficha, tecnologias, client);
      return avisarSiCompleta(actual.id_ficha, client);
    }),
  );
  programarEnvio(correos);
  return obtenerMiFicha(idUsuario);
}

/** borrador | rechazada -> en_revision, con la ficha completa y la mayoría del equipo. */
export async function enviarMiFicha(idUsuario: number): Promise<MiFicha> {
  const correos = await withTransaction(async (client) => {
    const proyecto = await proyectoDelAlumno(idUsuario, client);
    asegurarRegistrado(proyecto);
    const ficha = await bloquearFichaDeProyecto(proyecto.id_proyecto, client);
    if (!ficha) throw notFound('Tu equipo todavía no tiene ficha', 'SIN_FICHA');
    asegurarTransicionFicha(ficha.estado_publicacion, 'en_revision');
    asegurarFichaCompleta(ficha);
    await asegurarMayoria(proyecto.id_proyecto, ficha, client);
    const idAuditoria = await transicionar(
      ficha,
      { estado: 'en_revision', motivoRechazo: null },
      idUsuario,
      'Enviada a revisión por el equipo',
      client,
    );
    return avisarFichaEnRevision(client, {
      ficha: paraAviso(ficha),
      id_auditoria: idAuditoria,
      actor: idUsuario,
    });
  });
  programarEnvio(correos);
  return obtenerMiFicha(idUsuario);
}

export const MENSAJE_FICHA_CAMBIO =
  'La ficha o el aviso cambió mientras lo revisabas. Revísalo de nuevo antes de aprobar.';

/**
 * Otorga (o renueva) el consentimiento propio sobre lo que la persona vio.
 * `referencia` es la que devolvió GET mi-ficha; se compara con la referencia
 * actual calculada con la fila de la ficha BLOQUEADA (guardar y subir fotos
 * bloquean la misma fila): si la ficha, sus fotos o el aviso cambiaron
 * mientras la persona leía, 409 y no se guarda nada. La fila vigente y el
 * evento del historial (con la huella) van en la misma transacción.
 * Se puede aceptar en cualquier estado, también en revisión: así un
 * consentimiento desactualizado se renueva sin editar y el mentor puede aprobar.
 */
export async function darConsentimiento(
  idUsuario: number,
  referencia: string | null | undefined,
): Promise<MiFicha> {
  if (!referencia) {
    throw badRequest(
      'Recarga la página para revisar la versión actual de la ficha antes de aprobar.',
      'REFERENCIA_REQUERIDA',
    );
  }
  await withTransaction(async (client) => {
    const proyecto = await proyectoDelAlumno(idUsuario, client);
    const ficha = await bloquearFichaDeProyecto(proyecto.id_proyecto, client);
    if (!ficha) {
      throw notFound('Tu equipo todavía no tiene ficha: guárdala primero', 'SIN_FICHA');
    }
    const version = versionAviso();
    const huella = await huellaActual(ficha, client);
    if ((await referenciaActual(ficha, version, huella, client)) !== referencia) {
      throw conflict(MENSAJE_FICHA_CAMBIO, 'FICHA_CAMBIO_AL_ACEPTAR');
    }
    await otorgarConsentimiento(idUsuario, ficha.id_ficha, version, huella, client);
    await registrarEventoConsentimiento(
      idUsuario,
      ficha.id_ficha,
      'otorgado',
      version,
      huella,
      client,
    );
    await omitirConsentimientoPendienteSuperado(client, ficha.id_ficha, idUsuario);
  });
  return obtenerMiFicha(idUsuario);
}

/**
 * Retira la aprobación propia. Si queda la mayoría, la ficha sigue igual y no
 * hay aviso; si se pierde con la ficha en revisión o publicada, vuelve a
 * borrador en la misma transacción: el evento del historial, la fila vigente y
 * la auditoría van juntos.
 * La fila de la ficha se bloquea ANTES de tocar la aprobación: otro retiro o
 * una aprobación del mentor simultáneos esperan y, al leer de nuevo, ven este.
 */
export async function quitarConsentimiento(idUsuario: number): Promise<MiFicha> {
  await withTransaction(async (client) => {
    const proyecto = await proyectoDelAlumno(idUsuario, client);
    const ficha = await bloquearFichaDeProyecto(proyecto.id_proyecto, client);
    if (!ficha) throw notFound('Tu equipo todavía no tiene ficha', 'SIN_FICHA');
    const revocado = await revocarConsentimiento(idUsuario, ficha.id_ficha, client);
    if (revocado === null) {
      throw conflict('No tenías una aprobación activa para esta ficha', 'SIN_CONSENTIMIENTO');
    }
    // El evento guarda la versión y la huella de lo que se deja de aprobar.
    await registrarEventoConsentimiento(
      idUsuario,
      ficha.id_ficha,
      'revocado',
      revocado.version,
      revocado.huella,
      client,
    );
    await omitirConsentimientoPendienteSuperado(client, ficha.id_ficha, idUsuario);
    await regresarSiNoHayMayoria(
      ficha,
      { causa: 'retiro', actor: idUsuario, sinAvisarA: idUsuario },
      client,
    );
  });
  return obtenerMiFicha(idUsuario);
}

// ─── Cambio de integrantes (lo usa teamRequest.service) ────────────────────

/**
 * Alguien entró al equipo: su nombre aparece en la ficha y la mayoría se
 * calcula con el equipo nuevo. Si se pierde, la ficha vuelve a borrador (#11);
 * a quien entra se le avisa con el #7 si la ficha está completa.
 * Recibe la ficha ya BLOQUEADA en esta transacción (orden de bloqueo:
 * proyecto → ficha → usuarios) y se llama después de insertar al integrante.
 */
export async function revisarFichaTrasNuevoIntegrante(
  ficha: FichaRow,
  e: { idNuevo: number; actor: number },
  client: pg.PoolClient,
): Promise<number[]> {
  const regresada = await regresarSiNoHayMayoria(
    ficha,
    // A quien entra no se le manda el #11: nunca vio la ficha publicada.
    { causa: 'equipo', actor: e.actor, sinAvisarA: e.idNuevo },
    client,
  );
  if (ficha.estado_publicacion === 'retirada') return [];
  if (ficha.id_proyecto === null || camposFaltantes(ficha).length > 0) return [];
  return avisarConsentimientoPendiente(client, {
    ficha: paraAviso(ficha),
    version: versionAviso(),
    huella: await huellaActual(ficha, client),
    actor: null,
    nuevoIntegrante: {
      id: e.idNuevo,
      publicada: ficha.estado_publicacion === 'publicada' && !regresada,
    },
  });
}

// ─── Fotos de la ficha (las usa media.service) ─────────────────────────────

/**
 * Quién puede subir fotos a una ficha: la coordinación a cualquiera; un
 * alumno solo a la de su equipo, y solo mientras se puede editar.
 */
export async function asegurarPuedeSubirAFicha(
  idFicha: number,
  actor: Actor,
  client?: pg.PoolClient,
): Promise<FichaRow> {
  const ficha = client ? await bloquearFicha(idFicha, client) : await obtenerFicha(idFicha);
  if (!ficha) throw notFound('Ficha no encontrada');
  if (actor.rol === 'admin') return ficha;
  if (actor.rol !== 'alumno' || ficha.id_proyecto === null) {
    throw forbidden('Solo puedes subir fotos a la ficha de tu equipo');
  }
  if (!(await esIntegrante(actor.id, ficha.id_proyecto, client))) {
    throw forbidden('Solo puedes subir fotos a la ficha de tu equipo');
  }
  asegurarEditable(ficha);
  return ficha;
}

// ─── Mentor y coordinación: revisión ───────────────────────────────────────

function asegurarPuedeRevisar(actor: Actor, proyecto: ProyectoDeFichaRow | null): void {
  if (actor.rol === 'admin') return;
  if (actor.rol === 'mentor' && proyecto && proyecto.id_mentor === actor.id) return;
  throw forbidden(
    'Solo el mentor asignado al proyecto o la coordinación pueden revisar esta ficha',
  );
}

async function fichaParaRevisar(
  idFicha: number,
  actor: Actor,
  client: pg.PoolClient,
): Promise<{ ficha: FichaRow; proyecto: ProyectoDeFichaRow }> {
  const ficha = await bloquearFicha(idFicha, client);
  if (!ficha) throw notFound('Ficha no encontrada');
  const proyecto =
    ficha.id_proyecto === null ? null : await obtenerProyectoDeFicha(ficha.id_proyecto, client);
  asegurarPuedeRevisar(actor, proyecto);
  if (!proyecto) throw conflict('Los históricos no pasan por revisión', 'FICHA_HISTORICA');
  return { ficha, proyecto };
}

export async function listarRevisiones(actor: Actor): Promise<FichaEnRevision[]> {
  const filas = await listarEnRevision(actor.rol === 'admin' ? null : actor.id);
  return Promise.all(
    filas.map(async (f) => {
      const tecnologias = await tecnologiasDeFicha(f.id_ficha);
      const huella = huellaDeContenido(
        f,
        tecnologias.map((t) => t.id_skill),
      );
      const integrantes =
        f.id_proyecto === null
          ? []
          : await integrantesConConsentimiento(f.id_proyecto, f.id_ficha, versionAviso(), huella);
      return {
        id_ficha: f.id_ficha,
        slug: f.slug,
        nombre: f.nombre,
        resumen: f.resumen,
        problema: f.problema,
        solucion: f.solucion,
        ciclo: f.ciclo,
        area: f.area_nombre,
        demo_url: f.demo_url,
        repo_url: f.repo_url,
        video_url: f.video_url,
        proyecto_titulo: f.proyecto_titulo,
        folio: f.codigo_folio,
        mentor: f.mentor_nombre,
        enviada_en: f.updated_at.toISOString(),
        // Misma regla que el equipo; "la retiró" se ve como "no ha aprobado".
        integrantes: integrantes.map((i) => ({
          nombre: i.nombre,
          estado: estadoParaOtros(i),
          vigente: i.vigente,
        })),
        aprobacion: resumirAprobacion(integrantes),
        tecnologias: tecnologias.map((t) => t.nombre),
        fotos_pendientes: f.fotos_pendientes,
      };
    }),
  );
}

/** en_revision -> publicada. Vuelve a exigir la mayoría del equipo. */
export async function aprobarFicha(
  idFicha: number,
  actor: Actor,
): Promise<{ id_ficha: number; estado: EstadoFicha; slug: string }> {
  const { resultado, correos } = await withTransaction(async (client) => {
    const { ficha, proyecto } = await fichaParaRevisar(idFicha, actor, client);
    asegurarTransicionFicha(ficha.estado_publicacion, 'publicada');
    asegurarRegistrado(proyecto);
    await asegurarMayoria(proyecto.id_proyecto, ficha, client);
    const idAuditoria = await transicionar(
      ficha,
      { estado: 'publicada', aprobadaPor: actor.id, motivoRechazo: null, marcarPublicada: true },
      actor.id,
      actor.rol === 'admin' ? 'Aprobada por la coordinación' : 'Aprobada por el mentor',
      client,
    );
    const correos = await avisarFichaPublicada(client, {
      ficha: paraAviso(ficha),
      id_auditoria: idAuditoria,
      actor: actor.id,
    });
    const resultado = { id_ficha: ficha.id_ficha, estado: 'publicada' as const, slug: ficha.slug };
    return { resultado, correos };
  });
  programarEnvio(correos);
  return resultado;
}

/** en_revision -> rechazada. El motivo es obligatorio y lo ve el equipo. */
export async function rechazarFicha(
  idFicha: number,
  actor: Actor,
  motivo: string | null | undefined,
): Promise<{ id_ficha: number; estado: EstadoFicha }> {
  const texto = normalizarTexto(motivo);
  if (texto === null) {
    throw badRequest(
      'Escribe el motivo del rechazo para que el equipo sepa qué corregir',
      'MOTIVO_REQUERIDO',
    );
  }
  if (texto.length > MAX_MOTIVO) {
    throw badRequest(`El motivo no puede pasar de ${MAX_MOTIVO} caracteres`, 'MOTIVO_INVALIDO');
  }
  const { resultado, correos } = await withTransaction(async (client) => {
    const { ficha } = await fichaParaRevisar(idFicha, actor, client);
    const idAuditoria = await transicionar(
      ficha,
      { estado: 'rechazada', motivoRechazo: texto },
      actor.id,
      texto,
      client,
    );
    const correos = await avisarFichaCambios(client, {
      ficha: paraAviso(ficha),
      id_auditoria: idAuditoria,
      actor: actor.id,
      motivo: texto,
    });
    return { resultado: { id_ficha: ficha.id_ficha, estado: 'rechazada' as const }, correos };
  });
  programarEnvio(correos);
  return resultado;
}

// ─── Coordinación ──────────────────────────────────────────────────────────

export async function listarFichasCoordinacion(): Promise<FichaConProyectoRow[]> {
  return listarTodasLasFichas();
}

export async function obtenerFichaCoordinacion(idFicha: number): Promise<FichaCoordinacion> {
  const filas = await listarTodasLasFichas();
  const ficha = filas.find((f) => f.id_ficha === idFicha);
  if (!ficha) throw notFound('Ficha no encontrada');
  return { ...ficha, historial: await historialDe('ficha', idFicha) };
}

/**
 * Historial de consentimientos de una ficha para la coordinación: nombre,
 * acción, versión y fecha. Sin correos. Incluye a exintegrantes.
 */
export async function historialConsentimientosCoordinacion(
  idFicha: number,
): Promise<EventoConsentimientoRow[]> {
  if (!(await obtenerFicha(idFicha))) throw notFound('Ficha no encontrada');
  return historialDeConsentimientos(idFicha);
}

/**
 * Carga un proyecto histórico (anterior al sistema). Nace publicado. Los
 * nombres de integrantes y mentor solo se muestran si historico_con_nombres.
 */
export async function crearHistorico(entrada: EntradaHistorico, actor: Actor): Promise<FichaRow> {
  const { datos, tecnologias } = await validarDatos(entrada);
  if (!datos.ciclo) throw badRequest('El ciclo es obligatorio en un histórico', 'CICLO_INVALIDO');
  const historico = {
    integrantes_texto: textoAcotado(
      entrada.integrantes_texto,
      MAX_INTEGRANTES_TEXTO,
      `Los integrantes no pueden pasar de ${MAX_INTEGRANTES_TEXTO} caracteres`,
      'INTEGRANTES_INVALIDOS',
    ),
    mentor_texto: textoAcotado(
      entrada.mentor_texto,
      MAX_MENTOR_TEXTO,
      `El mentor no puede pasar de ${MAX_MENTOR_TEXTO} caracteres`,
      'MENTOR_INVALIDO',
    ),
    historico_con_nombres: entrada.historico_con_nombres,
  };

  return conReintentoDeSlug(() =>
    withTransaction(async (client) => {
      const slug = await slugPara(null, datos.nombre, client);
      const ficha = await insertarHistorico(slug, datos, historico, actor.id, client);
      await reemplazarTecnologias(ficha.id_ficha, tecnologias, client);
      await auditar(
        ficha.id_ficha,
        null,
        'publicada',
        actor.id,
        historico.historico_con_nombres
          ? 'Histórico cargado por la coordinación (con nombres)'
          : 'Histórico cargado por la coordinación (sin nombres)',
        client,
      );
      return ficha;
    }),
  );
}

/**
 * Acciones de la coordinación sobre cualquier ficha: retirar, restaurar un
 * histórico retirado, y marcar o quitar como destacada (solo publicadas).
 */
export async function accionCoordinacion(
  idFicha: number,
  accion: AccionAdminFicha,
  comentario: string | null | undefined,
  actor: Actor,
): Promise<FichaRow> {
  let correos: number[] = [];
  const resultado = await withTransaction(async (client) => {
    const ficha = await bloquearFicha(idFicha, client);
    if (!ficha) throw notFound('Ficha no encontrada');

    if (accion === 'retirar') {
      const texto = textoAcotado(
        comentario,
        MAX_MOTIVO,
        `El motivo no puede pasar de ${MAX_MOTIVO} caracteres`,
        'MOTIVO_INVALIDO',
      );
      const idAuditoria = await transicionar(
        ficha,
        { estado: 'retirada' },
        actor.id,
        texto ? `Retirada por la coordinación: ${texto}` : 'Retirada por la coordinación',
        client,
      );
      correos = await avisarFichaRetirada(client, {
        ficha: paraAviso(ficha),
        id_auditoria: idAuditoria,
        actor: actor.id,
        motivo: texto,
      });
    } else if (accion === 'restaurar') {
      if (!ficha.es_historico) {
        throw conflict(
          'Solo los históricos se restauran; la ficha de un equipo se vuelve a enviar a revisión',
          'SOLO_HISTORICOS',
        );
      }
      await transicionar(
        ficha,
        { estado: 'publicada', marcarPublicada: true },
        actor.id,
        'Histórico restaurado por la coordinación',
        client,
      );
    } else {
      const destacar = accion === 'destacar';
      if (destacar && ficha.estado_publicacion !== 'publicada') {
        throw conflict('Solo se puede destacar una ficha publicada', 'FICHA_NO_PUBLICADA');
      }
      const motivo = textoAcotado(
        comentario,
        MAX_MOTIVO_DESTACADO,
        `El motivo no puede pasar de ${MAX_MOTIVO_DESTACADO} caracteres`,
        'MOTIVO_INVALIDO',
      );
      await cambiarDestacado(idFicha, destacar, motivo, client);
    }
    return (await obtenerFicha(idFicha, client))!;
  });
  programarEnvio(correos);
  return resultado;
}

/**
 * Reemplaza la agenda de un evento. Solo fichas publicadas; el evento no
 * puede estar archivado.
 */
export async function asignarAgenda(
  idEvento: number,
  entradas: readonly EntradaAgenda[],
): Promise<AgendaAdminRow[]> {
  const ids = entradas.map((e) => e.id_ficha);
  if (new Set(ids).size !== ids.length) {
    throw badRequest('Un proyecto aparece dos veces en la agenda', 'AGENDA_DUPLICADA');
  }
  const filas = entradas.map((e) => {
    let horario: Date | null = null;
    if (e.horario) {
      horario = new Date(e.horario);
      if (Number.isNaN(horario.getTime())) {
        throw badRequest('El horario de un proyecto no es una fecha válida', 'FECHA_INVALIDA');
      }
    }
    const sala = textoAcotado(
      e.sala,
      100,
      'La sala no puede pasar de 100 caracteres',
      'SALA_INVALIDA',
    );
    return { id_ficha: e.id_ficha, horario, sala };
  });

  return withTransaction(async (client) => {
    const evento = await bloquearEvento(idEvento, client);
    if (!evento) throw notFound('Evento no encontrado');
    if (evento.estado === 'archivado') {
      throw conflict('Un evento archivado ya no se puede editar', 'EVENTO_ARCHIVADO');
    }
    const estados = await estadosDeFichas(ids, client);
    const inexistente = ids.find((id) => !estados.has(id));
    if (inexistente !== undefined) throw notFound('Una de las fichas de la agenda no existe');
    if (ids.some((id) => estados.get(id) !== 'publicada')) {
      throw conflict('Solo se pueden agendar fichas publicadas', 'FICHA_NO_PUBLICADA');
    }
    await reemplazarAgenda(idEvento, filas, client);
    return agendaAdminDeEvento(idEvento, client);
  });
}
