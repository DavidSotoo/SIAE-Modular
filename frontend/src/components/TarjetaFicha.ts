// Tarjeta de un proyecto de la vitrina. La usan la portada y el buscador
// (/vitrina) y la vista previa del editor del equipo (#/mi-vitrina).
import { escapeHtml, safeUrl } from '../utils/escapeHtml.js';
import type { FichaTarjeta } from '../types/vitrina.js';

const MAX_CHIPS = 4;

export function hrefDeFicha(slug: string): string {
  return `/vitrina/proyectos/${encodeURIComponent(slug)}`;
}

/**
 * `nivel` es el nivel del encabezado del nombre (depende de dónde se pinte).
 * `enlazar` en false para la vista previa (la ficha aún no es pública).
 */
export function tarjetaFicha(f: FichaTarjeta, nivel: 2 | 3 = 3, enlazar = true): string {
  const portada = f.portada ? safeUrl(f.portada.url) : null;
  const nombre = escapeHtml(f.nombre);
  const titulo = enlazar
    ? `<a href="${hrefDeFicha(f.slug)}" class="ficha-card__enlace">${nombre}</a>`
    : nombre;
  const chips = f.tecnologias.slice(0, MAX_CHIPS);
  const resto = f.tecnologias.length - chips.length;
  return `
    <article class="ficha-card${f.destacado ? ' ficha-card--destacada' : ''}">
      <div class="ficha-card__media">
        ${
          portada
            ? `<img src="${escapeHtml(portada)}" alt="" loading="lazy" decoding="async" />`
            : `<span class="material-symbols-outlined ficha-card__sin-portada" aria-hidden="true">rocket_launch</span>`
        }
      </div>
      <div class="ficha-card__cuerpo">
        <div class="ficha-card__etiquetas">
          ${f.destacado ? '<span class="chip chip--destacado"><span class="material-symbols-outlined" aria-hidden="true">star</span> Destacado</span>' : ''}
          ${f.ciclo ? `<span class="chip chip--area">${escapeHtml(f.ciclo)}</span>` : ''}
          ${f.area ? `<span class="chip">${escapeHtml(f.area)}</span>` : ''}
          ${f.es_historico ? '<span class="chip">Histórico</span>' : ''}
        </div>
        <h${nivel} class="ficha-card__titulo">${titulo}</h${nivel}>
        ${f.resumen ? `<p class="ficha-card__resumen">${escapeHtml(f.resumen)}</p>` : ''}
        ${
          chips.length > 0
            ? `<ul class="ficha-card__tecnologias" aria-label="Tecnologías">
                 ${chips.map((t) => `<li class="chip chip--tecnologia">${escapeHtml(t)}</li>`).join('')}
                 ${resto > 0 ? `<li class="chip chip--tecnologia">+${resto}</li>` : ''}
               </ul>`
            : ''
        }
      </div>
    </article>`;
}
