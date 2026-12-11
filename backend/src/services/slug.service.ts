// Slugs de las páginas públicas de la vitrina (eventos y fichas). Mismo
// formato que el CHECK de la base: ^[a-z0-9]+(-[a-z0-9]+)*$.

/** "Demo Day: Robótica 2026B" -> "demo-day-robotica-2026b" */
export function generarSlugBase(titulo: string, respaldo = 'evento'): string {
  const slug = titulo
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/, '');
  return slug || respaldo;
}

/** Primer slug libre: base, base-2, base-3... */
export function elegirSlugLibre(base: string, ocupados: readonly string[]): string {
  if (!ocupados.includes(base)) return base;
  let n = 2;
  while (ocupados.includes(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

/** Choque con el índice UNIQUE del slug (dos altas simultáneas). */
export function esChoqueDeSlug(err: unknown, constraint: string): boolean {
  const e = err as { code?: string; constraint?: string };
  return e.code === '23505' && e.constraint === constraint;
}
