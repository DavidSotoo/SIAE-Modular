import { notFound } from '../utils/errors.js';

/**
 * Reglas de paginación compartidas por /public/eventos y /public/fichas.
 *
 * - Sin resultados (total = 0) hay 1 página, vacía: total_paginas = 1, así
 *   que pedir la página 1 siempre responde 200 con la lista vacía.
 * - Una página mayor que la última, habiendo resultados, es 404 con un
 *   mensaje que dice cuántas páginas hay. Sin resultados no hay "última
 *   página" que rebasar: cualquier página responde 200 vacía (un enlace viejo
 *   con un filtro que ya no trae nada no es un error del cliente).
 */
export function totalPaginas(total: number, porPagina: number): number {
  return Math.max(1, Math.ceil(total / porPagina));
}

export function asegurarPaginaExiste(pagina: number, total: number, porPagina: number): number {
  const paginas = totalPaginas(total, porPagina);
  if (total > 0 && pagina > paginas) {
    throw notFound(
      `La página ${pagina} no existe; hay ${paginas} ${paginas === 1 ? 'página' : 'páginas'}`,
      'PAGINA_INEXISTENTE',
    );
  }
  return paginas;
}
