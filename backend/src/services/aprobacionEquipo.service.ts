// Mayoría del equipo para publicar una ficha. ÚNICA definición: la usan el
// envío a revisión, la aprobación del mentor, el retiro de una aprobación, el
// cambio de integrantes, Mi vitrina y la vista del mentor. Qué aprobación es
// vigente lo decide consentimiento.model; aquí solo se cuenta.

export interface ResumenAprobacion {
  /** Aprobaciones vigentes de integrantes actuales. */
  aprobadas: number;
  /** Integrantes actuales del equipo. */
  integrantes: number;
  /** Cuántas aprobaciones hacen mayoría con ese equipo. */
  necesarias: number;
  suficiente: boolean;
}

/** Más de la mitad: 1 de 1, 2 de 2, 2 de 3, 3 de 4, 3 de 5. */
export function mayoriaNecesaria(integrantes: number): number {
  return Math.floor(integrantes / 2) + 1;
}

export function resumirAprobacion(equipo: readonly { vigente: boolean }[]): ResumenAprobacion {
  const aprobadas = equipo.filter((i) => i.vigente).length;
  const necesarias = mayoriaNecesaria(equipo.length);
  // Sin integrantes, necesarias es 1 y aprobadas 0: nunca es suficiente.
  return {
    aprobadas,
    integrantes: equipo.length,
    necesarias,
    suficiente: aprobadas >= necesarias,
  };
}
