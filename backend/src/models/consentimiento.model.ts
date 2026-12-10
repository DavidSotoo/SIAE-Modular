// Consentimiento de cada integrante para publicar la ficha de su equipo.
// consentimientos guarda el estado vigente: una fila por (usuario, ficha) que
// se reescribe al volver a otorgar. consentimiento_eventos guarda la historia
// completa y es solo de inserción (un trigger impide UPDATE, DELETE y
// TRUNCATE). El service escribe las dos en la misma transacción.
import type pg from 'pg';
import pool from '../config/db.js';

type Db = pg.PoolClient | pg.Pool;

/** Integrante del equipo con el estado de su consentimiento. */
export interface IntegranteConsentimientoRow {
  id_usuario: number;
  nombre: string;
  es_lider: boolean;
  otorgado_en: Date | null;
  revocado_en: Date | null;
  version_texto: string | null;
  /** Otorgado, no revocado y de la versión vigente del aviso. */
  vigente: boolean;
}

/**
 * Integrantes actuales del proyecto (project_members va por código CUCEI)
 * con su consentimiento para la ficha. Quien ya no es integrante no cuenta,
 * aunque haya dejado un consentimiento.
 */
export async function integrantesConConsentimiento(
  idProyecto: number,
  idFicha: number | null,
  versionVigente: string,
  db: Db = pool,
): Promise<IntegranteConsentimientoRow[]> {
  const res = await db.query<IntegranteConsentimientoRow>(
    `SELECT u.id AS id_usuario, u.nombre, pm.es_lider,
            c.otorgado_en, c.revocado_en, c.version_texto,
            (c.id_usuario IS NOT NULL AND c.revocado_en IS NULL AND c.version_texto = $3)
              AS vigente
     FROM project_members pm
     JOIN users u ON u.codigo_cucei = pm.codigo_alumno
     LEFT JOIN consentimientos c ON c.id_usuario = u.id AND c.id_ficha = $2
     WHERE pm.id_proyecto = $1
     ORDER BY pm.es_lider DESC, u.nombre, u.id`,
    [idProyecto, idFicha, versionVigente],
  );
  return res.rows;
}

export async function otorgarConsentimiento(
  idUsuario: number,
  idFicha: number,
  version: string,
  client: pg.PoolClient,
): Promise<void> {
  await client.query(
    `INSERT INTO consentimientos (id_usuario, id_ficha, version_texto)
     VALUES ($1, $2, $3)
     ON CONFLICT (id_usuario, id_ficha)
     DO UPDATE SET otorgado_en = now(), revocado_en = NULL, version_texto = EXCLUDED.version_texto`,
    [idUsuario, idFicha, version],
  );
}

/**
 * Marca el consentimiento como revocado. Devuelve la versión del aviso que
 * se revocó, o null si no había uno activo.
 */
export async function revocarConsentimiento(
  idUsuario: number,
  idFicha: number,
  client: pg.PoolClient,
): Promise<string | null> {
  const res = await client.query<{ version_texto: string }>(
    `UPDATE consentimientos SET revocado_en = now()
     WHERE id_usuario = $1 AND id_ficha = $2 AND revocado_en IS NULL
     RETURNING version_texto`,
    [idUsuario, idFicha],
  );
  return res.rows[0]?.version_texto ?? null;
}

export type AccionConsentimiento = 'otorgado' | 'revocado';

/** Agrega un evento al historial. Va en la transacción que cambia consentimientos. */
export async function registrarEventoConsentimiento(
  idUsuario: number,
  idFicha: number,
  accion: AccionConsentimiento,
  version: string,
  client: pg.PoolClient,
): Promise<void> {
  await client.query(
    `INSERT INTO consentimiento_eventos (id_usuario, id_ficha, accion, version_texto)
     VALUES ($1, $2, $3, $4)`,
    [idUsuario, idFicha, accion, version],
  );
}

/** Un evento del historial tal como lo ve la coordinación (sin correos ni códigos). */
export interface EventoConsentimientoRow {
  id: string;
  nombre: string;
  accion: AccionConsentimiento;
  version_texto: string;
  creado_en: Date;
}

/**
 * Historial completo de una ficha, del más antiguo al más reciente. Incluye a
 * quien ya no es integrante: no se filtra por la membresía actual.
 */
export async function historialDeConsentimientos(
  idFicha: number,
  db: Db = pool,
): Promise<EventoConsentimientoRow[]> {
  const res = await db.query<EventoConsentimientoRow>(
    `SELECT e.id::text AS id, u.nombre, e.accion, e.version_texto, e.creado_en
     FROM consentimiento_eventos e
     JOIN users u ON u.id = e.id_usuario
     WHERE e.id_ficha = $1
     ORDER BY e.creado_en, e.id`,
    [idFicha],
  );
  return res.rows;
}
