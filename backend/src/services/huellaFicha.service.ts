// Huella del contenido de una ficha y referencia de lo que la persona vio
// (issue #36: el consentimiento vale solo para el contenido aceptado).
//
// - Huella: SHA-256 de un JSON canónico, con versión de formato, de los
//   campos publicables tal como están guardados en la base. huellaDeContenido
//   es la ÚNICA función que la calcula. Guardar sin cambios reales da la misma
//   huella; el orden de las tecnologías no importa.
// - Fotos: no entran en la huella (rechazar una foto en moderación
//   invalidaría a todo el equipo). Cuentan aparte, por fecha, en
//   consentimiento.model.
// - Referencia: identifica lo que GET mi-ficha mostró (versión del aviso,
//   huella y fotos que cuentan). POST consentimiento la exige y se compara con
//   la fila de la ficha bloqueada: si algo cambió mientras la persona leía,
//   409 y no se guarda nada.
import { createHash } from 'node:crypto';
import type pg from 'pg';
import { idsTecnologiasDeFicha, type FichaRow } from '../models/ficha.model.js';
import { idsFotosQueCuentan } from '../models/consentimiento.model.js';

/** Si cambia lo que entra en la huella o cómo se serializa, sube este número. */
export const FORMATO_HUELLA = 1;
const PREFIJO_REFERENCIA = 'r1.';

/** Campos publicables de la ficha (lo que cubre el consentimiento, sin fotos). */
export type ContenidoPublicable = Pick<
  FichaRow,
  | 'nombre'
  | 'resumen'
  | 'problema'
  | 'solucion'
  | 'id_area'
  | 'ciclo'
  | 'demo_url'
  | 'repo_url'
  | 'video_url'
>;

function sha256(texto: string): string {
  return createHash('sha256').update(texto, 'utf8').digest('hex');
}

/** Ids sin repetir y en orden numérico. */
function idsOrdenados(ids: readonly number[]): number[] {
  return [...new Set(ids)].sort((a, b) => a - b);
}

/**
 * Huella del contenido publicable. El objeto se arma siempre con las mismas
 * claves en el mismo orden (JSON.stringify respeta el orden de inserción) y
 * los nulos explícitos: dos contenidos iguales dan exactamente los mismos bytes.
 */
export function huellaDeContenido(
  f: ContenidoPublicable,
  idsTecnologias: readonly number[],
): string {
  const canonico = {
    formato: FORMATO_HUELLA,
    nombre: f.nombre,
    resumen: f.resumen,
    problema: f.problema,
    solucion: f.solucion,
    id_area: f.id_area,
    ciclo: f.ciclo,
    demo_url: f.demo_url,
    repo_url: f.repo_url,
    video_url: f.video_url,
    tecnologias: idsOrdenados(idsTecnologias),
  };
  return sha256(JSON.stringify(canonico));
}

/** Huella de la ficha tal como está guardada (lee sus tecnologías con el mismo client). */
export async function huellaActual(ficha: FichaRow, db: pg.PoolClient): Promise<string> {
  return huellaDeContenido(ficha, await idsTecnologiasDeFicha(ficha.id_ficha, db));
}

/** Referencia opaca de lo que vio la persona: versión del aviso, huella y fotos. */
export function referenciaDeContenido(
  version: string,
  huella: string,
  idsFotos: readonly number[],
): string {
  return (
    PREFIJO_REFERENCIA +
    sha256(
      JSON.stringify({ formato: FORMATO_HUELLA, version, huella, fotos: idsOrdenados(idsFotos) }),
    )
  );
}

/** Referencia del contenido actual, leído con el client dado (bloqueado o en snapshot). */
export async function referenciaActual(
  ficha: FichaRow,
  version: string,
  huella: string,
  db: pg.PoolClient,
): Promise<string> {
  return referenciaDeContenido(version, huella, await idsFotosQueCuentan(ficha.id_ficha, db));
}
