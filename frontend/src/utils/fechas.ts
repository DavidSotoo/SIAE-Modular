// Formato de fechas para toda la app. La interfaz esta en espanol de Mexico,
// asi que el formato no debe depender del idioma del navegador: con
// `toLocaleDateString()` sin argumentos, un navegador en ingles mostraba
// "10/22/2026" (mes primero) en una app en espanol.
//
// La zona horaria se fija en la de Guadalajara (CUCEI): una fecha limite o un
// cambio de estado se lee igual sin importar desde donde se consulte.
const LOCALE = 'es-MX';
const ZONA = 'America/Mexico_City';

const soloFecha = new Intl.DateTimeFormat(LOCALE, {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: ZONA,
});

const fechaYHora = new Intl.DateTimeFormat(LOCALE, {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  timeZone: ZONA,
});

/** "22 oct 2026" */
export function formatearFecha(valor: string | Date): string {
  return soloFecha.format(new Date(valor));
}

/** "22 oct 2026, 9:41 p.m." */
export function formatearFechaHora(valor: string | Date): string {
  return fechaYHora.format(new Date(valor));
}

const soloHora = new Intl.DateTimeFormat(LOCALE, {
  hour: 'numeric',
  minute: '2-digit',
  timeZone: ZONA,
});

/** "10:30 a.m." (hora de Guadalajara) */
export function formatearHora(valor: string | Date): string {
  return soloHora.format(new Date(valor));
}

const diaLargo = new Intl.DateTimeFormat(LOCALE, {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: ZONA,
});

/**
 * Rango de un evento. Mismo dia: "sábado, 22 de noviembre de 2026 · 10:00 a.m. – 3:00 p.m.";
 * dias distintos: las dos fechas con hora.
 */
export function formatearRangoEvento(inicio: string, fin: string): string {
  const a = new Date(inicio);
  const b = new Date(fin);
  if (soloFecha.format(a) === soloFecha.format(b)) {
    return `${diaLargo.format(a)} · ${soloHora.format(a)} – ${soloHora.format(b)}`;
  }
  return `${fechaYHora.format(a)} – ${fechaYHora.format(b)}`;
}

// ─── Captura de fechas en hora de Guadalajara ──────────────────────────────
// Los <input type="datetime-local"> no tienen zona: el navegador los
// interpreta en la suya. Para que un evento a las 10:00 en CUCEI se guarde a
// las 10:00 de Guadalajara aunque la coordinacion capture desde otra zona, la
// conversion se hace aqui, explicita, contra America/Mexico_City.

/** Etiqueta que acompana a los campos de fecha y hora. */
export const ETIQUETA_ZONA = 'Hora de Guadalajara';

const partesEnZona = new Intl.DateTimeFormat('en-CA', {
  timeZone: ZONA,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

function relojEnZona(
  d: Date,
): Record<'year' | 'month' | 'day' | 'hour' | 'minute' | 'second', number> {
  const p: Record<string, number> = {};
  for (const { type, value } of partesEnZona.formatToParts(d)) {
    if (type !== 'literal') p[type] = Number(value);
  }
  return p as ReturnType<typeof relojEnZona>;
}

/** Minutos que la zona de Guadalajara esta adelante de UTC en ese instante (-360 = UTC-6). */
function offsetDeZonaMin(instanteMs: number): number {
  const r = relojEnZona(new Date(instanteMs));
  const comoUtc = Date.UTC(r.year, r.month - 1, r.day, r.hour, r.minute, r.second);
  return Math.round((comoUtc - Math.floor(instanteMs / 1000) * 1000) / 60000);
}

const dos = (n: number) => String(Math.abs(n)).padStart(2, '0');

/** ISO -> valor de <input type="datetime-local"> en hora de Guadalajara. */
export function aDatetimeLocal(iso: string): string {
  const r = relojEnZona(new Date(iso));
  return `${r.year}-${dos(r.month)}-${dos(r.day)}T${dos(r.hour)}:${dos(r.minute)}`;
}

/**
 * Valor de <input type="datetime-local"> leido como hora de Guadalajara ->
 * ISO 8601 con su offset explicito (p. ej. "2026-11-22T10:00:00-06:00"), que
 * Postgres guarda en timestamptz sin ambiguedad. No usa la zona del navegador.
 */
export function desdeDatetimeLocal(valor: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(valor);
  if (!m) throw new Error(`Fecha invalida: ${valor}`);
  const [anio, mes, dia, hora, minuto] = m.slice(1).map(Number);
  const reloj = Date.UTC(anio, mes - 1, dia, hora, minuto);
  // El offset depende del instante (por si la zona vuelve a tener horario de
  // verano); dos pasadas bastan para converger.
  let offset = offsetDeZonaMin(reloj);
  offset = offsetDeZonaMin(reloj - offset * 60000);
  const signo = offset < 0 ? '-' : '+';
  return (
    `${anio}-${dos(mes)}-${dos(dia)}T${dos(hora)}:${dos(minuto)}:00` +
    `${signo}${dos(Math.trunc(offset / 60))}:${dos(offset % 60)}`
  );
}
