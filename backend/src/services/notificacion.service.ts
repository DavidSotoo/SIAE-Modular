// Quién recibe qué. Cada función se llama DENTRO de la transacción del
// service que cambia el estado, con su mismo client: si esa transacción se
// revierte, no queda aviso ni correo. Devuelven los ids de correos_salida
// 'pendiente' para que el service los programe DESPUÉS del commit.
//
// Reglas comunes:
// - Los destinatarios los calcula solo el backend (proyecto, mentor,
//   integrantes, ADMIN_EMAILS); nada viene del cliente.
// - Quien hace la acción no se notifica.
// - Llave única por evento y persona: el mismo evento no genera dos avisos.
// - Títulos y cuerpos sin correos ni códigos de alumno; el comentario del
//   mentor y los motivos se recortan a 500 caracteres (y se escapan al
//   armar el correo).
// - Correos superados: cuando un cambio deja sin sentido un correo que aún
//   no sale (p. ej. "tu ficha está publicada" y alguien la regresó a
//   borrador), ese correo pasa a 'omitido' en la misma transacción, ANTES de
//   crear los avisos nuevos. El aviso de la app no se toca.
import pg from 'pg';
import { obtenerCorreosAdmin } from '../config/adminEmails.js';
import {
  MAX_CUERPO,
  MAX_TITULO,
  TIPOS_CON_CORREO,
  diaLocal,
  esRutaInterna,
  tieneCorreo,
  type TipoConCorreo,
  type TipoNotificacion,
} from '../config/notificaciones.js';
import {
  findProyectoParaAviso,
  findIdsIntegrantes,
  findIdsPorCorreos,
  insertNotificacion,
  insertCorreoSalida,
  findUltimasNotificaciones,
  countNoLeidas,
  marcarLeida,
  marcarTodasLeidas,
  findPreferencias,
  upsertPreferencia,
  type NotificacionFila,
} from '../models/notificacion.model.js';
import { omitirSuperados } from '../models/correoSalida.model.js';
import {
  integrantesConConsentimiento,
  type IntegranteConsentimientoRow,
} from '../models/consentimiento.model.js';
import { notFound } from '../utils/errors.js';
import { registrar } from '../utils/registro.js';

const RUTA_MENTOR = '#/mentor';
const RUTA_PROYECTO = '#/proyecto';
const RUTA_ADMIN = '#/admin';
const RUTA_ASESORES = '#/asesores';
const RUTA_MI_VITRINA = '#/mi-vitrina';
const RUTA_REVISIONES_VITRINA = '#/revisiones-vitrina';
const RUTA_MODERACION = '#/admin/moderacion';

/** Recorta a `max` caracteres (contando el "…"), sin espacios sobrantes. */
export function recortar(texto: string, max: number): string {
  const limpio = texto.replace(/\s+$/g, '').replace(/^\s+/g, '');
  if (limpio.length <= max) return limpio;
  return limpio.slice(0, max - 1).trimEnd() + '…';
}

/** Título del proyecto entre comillas, recortado para caber en el título del aviso. */
function nombreProyecto(titulo: string, max = 70): string {
  return `«${recortar(titulo.replace(/\s+/g, ' '), max)}»`;
}

interface Aviso {
  tipo: TipoNotificacion;
  titulo: string;
  cuerpo: string;
  enlace: string;
  /** Identifica el evento; la llave final agrega el usuario. */
  evento: string;
  /** Solo aviso en la app, sin fila en la bandeja de correos. */
  soloApp?: boolean;
}

function llave(tipo: TipoNotificacion, evento: string, id_usuario: number): string {
  return `${tipo}:${evento}:u${id_usuario}`;
}

/**
 * Crea un aviso (y su fila de correo) por destinatario, sin duplicados y sin
 * el actor (null: nadie se excluye). Devuelve los ids de correo pendientes.
 */
async function crearAvisos(
  client: pg.PoolClient,
  destinatarios: number[],
  actor: number | null,
  aviso: Aviso,
): Promise<number[]> {
  if (!esRutaInterna(aviso.enlace)) throw new Error('Enlace de notificación no interno');
  // Un tipo con correo puede ir solo en la app (p. ej. una solicitud
  // cancelada); uno solo de app nunca lleva correo.
  const conCorreo = !aviso.soloApp && tieneCorreo(aviso.tipo);
  const titulo = recortar(aviso.titulo, MAX_TITULO);
  const cuerpo = recortar(aviso.cuerpo, MAX_CUERPO);
  const unicos = [...new Set(destinatarios)].filter((id) => id !== actor);
  const pendientes: number[] = [];
  for (const id_usuario of unicos) {
    const id = await insertNotificacion(client, {
      id_usuario,
      tipo: aviso.tipo,
      titulo,
      cuerpo,
      enlace: aviso.enlace,
      llave: llave(aviso.tipo, aviso.evento, id_usuario),
    });
    if (id === null) continue; // ya existía: mismo evento, misma persona
    if (!conCorreo) {
      registrar(`[aviso] id=${id} tipo=${aviso.tipo} correo=no_aplica`);
      continue;
    }
    const correo = await insertCorreoSalida(client, id, id_usuario, aviso.tipo);
    registrar(`[aviso] id=${id} tipo=${aviso.tipo} correo=${correo.estado}`);
    if (correo.estado === 'pendiente') pendientes.push(correo.id);
  }
  return pendientes;
}

async function proyecto(client: pg.PoolClient, id_proyecto: number) {
  const p = await findProyectoParaAviso(client, id_proyecto);
  if (!p) throw notFound('Proyecto no encontrado');
  return p;
}

// ─── Eventos del protocolo ─────────────────────────────────────────────────

/** 1. El equipo envía su protocolo (→ pendiente): avisa al mentor asignado. */
export async function avisarProtocoloEnviado(
  client: pg.PoolClient,
  e: { id_proyecto: number; id_log: number; actor: number },
): Promise<number[]> {
  const p = await proyecto(client, e.id_proyecto);
  if (p.id_mentor === null) {
    registrar(`[aviso] tipo=protocolo_enviado sin_mentor proyecto=${e.id_proyecto}`);
    return [];
  }
  return crearAvisos(client, [p.id_mentor], e.actor, {
    tipo: 'protocolo_enviado',
    titulo: `Protocolo por revisar: ${nombreProyecto(p.titulo)}`,
    cuerpo: `El equipo de ${nombreProyecto(p.titulo, 200)} envió su protocolo. Revísalo y valídalo o pide correcciones.`,
    enlace: RUTA_MENTOR,
    evento: `log${e.id_log}`,
  });
}

/** 2. El mentor pide correcciones (→ corrección): avisa a los integrantes, con el comentario. */
export async function avisarCorreccion(
  client: pg.PoolClient,
  e: { id_proyecto: number; id_log: number; actor: number; comentario: string },
): Promise<number[]> {
  const p = await proyecto(client, e.id_proyecto);
  const integrantes = await findIdsIntegrantes(client, e.id_proyecto);
  const intro = `Tu mentor pidió correcciones al protocolo de ${nombreProyecto(p.titulo)}.\n\nComentario del mentor:\n`;
  return crearAvisos(client, integrantes, e.actor, {
    tipo: 'protocolo_correccion',
    titulo: 'Tu protocolo necesita correcciones',
    cuerpo: intro + recortar(e.comentario, Math.max(0, MAX_CUERPO - intro.length)),
    enlace: RUTA_PROYECTO,
    evento: `log${e.id_log}`,
  });
}

/** 3. El mentor valida (→ validado): avisa a los integrantes y a la coordinación (ADMIN_EMAILS). */
export async function avisarValidado(
  client: pg.PoolClient,
  e: { id_proyecto: number; id_log: number; actor: number },
): Promise<number[]> {
  const p = await proyecto(client, e.id_proyecto);
  const integrantes = await findIdsIntegrantes(client, e.id_proyecto);
  const admins = (await findIdsPorCorreos(client, obtenerCorreosAdmin())).filter(
    (id) => !integrantes.includes(id),
  );
  const paraEquipo = await crearAvisos(client, integrantes, e.actor, {
    tipo: 'protocolo_validado',
    titulo: 'Tu protocolo fue validado',
    cuerpo: `Tu mentor validó el protocolo de ${nombreProyecto(p.titulo)}. La coordinación registrará el proyecto y emitirá el folio.`,
    enlace: RUTA_PROYECTO,
    evento: `log${e.id_log}`,
  });
  const paraCoordinacion = await crearAvisos(client, admins, e.actor, {
    tipo: 'protocolo_validado',
    titulo: `Protocolo validado: ${nombreProyecto(p.titulo)}`,
    cuerpo: `El mentor validó el protocolo de ${nombreProyecto(p.titulo, 200)}. Ya puedes registrar el proyecto y emitir su folio.`,
    enlace: RUTA_ADMIN,
    evento: `log${e.id_log}`,
  });
  return [...paraEquipo, ...paraCoordinacion];
}

/** 4. La coordinación registra y emite el folio: avisa a los integrantes. */
export async function avisarRegistrado(
  client: pg.PoolClient,
  e: { id_proyecto: number; id_log: number; actor: number; folio: string },
): Promise<number[]> {
  const p = await proyecto(client, e.id_proyecto);
  const integrantes = await findIdsIntegrantes(client, e.id_proyecto);
  return crearAvisos(client, integrantes, e.actor, {
    tipo: 'proyecto_registrado',
    titulo: 'Tu proyecto quedó registrado',
    cuerpo: `La coordinación registró ${nombreProyecto(p.titulo)} y emitió su folio: ${e.folio}.`,
    enlace: RUTA_PROYECTO,
    evento: `log${e.id_log}`,
  });
}

// ─── Eventos de la asesoría ────────────────────────────────────────────────

/** 5. Un alumno solicita asesoría: avisa al mentor solicitado. */
export async function avisarAsesoriaSolicitada(
  client: pg.PoolClient,
  e: { id_solicitud: number; id_proyecto: number; id_mentor: number; actor: number },
): Promise<number[]> {
  const p = await proyecto(client, e.id_proyecto);
  return crearAvisos(client, [e.id_mentor], e.actor, {
    tipo: 'asesoria_solicitada',
    titulo: 'Nueva solicitud de asesoría',
    cuerpo: `El equipo de ${nombreProyecto(p.titulo)} te pidió que seas su asesor. Revisa la solicitud para aceptarla o rechazarla.`,
    enlace: RUTA_MENTOR,
    evento: `solicitud${e.id_solicitud}`,
  });
}

/**
 * 6. El mentor acepta o rechaza: avisa al alumno que la pidió. Las
 * solicitudes anteriores a la 011 no lo guardan (NULL): se avisa a todos
 * los integrantes del proyecto.
 */
export async function avisarAsesoriaRespondida(
  client: pg.PoolClient,
  e: {
    id_solicitud: number;
    id_proyecto: number;
    id_alumno_solicitante: number | null;
    aceptada: boolean;
    actor: number;
  },
): Promise<number[]> {
  const p = await proyecto(client, e.id_proyecto);
  const destinatarios =
    e.id_alumno_solicitante !== null
      ? [e.id_alumno_solicitante]
      : await findIdsIntegrantes(client, e.id_proyecto);
  return crearAvisos(client, destinatarios, e.actor, {
    tipo: 'asesoria_respondida',
    titulo: e.aceptada
      ? 'Tu solicitud de asesoría fue aceptada'
      : 'Tu solicitud de asesoría fue rechazada',
    cuerpo: e.aceptada
      ? `El mentor aceptó ser el asesor de ${nombreProyecto(p.titulo)}. Ya puedes preparar y enviar tu protocolo.`
      : `El mentor no aceptó la solicitud de asesoría de ${nombreProyecto(p.titulo)}. Puedes pedírsela a otro asesor.`,
    enlace: e.aceptada ? RUTA_PROYECTO : RUTA_ASESORES,
    evento: `solicitud${e.id_solicitud}`,
  });
}

/**
 * Solicitudes canceladas porque el proyecto ya consiguió asesor: avisa (solo
 * en la app) a cada mentor que la tenía en su bandeja, y omite el correo #5
 * de esa solicitud si todavía no salía. Al alumno no: ya recibe el #6. Se
 * reutiliza el tipo asesoria_solicitada; como este aviso nunca lleva correo,
 * el interruptor de ese tipo no le afecta.
 */
export async function avisarSolicitudesCanceladas(
  client: pg.PoolClient,
  e: {
    id_proyecto: number;
    canceladas: { id_solicitud: number; id_mentor: number }[];
    actor: number;
  },
): Promise<void> {
  if (e.canceladas.length === 0) return;
  await omitirSuperados(
    client,
    e.canceladas.map((c) =>
      escaparLike(llave('asesoria_solicitada', `solicitud${c.id_solicitud}`, c.id_mentor)),
    ),
  );
  const p = await proyecto(client, e.id_proyecto);
  for (const c of e.canceladas) {
    await crearAvisos(client, [c.id_mentor], e.actor, {
      tipo: 'asesoria_solicitada',
      titulo: 'Solicitud de asesoría cancelada',
      cuerpo: `El equipo de ${nombreProyecto(p.titulo, 200)} ya tiene asesor, así que su solicitud quedó cancelada. No tienes que hacer nada.`,
      enlace: RUTA_MENTOR,
      evento: `cancelada${c.id_solicitud}`,
      soloApp: true,
    });
  }
}

// ─── Eventos de la vitrina ─────────────────────────────────────────────────
//
// Las fichas históricas (id_proyecto NULL) no tienen equipo con cuenta ni
// mentor: no generan avisos. Las llaves de las transiciones usan el
// id_auditoria (una ficha puede pasar varias veces por el mismo estado).

/** Lo que los avisos necesitan de la ficha (lo pasa ficha.service, ya bloqueada). */
export interface FichaParaAviso {
  id_ficha: number;
  id_proyecto: number | null;
  nombre: string;
  slug: string;
}

/** Escapa los comodines de LIKE ("\" es el escape por defecto de Postgres). */
export function escaparLike(texto: string): string {
  return texto.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * Patrón LIKE de las llaves de un tipo en una ficha: "tipo:f12:%". Los dos
 * puntos después del id evitan que la ficha 1 coincida con la 12.
 */
function patronFicha(tipo: TipoNotificacion, id_ficha: number): string {
  return `${escaparLike(`${tipo}:f${id_ficha}:`)}%`;
}

function eventoFicha(id_ficha: number, id_auditoria: number): string {
  return `f${id_ficha}:a${id_auditoria}`;
}

/** Los avisos con límite diario (#7 y #13) llevan el día de Guadalajara en la llave. */
function eventoFichaDelDia(id_ficha: number): string {
  return `f${id_ficha}:d${diaLocal()}`;
}

/**
 * Llave del #7: además del día, el id del último evento de consentimiento de
 * esa persona en la ficha ("c0" si nunca respondió). Sigue habiendo máximo uno
 * al día mientras no responda; si responde (acepta) después del último aviso,
 * el id cambia y el siguiente cambio de la ficha vuelve a avisarle el mismo
 * día. El patrón de superados ("tipo:f12:%" + ":u5") sigue coincidiendo.
 */
function eventoConsentimientoPendiente(id_ficha: number, ultimo_evento: string | null): string {
  return `${eventoFichaDelDia(id_ficha)}:c${ultimo_evento ?? '0'}`;
}

const TIPOS_SUPERADOS_POR_CAMBIO: readonly TipoNotificacion[] = [
  'ficha_en_revision',
  'ficha_publicada',
  'ficha_cambios',
];

/**
 * La ficha cambió de estado (aprobar, rechazar, perder la mayoría o retirar): los
 * correos #8, #9 y #10 anteriores de ESA ficha que sigan pendientes ya no
 * corresponden. Va antes de crear el aviso nuevo de la transición, así nunca
 * toca el correo recién creado.
 */
export async function omitirCorreosDeFichaSuperados(
  client: pg.PoolClient,
  id_ficha: number,
): Promise<number> {
  return omitirSuperados(
    client,
    TIPOS_SUPERADOS_POR_CAMBIO.map((t) => patronFicha(t, id_ficha)),
  );
}

/**
 * La ficha se retira (la coordinación): además de los #8-#10, los
 * #7 pendientes de esa ficha ya no corresponden. Los demás cambios no los
 * toca: por eso el #7 no va en TIPOS_SUPERADOS_POR_CAMBIO.
 */
export async function omitirCorreosDeFichaRetirada(
  client: pg.PoolClient,
  id_ficha: number,
): Promise<number> {
  const tipos: TipoNotificacion[] = [
    ...TIPOS_SUPERADOS_POR_CAMBIO,
    'ficha_consentimiento_pendiente',
  ];
  return omitirSuperados(
    client,
    tipos.map((t) => patronFicha(t, id_ficha)),
  );
}

/** La persona aprobó o retiró su aprobación: su propio #7 pendiente de esa ficha ya no aplica. */
export async function omitirConsentimientoPendienteSuperado(
  client: pg.PoolClient,
  id_ficha: number,
  id_usuario: number,
): Promise<number> {
  return omitirSuperados(client, [
    patronFicha('ficha_consentimiento_pendiente', id_ficha) + escaparLike(`:u${id_usuario}`),
  ]);
}

function nombreFicha(f: FichaParaAviso, max = 70): string {
  return nombreProyecto(f.nombre, max);
}

/** Intro + "Motivo:" + motivo recortado para que todo el cuerpo quepa en 500. */
function conMotivo(intro: string, motivo: string, cierre = ''): string {
  const etiqueta = `${intro}\n\nMotivo:\n`;
  const disponible = Math.max(0, MAX_CUERPO - etiqueta.length - cierre.length);
  return etiqueta + recortar(motivo, disponible) + cierre;
}

/**
 * Arma un cuerpo con el nombre de la ficha recortado para que TODO quepa en
 * MAX_CUERPO: así crearAvisos nunca corta el final (en el #7, qué se
 * publica). El nombre usa a lo más `max` caracteres.
 */
function cuerpoConNombre(
  f: FichaParaAviso,
  max: number,
  armar: (nombre: string) => string,
): string {
  // nombreFicha agrega las comillas «» (2 caracteres).
  const disponible = Math.max(10, Math.min(max, MAX_CUERPO - armar('').length - 2));
  return armar(nombreFicha(f, disponible));
}

const REGLAS_DE_PUBLICACION =
  'los nombres completos de todos los integrantes, aunque alguien no la apruebe; basta con la ' +
  'mayoría del equipo. No se publica tu correo ni tu código de alumno. Si el contenido cambia, ' +
  'se aprueba otra vez.';

/** Qué pasa al publicarse: lo mismo que dice el aviso (AVISO_CONSENTIMIENTO). */
const QUE_SE_PUBLICA = `Será pública y mostrará ${REGLAS_DE_PUBLICACION}`;

/** Lo mismo en presente, para quien entra a un equipo con la ficha ya publicada. */
const QUE_ESTA_PUBLICADO = `La ficha muestra ${REGLAS_DE_PUBLICACION}`;

/** Texto del #7 según la situación de la persona. */
function avisoConsentimiento(
  f: FichaParaAviso,
  version: string,
  i: IntegranteConsentimientoRow,
  entroConFichaPublica: boolean,
): { titulo: string; cuerpo: string } {
  const cierre = entroConFichaPublica ? QUE_ESTA_PUBLICADO : QUE_SE_PUBLICA;
  const cuerpo = (armar: (nombre: string) => string) =>
    cuerpoConNombre(f, 100, (n) => `${armar(n)}\n\n${cierre}`);
  if (entroConFichaPublica) {
    return {
      titulo: 'Tu nombre aparece en la ficha de tu equipo',
      cuerpo: cuerpo(
        (n) =>
          `Te uniste a un equipo cuya ficha ${n} ya es pública, y ahora también muestra tu ` +
          'nombre completo. Revísala en Mi vitrina y, si estás de acuerdo, apruébala ' +
          `(aviso versión ${version}).`,
      ),
    };
  }
  if (i.estado === 'desactualizado' && i.motivos.includes('aviso')) {
    // Si hay varios motivos, gana el del aviso: es lo que hay que leer.
    return {
      titulo: 'Cambió el aviso para publicar tu ficha',
      cuerpo: cuerpo(
        (n) =>
          `Cambió el aviso para publicar la ficha ${n} y tu aprobación anterior ya no cuenta. ` +
          `Lee la versión vigente (${version}) en Mi vitrina y, si estás de acuerdo, aprueba la ficha.`,
      ),
    };
  }
  if (i.estado === 'desactualizado') {
    return {
      titulo: 'La ficha cambió desde que la aprobaste',
      cuerpo: cuerpo(
        (n) =>
          `La ficha ${n} cambió desde que la aprobaste: se editó su contenido o el equipo subió ` +
          'una foto. Tu aprobación anterior ya no cuenta. Revísala en Mi vitrina y, si estás de ' +
          `acuerdo, apruébala (aviso versión ${version}).`,
      ),
    };
  }
  return {
    titulo: 'Tu equipo espera tu respuesta sobre su ficha',
    cuerpo: cuerpo(
      (n) =>
        `La ficha ${n} está lista y falta tu respuesta. Revísala en Mi vitrina y, si estás de ` +
        `acuerdo, apruébala (aviso versión ${version}).`,
    ),
  };
}

/**
 * 7. La ficha, ya completa, cambia (se guarda o el equipo sube una foto):
 * avisa a quien no ha respondido y a quien aprobó una versión anterior (del
 * contenido o del aviso), con un texto para cada caso. Quien retiró su
 * aprobación ya decidió y no recibe nada. Máximo uno por ficha y persona al
 * día, salvo que la persona haya respondido después del último aviso (ver
 * eventoConsentimientoPendiente).
 * Con `nuevoIntegrante` avisa solo a quien acaba de entrar al equipo.
 */
export async function avisarConsentimientoPendiente(
  client: pg.PoolClient,
  e: {
    ficha: FichaParaAviso;
    version: string;
    huella: string;
    actor: number | null;
    nuevoIntegrante?: { id: number; publicada: boolean };
  },
): Promise<number[]> {
  if (e.ficha.id_proyecto === null) return [];
  const integrantes = await integrantesConConsentimiento(
    e.ficha.id_proyecto,
    e.ficha.id_ficha,
    e.version,
    e.huella,
    client,
  );
  const nuevo = e.nuevoIntegrante;
  const pendientes: number[] = [];
  for (const i of integrantes) {
    if (nuevo && i.id_usuario !== nuevo.id) continue;
    if (i.estado !== 'pendiente' && i.estado !== 'desactualizado') continue;
    const { titulo, cuerpo } = avisoConsentimiento(
      e.ficha,
      e.version,
      i,
      nuevo?.publicada ?? false,
    );
    pendientes.push(
      ...(await crearAvisos(client, [i.id_usuario], e.actor, {
        tipo: 'ficha_consentimiento_pendiente',
        titulo,
        cuerpo,
        enlace: RUTA_MI_VITRINA,
        evento: eventoConsentimientoPendiente(e.ficha.id_ficha, i.ultimo_evento),
      })),
    );
  }
  return pendientes;
}

/** 8. El equipo envía la ficha a revisión: avisa al mentor asignado. */
export async function avisarFichaEnRevision(
  client: pg.PoolClient,
  e: { ficha: FichaParaAviso; id_auditoria: number; actor: number },
): Promise<number[]> {
  // Los "necesita cambios" (#10) anteriores de esta ficha que sigan
  // pendientes ya no aplican: el equipo ya la corrigió y la envió.
  await omitirSuperados(client, [patronFicha('ficha_cambios', e.ficha.id_ficha)]);
  if (e.ficha.id_proyecto === null) return [];
  const p = await proyecto(client, e.ficha.id_proyecto);
  if (p.id_mentor === null) {
    registrar(`[aviso] tipo=ficha_en_revision sin_mentor ficha=${e.ficha.id_ficha}`);
    return [];
  }
  return crearAvisos(client, [p.id_mentor], e.actor, {
    tipo: 'ficha_en_revision',
    titulo: `Ficha por revisar: ${nombreFicha(e.ficha)}`,
    cuerpo: `El equipo de ${nombreFicha(e.ficha, 200)} envió su ficha de la vitrina a revisión. Revísala para publicarla o pedir cambios.`,
    enlace: RUTA_REVISIONES_VITRINA,
    evento: eventoFicha(e.ficha.id_ficha, e.id_auditoria),
  });
}

/**
 * 9. Se aprueba (mentor o coordinación): avisa a TODOS los integrantes, también
 * a quien no la aprobó, con el enlace público.
 */
export async function avisarFichaPublicada(
  client: pg.PoolClient,
  e: { ficha: FichaParaAviso; id_auditoria: number; actor: number },
): Promise<number[]> {
  await omitirCorreosDeFichaSuperados(client, e.ficha.id_ficha);
  if (e.ficha.id_proyecto === null) return [];
  const integrantes = await findIdsIntegrantes(client, e.ficha.id_proyecto);
  return crearAvisos(client, integrantes, e.actor, {
    tipo: 'ficha_publicada',
    titulo: 'Tu ficha ya está publicada en la vitrina',
    cuerpo: cuerpoConNombre(
      e.ficha,
      200,
      (n) =>
        `${n} ya se ve en la vitrina pública del CUCEI, con los nombres completos de todos los ` +
        'integrantes del equipo.\n\nPara cambiarla o quitarla, entren a Mi vitrina y retiren ' +
        'aprobaciones: cuando se pierde la mayoría, deja de ser pública y vuelve a borrador.',
    ),
    enlace: `/vitrina/proyectos/${encodeURIComponent(e.ficha.slug)}`,
    evento: eventoFicha(e.ficha.id_ficha, e.id_auditoria),
  });
}

/** 10. Se rechaza con motivo (mentor o coordinación): avisa a los integrantes. */
export async function avisarFichaCambios(
  client: pg.PoolClient,
  e: { ficha: FichaParaAviso; id_auditoria: number; actor: number; motivo: string },
): Promise<number[]> {
  await omitirCorreosDeFichaSuperados(client, e.ficha.id_ficha);
  if (e.ficha.id_proyecto === null) return [];
  const integrantes = await findIdsIntegrantes(client, e.ficha.id_proyecto);
  return crearAvisos(client, integrantes, e.actor, {
    tipo: 'ficha_cambios',
    titulo: 'Tu ficha de la vitrina necesita cambios',
    cuerpo: conMotivo(
      `La ficha ${nombreFicha(e.ficha)} todavía no se aprueba. Corrígela en Mi vitrina y vuelve a enviarla.`,
      e.motivo,
    ),
    enlace: RUTA_MI_VITRINA,
    evento: eventoFicha(e.ficha.id_ficha, e.id_auditoria),
  });
}

/** Por qué el equipo se quedó sin mayoría. */
export type CausaSinMayoria = 'retiro' | 'equipo';

/**
 * 11. El equipo pierde la mayoría (alguien retiró su aprobación o entró un
 * integrante) y la ficha, en revisión o publicada, vuelve a borrador: avisa al
 * equipo y al mentor, solo en la app. Nunca dice quién. `actor` no lo recibe.
 */
export async function avisarFichaSinMayoria(
  client: pg.PoolClient,
  e: {
    ficha: FichaParaAviso;
    id_auditoria: number;
    actor: number;
    estadoAnterior: 'en_revision' | 'publicada';
    causa: CausaSinMayoria;
    aprobacion: { necesarias: number; integrantes: number };
  },
): Promise<void> {
  await omitirCorreosDeFichaSuperados(client, e.ficha.id_ficha);
  if (e.ficha.id_proyecto === null) return;
  const p = await proyecto(client, e.ficha.id_proyecto);
  const integrantes = await findIdsIntegrantes(client, e.ficha.id_proyecto);
  const evento = eventoFicha(e.ficha.id_ficha, e.id_auditoria);
  const situacion =
    e.estadoAnterior === 'publicada' ? 'ya no es pública' : 'ya no está en revisión';
  const { necesarias, integrantes: total } = e.aprobacion;
  const motivo = (n: string) =>
    e.causa === 'retiro'
      ? `Un integrante retiró su aprobación de ${n} y el equipo ya no tiene la mayoría.`
      : `Cambió el número de integrantes del equipo y ${n} ya no tiene la mayoría de aprobaciones.`;
  await crearAvisos(client, integrantes, e.actor, {
    tipo: 'ficha_revocada',
    titulo: 'Tu ficha de la vitrina volvió a borrador',
    cuerpo: cuerpoConNombre(
      e.ficha,
      200,
      (n) =>
        `${motivo(n)} La ficha volvió a borrador y ${situacion}. Para publicarla otra vez se ` +
        `necesitan ${necesarias} de ${total} aprobaciones y enviarla de nuevo a revisión.`,
    ),
    enlace: RUTA_MI_VITRINA,
    evento,
    soloApp: true,
  });
  if (p.id_mentor !== null) {
    await crearAvisos(client, [p.id_mentor], e.actor, {
      tipo: 'ficha_revocada',
      titulo: `Ficha de vuelta a borrador: ${nombreFicha(e.ficha)}`,
      cuerpo: `${nombreFicha(e.ficha, 200)} ya no tiene la mayoría de aprobaciones de su equipo. La ficha volvió a borrador, ${situacion} y no aparecerá en tus revisiones hasta que el equipo la envíe de nuevo.`,
      enlace: RUTA_REVISIONES_VITRINA,
      evento,
      soloApp: true,
    });
  }
}

/**
 * 12. La coordinación retira la ficha: avisa a los integrantes, con el motivo
 * solo si lo hay.
 */
export async function avisarFichaRetirada(
  client: pg.PoolClient,
  e: { ficha: FichaParaAviso; id_auditoria: number; actor: number; motivo: string | null },
): Promise<number[]> {
  await omitirCorreosDeFichaRetirada(client, e.ficha.id_ficha);
  if (e.ficha.id_proyecto === null) return [];
  const integrantes = await findIdsIntegrantes(client, e.ficha.id_proyecto);
  const intro = `La coordinación retiró ${nombreFicha(e.ficha)} de la vitrina pública.`;
  const cierre = '\n\nPueden editarla en Mi vitrina y enviarla otra vez a revisión.';
  return crearAvisos(client, integrantes, e.actor, {
    tipo: 'ficha_retirada',
    titulo: 'La coordinación retiró tu ficha de la vitrina',
    cuerpo: e.motivo ? conMotivo(intro, e.motivo, cierre) : intro + cierre,
    enlace: RUTA_MI_VITRINA,
    evento: eventoFicha(e.ficha.id_ficha, e.id_auditoria),
  });
}

/**
 * 13. Un equipo sube una foto que queda pendiente de moderación: avisa a la
 * coordinación (ADMIN_EMAILS), solo en la app. Máximo un aviso por ficha,
 * persona y día: subir 9 fotos no crea 9 avisos.
 */
export async function avisarFotoPorModerar(
  client: pg.PoolClient,
  e: { ficha: FichaParaAviso; actor: number },
): Promise<void> {
  const admins = await findIdsPorCorreos(client, obtenerCorreosAdmin());
  await crearAvisos(client, admins, e.actor, {
    tipo: 'foto_por_moderar',
    titulo: `Fotos por moderar: ${nombreFicha(e.ficha)}`,
    cuerpo: `Hay fotos nuevas de la ficha ${nombreFicha(e.ficha, 200)} esperando moderación. No se muestran en la vitrina hasta que las apruebes.`,
    enlace: RUTA_MODERACION,
    evento: eventoFichaDelDia(e.ficha.id_ficha),
    soloApp: true,
  });
}

// ─── Campana y preferencias (usuario de la sesión) ─────────────────────────

export const AVISOS_EN_CAMPANA = 20;

export interface AvisoCampana {
  id: number;
  tipo: TipoNotificacion;
  titulo: string;
  cuerpo: string;
  enlace: string;
  leida: boolean;
  creada_en: string;
}

function aCampana(f: NotificacionFila): AvisoCampana {
  return {
    id: f.id,
    tipo: f.tipo,
    titulo: f.titulo,
    cuerpo: f.cuerpo,
    enlace: f.enlace,
    leida: f.leida_en !== null,
    creada_en: f.creada_en,
  };
}

export async function listarAvisos(
  id_usuario: number,
): Promise<{ avisos: AvisoCampana[]; no_leidas: number }> {
  const [filas, no_leidas] = await Promise.all([
    findUltimasNotificaciones(id_usuario, AVISOS_EN_CAMPANA),
    countNoLeidas(id_usuario),
  ]);
  return { avisos: filas.map(aCampana), no_leidas };
}

/** Un id ajeno o inexistente da 404 (no se distingue cuál de los dos). */
export async function marcarAvisoLeido(id: number, id_usuario: number): Promise<void> {
  const ok = await marcarLeida(id, id_usuario);
  if (!ok) throw notFound('Aviso no encontrado');
}

export async function marcarTodosLeidos(id_usuario: number): Promise<number> {
  return marcarTodasLeidas(id_usuario);
}

/** Preferencias de los 11 tipos que llevan correo (sin fila = correo activo). */
export async function listarPreferencias(
  id_usuario: number,
): Promise<{ tipo: TipoConCorreo; correo: boolean }[]> {
  const guardadas = new Map((await findPreferencias(id_usuario)).map((p) => [p.tipo, p.correo]));
  return TIPOS_CON_CORREO.map((tipo) => ({ tipo, correo: guardadas.get(tipo) ?? true }));
}

export async function guardarPreferencia(
  id_usuario: number,
  tipo: TipoConCorreo,
  correo: boolean,
): Promise<void> {
  await upsertPreferencia(id_usuario, tipo, correo);
}
