import pool from '../config/db.js';
import {
  updateProjectStateAndPdf,
  findProjectMentorId,
  findProjectPdf,
  isProjectPdfVisualizado,
  markPdfVisualizado,
} from '../models/project.model.js';
import { insertStateLog, getProjectHistory as getHistoryDb } from '../models/stateLog.model.js';
import { isAlumnoInProject } from '../models/teamRequest.model.js';
import { getNextFolioSequence, insertFolio } from '../models/folio.model.js';
import { conflict, forbidden, badRequest, notFound } from '../utils/errors.js';
import {
  avisarProtocoloEnviado,
  avisarCorreccion,
  avisarValidado,
  avisarRegistrado,
} from './notificacion.service.js';
import { programarEnvio } from './correo.service.js';

async function assertProjectAccess(
  id_proyecto: number,
  id_usuario: number,
  codigo_cucei: string | null,
  rol: string,
): Promise<void> {
  if (rol === 'alumno') {
    // Un alumno recién registrado con Google aún no tiene código CUCEI
    const isMember = codigo_cucei ? await isAlumnoInProject(id_proyecto, codigo_cucei) : false;
    if (!isMember) throw forbidden('No eres miembro de este proyecto');
  } else if (rol === 'mentor') {
    const mentorId = await findProjectMentorId(id_proyecto);
    if (mentorId !== id_usuario) throw forbidden('No eres el mentor de este proyecto');
  } else if (rol !== 'admin') {
    throw forbidden('Rol no autorizado');
  }
}

export function generateFolioCode(sequence: number): string {
  const seqStr = sequence.toString().padStart(3, '0');
  const now = new Date();
  const yearStr = now.getFullYear().toString().slice(-2);
  const month = now.getMonth() + 1; // 1-12

  // Asunción confirmada: Enero(1)-Julio(7) = 'A', Agosto(8)-Diciembre(12) = 'B'
  const cycle = month >= 1 && month <= 7 ? 'A' : 'B';

  return `A${seqStr}-${yearStr}${cycle}`;
}

export async function submitProtocol(
  id_proyecto: number,
  id_usuario: number,
  codigo_cucei: string,
  pdf: { contenido: Buffer; nombre: string },
): Promise<void> {
  const isMember = await isAlumnoInProject(id_proyecto, codigo_cucei);
  if (!isMember) {
    throw forbidden('No eres miembro de este proyecto');
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Bloquea la fila y obtiene el estado real vigente, para que el log de
    // auditoría (IMF-05) registre la transición exacta en vez de un null fijo
    // (importa distinguir Borrador->Pendiente de Corrección->Pendiente).
    const lockRes = await client.query<{ estado_actual: string }>(
      `SELECT estado_actual FROM projects WHERE id_proyecto = $1 FOR UPDATE`,
      [id_proyecto],
    );
    if (lockRes.rows.length === 0) {
      throw notFound('Proyecto no encontrado');
    }
    const estadoAnterior = lockRes.rows[0].estado_actual;

    // El proyecto debe estar en 'borrador' o 'correccion'
    const updated = await updateProjectStateAndPdf(
      id_proyecto,
      ['borrador', 'correccion'],
      'pendiente',
      pdf,
      client,
    );

    if (!updated) {
      throw conflict('El proyecto ya no está en el estado esperado, actualiza la página');
    }

    const id_log = await insertStateLog(
      id_proyecto,
      estadoAnterior,
      'pendiente',
      id_usuario,
      'Protocolo subido',
      client,
    );

    // Avisos dentro de la misma transacción: si algo falla, no queda ninguno.
    const correos = await avisarProtocoloEnviado(client, {
      id_proyecto,
      id_log,
      actor: id_usuario,
    });

    await client.query('COMMIT');
    programarEnvio(correos);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Transición 2 del motor de estados (Sprint 2 de Diseño, sección 5.1):
 * Pendiente → Validado. La ejecuta el mentor asignado; NO genera folio
 * ni pasa a Registrado — esa es una transición aparte (ver registerProject),
 * ejecutada por el administrador.
 */
export async function validateProject(
  id_proyecto: number,
  id_mentor_solicitante: number,
): Promise<void> {
  const mentorId = await findProjectMentorId(id_proyecto);
  if (mentorId !== id_mentor_solicitante) {
    throw forbidden('No eres el mentor asignado a este proyecto');
  }

  // IMF-03 (Sprint 2/4 de Diseño): no se puede aprobar sin haber visualizado el PDF.
  const visualizado = await isProjectPdfVisualizado(id_proyecto);
  if (!visualizado) {
    throw conflict('Debes abrir y revisar el protocolo antes de aprobarlo', 'PDF_NOT_VIEWED');
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const updated = await updateProjectStateAndPdf(
      id_proyecto,
      ['pendiente'],
      'validado',
      undefined,
      client,
    );

    if (!updated) {
      throw conflict('El proyecto ya no está en el estado esperado, actualiza la página');
    }

    const id_log = await insertStateLog(
      id_proyecto,
      'pendiente',
      'validado',
      id_mentor_solicitante,
      'Protocolo aprobado por el mentor',
      client,
    );

    const correos = await avisarValidado(client, {
      id_proyecto,
      id_log,
      actor: id_mentor_solicitante,
    });

    await client.query('COMMIT');
    programarEnvio(correos);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Transición 5 del motor de estados (Sprint 2 de Diseño, sección 5.1):
 * Validado → Registrado. La ejecuta el administrador/coordinación —no el
 * mentor— y es el único punto donde se emite el folio oficial.
 */
export async function registerProject(
  id_proyecto: number,
  id_admin: number,
): Promise<{ codigo_folio: string }> {
  const client = await pool.connect();
  let generatedFolio: string;

  try {
    await client.query('BEGIN');

    const updated = await updateProjectStateAndPdf(
      id_proyecto,
      ['validado'],
      'registrado',
      undefined,
      client,
    );

    if (!updated) {
      throw conflict(
        'El proyecto debe estar validado por el mentor antes de registrarse',
        'NOT_VALIDATED',
      );
    }

    const seq = await getNextFolioSequence(client);
    generatedFolio = generateFolioCode(seq);

    await insertFolio(generatedFolio, id_proyecto, client);

    const id_log = await insertStateLog(
      id_proyecto,
      'validado',
      'registrado',
      id_admin,
      `Proyecto registrado. Folio: ${generatedFolio}`,
      client,
    );

    const correos = await avisarRegistrado(client, {
      id_proyecto,
      id_log,
      actor: id_admin,
      folio: generatedFolio,
    });

    await client.query('COMMIT');
    programarEnvio(correos);
    return { codigo_folio: generatedFolio };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function rejectProject(
  id_proyecto: number,
  id_mentor_solicitante: number,
  comentario: string,
): Promise<void> {
  const mentorId = await findProjectMentorId(id_proyecto);
  if (mentorId !== id_mentor_solicitante) {
    throw forbidden('No eres el mentor asignado a este proyecto');
  }

  if (!comentario || comentario.trim().length === 0) {
    throw badRequest('El comentario de corrección es obligatorio');
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const updated = await updateProjectStateAndPdf(
      id_proyecto,
      ['pendiente'],
      'correccion',
      undefined,
      client,
    );

    if (!updated) {
      throw conflict('El proyecto ya no está en el estado esperado, actualiza la página');
    }

    const id_log = await insertStateLog(
      id_proyecto,
      'pendiente',
      'correccion',
      id_mentor_solicitante,
      comentario.trim(),
      client,
    );

    const correos = await avisarCorreccion(client, {
      id_proyecto,
      id_log,
      actor: id_mentor_solicitante,
      comentario: comentario.trim(),
    });

    await client.query('COMMIT');
    programarEnvio(correos);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function getProjectHistory(
  id_proyecto: number,
  id_usuario: number,
  codigo_cucei: string | null,
  rol: string,
) {
  await assertProjectAccess(id_proyecto, id_usuario, codigo_cucei, rol);
  return await getHistoryDb(id_proyecto);
}

/**
 * Devuelve el PDF vigente para descarga/visualización. Cuando quien abre el
 * archivo es el mentor asignado, marca pdf_visualizado = true —esta es la
 * señal que exige el IMF-03 antes de permitir validateProject().
 */
export async function getProtocolFile(
  id_proyecto: number,
  id_usuario: number,
  codigo_cucei: string | null,
  rol: string,
): Promise<{ contenido: Buffer; nombre: string }> {
  await assertProjectAccess(id_proyecto, id_usuario, codigo_cucei, rol);

  const pdf = await findProjectPdf(id_proyecto);
  if (!pdf) {
    throw notFound('Este proyecto aún no tiene un protocolo subido');
  }

  if (rol === 'mentor') {
    await markPdfVisualizado(id_proyecto);
  }

  return pdf;
}
