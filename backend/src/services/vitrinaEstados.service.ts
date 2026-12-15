// Maquinas de estado de la vitrina. Es el unico lugar que decide que
// transicion es valida; evento.service y media.service lo consultan antes de
// tocar la base, y cada transicion aplicada queda en vitrina_auditoria.
import type { EstadoEvento } from '../models/evento.model.js';
import type { EstadoMedia } from '../models/media.model.js';
import type { EstadoFicha } from '../models/ficha.model.js';
import { conflict } from '../utils/errors.js';

/**
 * Eventos. Un evento que ya ocurrio sigue 'publicado' y aparece en "pasados";
 * 'archivado' es lo que lo oculta del sitio publico, y en la Fase 1 es
 * definitivo (no hay salida de 'archivado').
 */
export const TRANSICIONES_EVENTO: Record<EstadoEvento, readonly EstadoEvento[]> = {
  borrador: ['publicado', 'archivado'],
  publicado: ['archivado'],
  archivado: [],
};

/**
 * Fotos. 'retirada' es la que alguien pidio quitar (o quito la coordinacion):
 * deja de verse al instante y la coordinacion decide si la restaura
 * (-> aprobada) o la rechaza. Una rechazada se borra del proveedor.
 */
export const TRANSICIONES_MEDIA: Record<EstadoMedia, readonly EstadoMedia[]> = {
  pendiente: ['aprobada', 'rechazada'],
  aprobada: ['retirada'],
  retirada: ['aprobada', 'rechazada'],
  rechazada: [],
};

/**
 * Fichas de proyecto (Fase 2).
 *   borrador -> en_revision: el equipo la envia (con consentimiento completo).
 *   en_revision -> publicada | rechazada: el mentor asignado o la coordinacion.
 *   en_revision | publicada -> borrador: un integrante revoca su consentimiento.
 *   * -> retirada: el equipo o la coordinacion la quitan del sitio publico.
 *   retirada -> borrador: el equipo la retoma (necesita aprobarse otra vez).
 *   retirada -> publicada: solo historicos, los restaura la coordinacion.
 */
export const TRANSICIONES_FICHA: Record<EstadoFicha, readonly EstadoFicha[]> = {
  borrador: ['en_revision', 'retirada'],
  en_revision: ['publicada', 'rechazada', 'borrador', 'retirada'],
  rechazada: ['en_revision', 'retirada'],
  publicada: ['borrador', 'retirada'],
  retirada: ['borrador', 'publicada'],
};

const NOMBRE_ESTADO_FICHA: Record<EstadoFicha, string> = {
  borrador: 'borrador',
  en_revision: 'en revisión',
  publicada: 'publicada',
  rechazada: 'rechazada',
  retirada: 'retirada',
};

export function puedeTransicionarFicha(de: EstadoFicha, a: EstadoFicha): boolean {
  return TRANSICIONES_FICHA[de].includes(a);
}

export function asegurarTransicionFicha(de: EstadoFicha, a: EstadoFicha): void {
  if (!puedeTransicionarFicha(de, a)) {
    throw conflict(
      `Una ficha ${NOMBRE_ESTADO_FICHA[de]} no puede pasar a ${NOMBRE_ESTADO_FICHA[a]}`,
      'TRANSICION_INVALIDA',
    );
  }
}

export function puedeTransicionarEvento(de: EstadoEvento, a: EstadoEvento): boolean {
  return TRANSICIONES_EVENTO[de].includes(a);
}

export function puedeTransicionarMedia(de: EstadoMedia, a: EstadoMedia): boolean {
  return TRANSICIONES_MEDIA[de].includes(a);
}

export function asegurarTransicionEvento(de: EstadoEvento, a: EstadoEvento): void {
  if (!puedeTransicionarEvento(de, a)) {
    throw conflict(`Un evento en "${de}" no puede pasar a "${a}"`, 'TRANSICION_INVALIDA');
  }
}

export function asegurarTransicionMedia(de: EstadoMedia, a: EstadoMedia): void {
  if (!puedeTransicionarMedia(de, a)) {
    throw conflict(`Una foto en "${de}" no puede pasar a "${a}"`, 'TRANSICION_INVALIDA');
  }
}
