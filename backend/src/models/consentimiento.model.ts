// Consentimiento de cada integrante para publicar la ficha de su equipo.
// Una fila por (usuario, ficha): volver a otorgar la reescribe.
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

/** Marca el consentimiento como revocado. false si no había uno activo. */
export async function revocarConsentimiento(
  idUsuario: number,
  idFicha: number,
  client: pg.PoolClient,
): Promise<boolean> {
  const res = await client.query(
    `UPDATE consentimientos SET revocado_en = now()
     WHERE id_usuario = $1 AND id_ficha = $2 AND revocado_en IS NULL`,
    [idUsuario, idFicha],
  );
  return (res.rowCount ?? 0) > 0;
}
