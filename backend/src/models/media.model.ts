import type pg from 'pg';
import pool from '../config/db.js';
import type { EstadoEvento } from './evento.model.js';

export const TIPOS_MEDIA = ['foto', 'poster'] as const;
export type TipoMedia = (typeof TIPOS_MEDIA)[number];

export const ESTADOS_MEDIA = ['pendiente', 'aprobada', 'rechazada', 'retirada'] as const;
export type EstadoMedia = (typeof ESTADOS_MEDIA)[number];

/**
 * Filtros de la cola de moderacion: los estados, mas "retiro_solicitado"
 * (fotos aprobadas, todavia visibles, con una solicitud de retiro que no se
 * aplico al instante por el freno global del evento).
 */
export const FILTROS_MODERACION = [...ESTADOS_MEDIA, 'retiro_solicitado'] as const;
export type FiltroModeracion = (typeof FILTROS_MODERACION)[number];

export interface MediaRow {
  id_media: number;
  url: string;
  proveedor_id: string | null;
  tipo: TipoMedia;
  ancho: number | null;
  alto: number | null;
  bytes: number | null;
  texto_alt: string;
  credito: string | null;
  id_evento: number | null;
  id_ficha: number | null;
  estado: EstadoMedia;
  /** Solicitud de retiro pendiente de decidir (la foto sigue visible). */
  retiro_solicitado_en: Date | null;
  subido_por: number;
  /** Se fija al registrar; las de la coordinación no invalidan consentimientos. */
  subida_por_coordinacion: boolean;
  created_at: Date;
}

/** Media con el estado de su evento, para validar transiciones. */
export interface MediaConEventoRow extends MediaRow {
  estado_evento: EstadoEvento | null;
}

/** Fila de la cola de moderacion. */
export interface MediaModeracionRow {
  id_media: number;
  url: string;
  tipo: TipoMedia;
  ancho: number | null;
  alto: number | null;
  texto_alt: string;
  credito: string | null;
  estado: EstadoMedia;
  created_at: Date;
  id_evento: number | null;
  evento_titulo: string | null;
  evento_slug: string | null;
  id_ficha: number | null;
  ficha_nombre: string | null;
  ficha_slug: string | null;
  subido_por_nombre: string | null;
  retiro_solicitado_en: Date | null;
  /** Comentario de la ultima solicitud de retiro (motivo). */
  motivo_retiro: string | null;
  fecha_retiro: Date | null;
}

/** Foto tal como la ve el publico: sin ids de usuario ni datos internos. */
export interface FotoPublicaRow {
  id_media: number;
  url: string;
  tipo: TipoMedia;
  ancho: number | null;
  alto: number | null;
  texto_alt: string;
  credito: string | null;
}

/** Una firma es de un evento o de una ficha (exactamente uno). */
export interface FirmaConsumida {
  id_evento: number | null;
  id_ficha: number | null;
  tipo: TipoMedia;
}

export interface NuevaFirma {
  publicId: string;
  idEvento: number | null;
  idFicha: number | null;
  idUsuario: number;
  tipo: TipoMedia;
  expiraEn: Date;
}

export interface NuevaMedia {
  url: string;
  proveedorId: string;
  tipo: TipoMedia;
  ancho: number;
  alto: number;
  bytes: number;
  textoAlt: string;
  credito: string | null;
  idEvento: number | null;
  idFicha: number | null;
  estado: EstadoMedia;
  subidoPor: number;
  subidaPorCoordinacion: boolean;
}

type Db = pg.PoolClient | pg.Pool;

// ─── Firmas de subida ──────────────────────────────────────────────────────

export async function insertarFirma(f: NuevaFirma): Promise<void> {
  await pool.query(
    `INSERT INTO media_firmas (public_id, id_evento, id_ficha, id_usuario, tipo, expira_en)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [f.publicId, f.idEvento, f.idFicha, f.idUsuario, f.tipo, f.expiraEn],
  );
}

/** Lee la firma sin consumirla (para revisar de quien es y a donde va). */
export async function obtenerFirma(
  publicId: string,
): Promise<(FirmaConsumida & { id_usuario: number }) | null> {
  const res = await pool.query<FirmaConsumida & { id_usuario: number }>(
    `SELECT id_evento, id_ficha, tipo, id_usuario FROM media_firmas WHERE public_id = $1`,
    [publicId],
  );
  return res.rows[0] ?? null;
}

/**
 * Consume la firma de forma atomica: solo una peticion puede marcarla como
 * usada, y solo si no vencio y la emitio el mismo usuario. Sin fila, la firma
 * no es valida (inexistente, ajena, vencida o ya usada).
 */
export async function consumirFirma(
  publicId: string,
  idUsuario: number,
): Promise<FirmaConsumida | null> {
  const res = await pool.query<FirmaConsumida>(
    `UPDATE media_firmas
     SET usada_en = now()
     WHERE public_id = $1
       AND id_usuario = $2
       AND usada_en IS NULL
       AND expira_en > now()
     RETURNING id_evento, id_ficha, tipo`,
    [publicId, idUsuario],
  );
  return res.rows[0] ?? null;
}

// Huerfana: vencida sin usar, o consumida hace mas de una hora sin que exista
// la foto registrada (el registro fallo despues de consumir la firma).
const CONDICION_HUERFANA = `(
  (f.usada_en IS NULL AND f.expira_en <= now())
  OR (
    f.usada_en < now() - interval '1 hour'
    AND NOT EXISTS (SELECT 1 FROM media m WHERE m.proveedor_id = f.public_id)
  )
)`;

export async function firmasHuerfanas(limite: number): Promise<string[]> {
  const res = await pool.query<{ public_id: string }>(
    `SELECT f.public_id FROM media_firmas f
     WHERE ${CONDICION_HUERFANA}
     ORDER BY f.expira_en
     LIMIT $1`,
    [limite],
  );
  return res.rows.map((r) => r.public_id);
}

/** Borra la firma solo si sigue siendo huerfana (por si se uso entre tanto). */
export async function borrarFirmaHuerfana(publicId: string): Promise<boolean> {
  const res = await pool.query(
    `DELETE FROM media_firmas f WHERE f.public_id = $1 AND ${CONDICION_HUERFANA}`,
    [publicId],
  );
  return (res.rowCount ?? 0) > 0;
}

/**
 * Borra las firmas de un evento que se va a eliminar y devuelve las que no
 * llegaron a registrarse como foto: su archivo puede existir en el proveedor
 * y hay que borrarlo también.
 */
export async function borrarFirmasDeEvento(
  idEvento: number,
  client: pg.PoolClient,
): Promise<string[]> {
  const res = await client.query<{ public_id: string; registrada: boolean }>(
    `DELETE FROM media_firmas f WHERE f.id_evento = $1
     RETURNING f.public_id,
               EXISTS (SELECT 1 FROM media m WHERE m.proveedor_id = f.public_id) AS registrada`,
    [idEvento],
  );
  return res.rows.filter((r) => !r.registrada).map((r) => r.public_id);
}

// ─── Media ─────────────────────────────────────────────────────────────────

/**
 * Borra todas las fotos de un evento que se va a eliminar (antes, quitar la
 * portada) y devuelve los identificadores en el proveedor para borrar los
 * archivos después de confirmar la transacción.
 */
export async function borrarMediaDeEvento(
  idEvento: number,
  client: pg.PoolClient,
): Promise<string[]> {
  await client.query(`UPDATE eventos SET id_portada = NULL WHERE id_evento = $1`, [idEvento]);
  const res = await client.query<{ proveedor_id: string | null }>(
    `DELETE FROM media WHERE id_evento = $1 RETURNING proveedor_id`,
    [idEvento],
  );
  return res.rows.map((r) => r.proveedor_id).filter((id): id is string => id !== null);
}

/**
 * Fotos de una ficha que cuentan para su limite (todas menos las rechazadas),
 * del tipo pedido: el limite es de 8 fotos mas 1 poster.
 */
export async function contarMediaActivaDeFicha(
  idFicha: number,
  tipo: TipoMedia,
  db: Db = pool,
): Promise<number> {
  const res = await db.query<{ total: number }>(
    `SELECT COUNT(*)::int AS total FROM media
     WHERE id_ficha = $1 AND tipo = $2 AND estado <> 'rechazada'`,
    [idFicha, tipo],
  );
  return res.rows[0].total;
}

/** Fotos que cuentan para el limite por evento: todas menos las rechazadas. */
export async function contarMediaActivaDeEvento(idEvento: number, db: Db = pool): Promise<number> {
  const res = await db.query<{ total: number }>(
    `SELECT COUNT(*)::int AS total FROM media WHERE id_evento = $1 AND estado <> 'rechazada'`,
    [idEvento],
  );
  return res.rows[0].total;
}

export async function insertarMedia(m: NuevaMedia, client: pg.PoolClient): Promise<MediaRow> {
  const res = await client.query<MediaRow>(
    // created_at con clock_timestamp(), no now(): una foto de ficha se inserta
    // con la fila de la ficha bloqueada, y su hora debe ser la de después del
    // bloqueo para compararse con otorgado_en (consentimiento.model).
    `INSERT INTO media
       (url, proveedor_id, tipo, ancho, alto, bytes, texto_alt, credito, id_evento, id_ficha,
        estado, subido_por, subida_por_coordinacion, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, clock_timestamp())
     RETURNING *`,
    [
      m.url,
      m.proveedorId,
      m.tipo,
      m.ancho,
      m.alto,
      m.bytes,
      m.textoAlt,
      m.credito,
      m.idEvento,
      m.idFicha,
      m.estado,
      m.subidoPor,
      m.subidaPorCoordinacion,
    ],
  );
  return res.rows[0];
}

export async function bloquearMedia(
  idMedia: number,
  client: pg.PoolClient,
): Promise<MediaConEventoRow | null> {
  const res = await client.query<MediaConEventoRow>(
    `SELECT m.*, e.estado AS estado_evento
     FROM media m
     LEFT JOIN eventos e ON e.id_evento = m.id_evento
     WHERE m.id_media = $1
     FOR UPDATE OF m`,
    [idMedia],
  );
  return res.rows[0] ?? null;
}

export async function cambiarEstadoMedia(
  idMedia: number,
  estado: EstadoMedia,
  client: pg.PoolClient,
): Promise<void> {
  // Cualquier decision de la coordinacion resuelve la solicitud pendiente.
  await client.query(
    `UPDATE media SET estado = $2, retiro_solicitado_en = NULL WHERE id_media = $1`,
    [idMedia, estado],
  );
}

/** Marca una solicitud de retiro pendiente sin ocultar la foto. */
export async function marcarRetiroSolicitado(
  idMedia: number,
  client: pg.PoolClient,
): Promise<void> {
  await client.query(
    `UPDATE media SET retiro_solicitado_en = COALESCE(retiro_solicitado_en, now())
     WHERE id_media = $1`,
    [idMedia],
  );
}

export async function obtenerMedia(idMedia: number, db: Db = pool): Promise<MediaRow | null> {
  const res = await db.query<MediaRow>(`SELECT * FROM media WHERE id_media = $1`, [idMedia]);
  return res.rows[0] ?? null;
}

export async function listarMediaDeEvento(idEvento: number): Promise<MediaRow[]> {
  const res = await pool.query<MediaRow>(
    `SELECT * FROM media WHERE id_evento = $1 ORDER BY created_at, id_media`,
    [idEvento],
  );
  return res.rows;
}

export async function listarFotosAprobadasDeEvento(idEvento: number): Promise<FotoPublicaRow[]> {
  const res = await pool.query<FotoPublicaRow>(
    `SELECT id_media, url, tipo, ancho, alto, texto_alt, credito
     FROM media
     WHERE id_evento = $1 AND estado = 'aprobada'
     ORDER BY created_at, id_media`,
    [idEvento],
  );
  return res.rows;
}

/** Todas las fotos de una ficha (para su equipo y la coordinacion). */
export async function listarMediaDeFicha(idFicha: number, db: Db = pool): Promise<MediaRow[]> {
  const res = await db.query<MediaRow>(
    `SELECT * FROM media WHERE id_ficha = $1 ORDER BY (tipo = 'poster') DESC, created_at, id_media`,
    [idFicha],
  );
  return res.rows;
}

export async function listarFotosAprobadasDeFicha(idFicha: number): Promise<FotoPublicaRow[]> {
  const res = await pool.query<FotoPublicaRow>(
    `SELECT id_media, url, tipo, ancho, alto, texto_alt, credito
     FROM media
     WHERE id_ficha = $1 AND estado = 'aprobada'
     ORDER BY (tipo = 'poster') DESC, created_at, id_media`,
    [idFicha],
  );
  return res.rows;
}

export async function listarMediaParaModeracion(
  filtro: FiltroModeracion,
): Promise<MediaModeracionRow[]> {
  const where =
    filtro === 'retiro_solicitado'
      ? `m.estado = 'aprobada' AND m.retiro_solicitado_en IS NOT NULL`
      : `m.estado = $1`;
  const res = await pool.query<MediaModeracionRow>(
    `SELECT m.id_media, m.url, m.tipo, m.ancho, m.alto, m.texto_alt, m.credito, m.estado,
            m.created_at, m.id_evento, m.retiro_solicitado_en,
            e.titulo AS evento_titulo, e.slug AS evento_slug,
            m.id_ficha, fi.nombre AS ficha_nombre, fi.slug AS ficha_slug,
            u.nombre AS subido_por_nombre,
            r.comentario AS motivo_retiro, r.fecha AS fecha_retiro
     FROM media m
     LEFT JOIN eventos e ON e.id_evento = m.id_evento
     LEFT JOIN vitrina_fichas fi ON fi.id_ficha = m.id_ficha
     LEFT JOIN users u ON u.id = m.subido_por
     LEFT JOIN LATERAL (
       SELECT a.comentario, a.fecha
       FROM vitrina_auditoria a
       WHERE a.entidad = 'media' AND a.id_entidad = m.id_media AND a.estado_nuevo IN ('retirada', 'retiro_solicitado')
       ORDER BY a.fecha DESC, a.id_auditoria DESC
       LIMIT 1
     ) r ON true
     WHERE ${where}
     ORDER BY m.created_at, m.id_media`,
    filtro === 'retiro_solicitado' ? [] : [filtro],
  );
  return res.rows;
}
