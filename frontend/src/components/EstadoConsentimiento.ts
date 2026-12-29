// Cómo se muestra la aprobación de un integrante (#36). Lo usan el equipo
// (#/mi-vitrina) y el mentor (#/revisiones-vitrina): misma regla, mismo texto.
// Cada estado lleva ícono y texto, no solo color.
import type { EstadoConsentimiento, MotivoDesactualizado } from '../types/vitrina.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { formatearFecha } from '../utils/fechas.js';

interface Presentacion {
  icono: string;
  claseIcono: string;
  claseBadge: string;
  texto: string;
}

/**
 * `publicada`: con la ficha ya pública, una aprobación anterior no significa
 * que falte algo: la ficha sigue publicada.
 */
export function presentarConsentimiento(
  estado: EstadoConsentimiento,
  opciones: { esYo?: boolean; publicada?: boolean; otorgadoEn?: string | null } = {},
): Presentacion {
  const fecha = opciones.otorgadoEn ? ` el ${formatearFecha(opciones.otorgadoEn)}` : '';
  switch (estado) {
    case 'aceptado':
      return {
        icono: 'check_circle',
        claseIcono: 'text-exito',
        claseBadge: 'badge--aceptada',
        texto: `Aprobó esta versión${fecha}`,
      };
    case 'desactualizado':
      return opciones.publicada
        ? {
            icono: 'check_circle',
            claseIcono: 'text-exito',
            claseBadge: 'badge--aceptada',
            texto: `Aprobó la versión publicada${fecha}`,
          }
        : {
            icono: 'history',
            claseIcono: 'text-muted',
            claseBadge: 'badge--borrador',
            texto: `Aprobó una versión anterior${fecha}`,
          };
    case 'revocado':
      // Solo llega para la propia persona (la API no se lo manda a otros).
      return {
        icono: 'block',
        claseIcono: 'text-muted',
        claseBadge: 'badge--cancelada',
        texto: 'Retiraste tu aprobación',
      };
    case 'pendiente':
    default:
      return {
        icono: 'schedule',
        claseIcono: 'text-muted',
        claseBadge: 'badge--pendiente',
        texto: opciones.esYo ? 'No has aprobado' : 'No ha aprobado',
      };
  }
}

/** Ícono + texto del estado (el ícono es decorativo: el texto lo dice todo). */
export function insigniaConsentimiento(
  estado: EstadoConsentimiento,
  opciones: Parameters<typeof presentarConsentimiento>[1] = {},
): string {
  const p = presentarConsentimiento(estado, opciones);
  return `<span class="material-symbols-outlined ${p.claseIcono}" aria-hidden="true">${p.icono}</span>
    <span class="badge ${p.claseBadge}">${escapeHtml(p.texto)}</span>`;
}

const TEXTO_MOTIVO: Record<MotivoDesactualizado, (version: string) => string> = {
  aviso: (v) => `cambió el aviso (ahora es la versión ${v})`,
  contenido: () => 'cambió el contenido de la ficha',
  foto: () => 'el equipo subió una foto nueva',
};

/** "Desde que la aprobaste, cambió el contenido de la ficha y el equipo subió una foto nueva." */
export function explicarMotivos(motivos: MotivoDesactualizado[], version: string): string {
  const partes = motivos.map((m) => TEXTO_MOTIVO[m](version));
  if (partes.length === 0) return '';
  const lista =
    partes.length === 1
      ? partes[0]
      : `${partes.slice(0, -1).join(', ')} y ${partes[partes.length - 1]}`;
  return `Desde que la aprobaste, ${lista}.`;
}
