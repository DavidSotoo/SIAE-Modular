// Consentimiento de cada integrante para publicar la ficha de su equipo.
// consentimientos guarda el estado vigente: una fila por (usuario, ficha) que
// se reescribe al volver a otorgar. consentimiento_eventos guarda la historia
// completa y es solo de inserción (un trigger impide UPDATE, DELETE y
// TRUNCATE). El service escribe las dos en la misma transacción.
//
// Un consentimiento es vigente (issue #36) si:
//   - no está revocado,
//   - es de la versión actual del aviso,
//   - su huella coincide con la del contenido actual (huellaFicha.service), y
//   - el equipo no subió después de otorgado_en una foto que cuente
//     (FOTO_QUE_CUENTA). Rechazar o retirar una foto nunca invalida: lo que se
//     publicaría vuelve a ser lo que la persona aceptó.
// Una huella NULL (consentimientos anteriores a la 012, o insertados por el
// backend anterior) nunca es vigente.
import type pg from 'pg';
import pool from '../config/db.js';

type Db = pg.PoolClient | pg.Pool;

/**
 * Fotos de la ficha que cuentan para el consentimiento: del equipo (no de la
 * coordinación) y pendientes o aprobadas. ÚNICA definición: la usan la regla
 * de vigencia de abajo y la referencia del contenido (idsFotosQueCuentan).
 * Espera el alias `m` para la tabla media.
 */
const FOTO_QUE_CUENTA = `m.estado IN ('pendiente', 'aprobada') AND NOT m.subida_por_coordinacion`;

/** Estado del consentimiento de una persona frente al contenido actual. */
export type EstadoConsentimiento = 'aceptado' | 'desactualizado' | 'pendiente' | 'revocado';

/** Por qué un consentimiento no revocado dejó de ser vigente. */
export type MotivoDesactualizado = 'aviso' | 'contenido' | 'foto';

/** Integrante del equipo con el estado de su consentimiento. */
export interface IntegranteConsentimientoRow {
  id_usuario: number;
  nombre: string;
  es_lider: boolean;
  otorgado_en: Date | null;
  revocado_en: Date | null;
  version_texto: string | null;
  estado: EstadoConsentimiento;
  /** Solo con estado 'desactualizado'; vacío en los demás. */
  motivos: MotivoDesactualizado[];
  /** estado === 'aceptado'. */
  vigente: boolean;
  /** Id del último evento del historial de esta persona en la ficha (llave del #7). */
  ultimo_evento: string | null;
}

interface FilaConsentimiento {
  id_usuario: number;
  nombre: string;
  es_lider: boolean;
  tiene_fila: boolean;
  otorgado_en: Date | null;
  revocado_en: Date | null;
  version_texto: string | null;
  motivo_aviso: boolean;
  motivo_contenido: boolean;
  motivo_foto: boolean;
  ultimo_evento: string | null;
}

function clasificar(f: FilaConsentimiento): IntegranteConsentimientoRow {
  const motivos: MotivoDesactualizado[] = [];
  let estado: EstadoConsentimiento;
  if (!f.tiene_fila) estado = 'pendiente';
  else if (f.revocado_en !== null) estado = 'revocado';
  else {
    if (f.motivo_aviso) motivos.push('aviso');
    if (f.motivo_contenido) motivos.push('contenido');
    if (f.motivo_foto) motivos.push('foto');
    estado = motivos.length > 0 ? 'desactualizado' : 'aceptado';
  }
  return {
    id_usuario: f.id_usuario,
    nombre: f.nombre,
    es_lider: f.es_lider,
    otorgado_en: f.otorgado_en,
    revocado_en: f.revocado_en,
    version_texto: f.version_texto,
    estado,
    motivos,
    vigente: estado === 'aceptado',
    ultimo_evento: f.ultimo_evento,
  };
}

/**
 * Integrantes actuales del proyecto (project_members va por código CUCEI)
 * con su consentimiento para la ficha, evaluado contra la versión vigente del
 * aviso y la huella actual del contenido. Quien ya no es integrante no
 * cuenta, aunque haya dejado un consentimiento.
 *
 * Fotos: cuenta una foto con created_at >= otorgado_en. Los dos valores se
 * toman con clock_timestamp() después de bloquear la fila de la ficha (ver
 * otorgarConsentimiento e insertarMedia), así que siguen el orden real; en un
 * empate se invalida (el lado seguro).
 */
export async function integrantesConConsentimiento(
  idProyecto: number,
  idFicha: number | null,
  versionVigente: string,
  huellaActual: string | null,
  db: Db = pool,
): Promise<IntegranteConsentimientoRow[]> {
  const res = await db.query<FilaConsentimiento>(
    `SELECT u.id AS id_usuario, u.nombre, pm.es_lider,
            (c.id_usuario IS NOT NULL) AS tiene_fila,
            c.otorgado_en, c.revocado_en, c.version_texto,
            (c.version_texto IS DISTINCT FROM $3::text) AS motivo_aviso,
            (c.huella_contenido IS NULL OR c.huella_contenido IS DISTINCT FROM $4::text)
              AS motivo_contenido,
            EXISTS (
              SELECT 1 FROM media m
              WHERE m.id_ficha = c.id_ficha
                AND ${FOTO_QUE_CUENTA}
                AND m.created_at >= c.otorgado_en
            ) AS motivo_foto,
            (SELECT max(e.id)::text FROM consentimiento_eventos e
             WHERE e.id_usuario = u.id AND e.id_ficha = $2) AS ultimo_evento
     FROM project_members pm
     JOIN users u ON u.codigo_cucei = pm.codigo_alumno
     LEFT JOIN consentimientos c ON c.id_usuario = u.id AND c.id_ficha = $2
     WHERE pm.id_proyecto = $1
     ORDER BY pm.es_lider DESC, u.nombre, u.id`,
    [idProyecto, idFicha, versionVigente, huellaActual],
  );
  return res.rows.map(clasificar);
}

/** Ids de las fotos de la ficha que cuentan para el consentimiento (FOTO_QUE_CUENTA). */
export async function idsFotosQueCuentan(idFicha: number, db: Db = pool): Promise<number[]> {
  const res = await db.query<{ id_media: number }>(
    `SELECT m.id_media FROM media m
     WHERE m.id_ficha = $1 AND ${FOTO_QUE_CUENTA}
     ORDER BY m.id_media`,
    [idFicha],
  );
  return res.rows.map((r) => r.id_media);
}

/**
 * Otorga (o renueva) el consentimiento sobre el contenido con esa huella.
 * otorgado_en usa clock_timestamp() y no now(): now() es la hora en que
 * EMPEZÓ la transacción, y una foto cuya transacción empezó antes pero se
 * guardó después de esta aceptación quedaría "antes" y no la invalidaría.
 * Se llama con la fila de la ficha ya bloqueada.
 */
export async function otorgarConsentimiento(
  idUsuario: number,
  idFicha: number,
  version: string,
  huella: string,
  client: pg.PoolClient,
): Promise<void> {
  await client.query(
    `INSERT INTO consentimientos (id_usuario, id_ficha, version_texto, huella_contenido, otorgado_en)
     VALUES ($1, $2, $3, $4, clock_timestamp())
     ON CONFLICT (id_usuario, id_ficha)
     DO UPDATE SET otorgado_en = clock_timestamp(), revocado_en = NULL,
                   version_texto = EXCLUDED.version_texto,
                   huella_contenido = EXCLUDED.huella_contenido`,
    [idUsuario, idFicha, version, huella],
  );
}

/**
 * Marca el consentimiento como revocado. Devuelve la versión del aviso y la
 * huella que se revocaron, o null si no había uno activo.
 */
export async function revocarConsentimiento(
  idUsuario: number,
  idFicha: number,
  client: pg.PoolClient,
): Promise<{ version: string; huella: string | null } | null> {
  const res = await client.query<{ version_texto: string; huella_contenido: string | null }>(
    `UPDATE consentimientos SET revocado_en = now()
     WHERE id_usuario = $1 AND id_ficha = $2 AND revocado_en IS NULL
     RETURNING version_texto, huella_contenido`,
    [idUsuario, idFicha],
  );
  const fila = res.rows[0];
  return fila ? { version: fila.version_texto, huella: fila.huella_contenido } : null;
}

export type AccionConsentimiento = 'otorgado' | 'revocado';

/**
 * Agrega un evento al historial, con la huella del contenido que se aceptó (o
 * del que se deja de aceptar). Va en la transacción que cambia consentimientos.
 */
export async function registrarEventoConsentimiento(
  idUsuario: number,
  idFicha: number,
  accion: AccionConsentimiento,
  version: string,
  huella: string | null,
  client: pg.PoolClient,
): Promise<void> {
  await client.query(
    `INSERT INTO consentimiento_eventos (id_usuario, id_ficha, accion, version_texto, huella_contenido)
     VALUES ($1, $2, $3, $4, $5)`,
    [idUsuario, idFicha, accion, version, huella],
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
