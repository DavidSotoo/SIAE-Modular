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
//   mentor se recorta a 500 caracteres (y se escapa al armar el correo).
import pg from 'pg';
import { obtenerCorreosAdmin } from '../config/adminEmails.js';
import {
  MAX_CUERPO,
  MAX_TITULO,
  TIPOS_FASE1,
  esRutaInterna,
  type TipoFase1,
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
import { notFound } from '../utils/errors.js';
import { registrar } from '../utils/registro.js';

const RUTA_MENTOR = '#/mentor';
const RUTA_PROYECTO = '#/proyecto';
const RUTA_ADMIN = '#/admin';
const RUTA_ASESORES = '#/asesores';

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
}

/**
 * Crea un aviso (y su fila de correo) por destinatario, sin duplicados y sin
 * el actor. Devuelve los ids de correo pendientes.
 */
async function crearAvisos(
  client: pg.PoolClient,
  destinatarios: number[],
  actor: number,
  aviso: Aviso,
): Promise<number[]> {
  if (!esRutaInterna(aviso.enlace)) throw new Error('Enlace de notificación no interno');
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
      llave: `${aviso.tipo}:${aviso.evento}:u${id_usuario}`,
    });
    if (id === null) continue; // ya existía: mismo evento, misma persona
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

/** Preferencias de los 6 tipos de la Fase 1 (sin fila = correo activo). */
export async function listarPreferencias(
  id_usuario: number,
): Promise<{ tipo: TipoFase1; correo: boolean }[]> {
  const guardadas = new Map((await findPreferencias(id_usuario)).map((p) => [p.tipo, p.correo]));
  return TIPOS_FASE1.map((tipo) => ({ tipo, correo: guardadas.get(tipo) ?? true }));
}

export async function guardarPreferencia(
  id_usuario: number,
  tipo: TipoFase1,
  correo: boolean,
): Promise<void> {
  await upsertPreferencia(id_usuario, tipo, correo);
}
