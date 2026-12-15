// Validaciones compartidas por eventos y fichas de la vitrina.
import { badRequest } from '../utils/errors.js';

/** Ciclo escolar UdeG: año + A (enero-julio) o B (agosto-diciembre). */
export const FORMATO_CICLO = /^\d{4}[AB]$/;

export const MENSAJE_CICLO = 'El ciclo debe tener el formato 2026A o 2026B';

/** Texto recortado, o null si queda vacío. */
export function normalizarTexto(valor: string | null | undefined): string | null {
  const t = (valor ?? '').trim();
  return t.length > 0 ? t : null;
}

/** Ciclo en mayúsculas y con formato válido. */
export function validarCiclo(valor: string): string {
  const ciclo = valor.trim().toUpperCase();
  if (!FORMATO_CICLO.test(ciclo)) throw badRequest(MENSAJE_CICLO, 'CICLO_INVALIDO');
  return ciclo;
}
