// Vitrina pública de proyectos: buscador, detalle y destacados. Solo fichas
// publicadas. Cada respuesta se arma campo por campo: nunca sale un correo, un
// id de usuario ni una ficha sin publicar.
import {
  buscarFichasPublicadas,
  eventosDeFicha,
  listarDestacadas,
  nombresDeIntegrantes,
  obtenerFichaPublicadaPorSlug,
  opcionesDeFiltros,
  type FichaPublicaRow,
  type FichaTarjetaRow,
  type OpcionFiltroRow,
} from '../models/fichaPublica.model.js';
import { listarFotosAprobadasDeFicha, type FotoPublicaRow } from '../models/media.model.js';
import { notFound } from '../utils/errors.js';
import { asegurarPaginaExiste } from './paginacion.service.js';

export const FICHAS_POR_PAGINA = 12;
export const MAX_DESTACADOS = 6;

export interface FiltrosFichasPublicas {
  q?: string;
  ciclo?: string;
  area?: number;
  tecnologia?: number;
  mentor?: string;
  evento?: string;
  destacados?: boolean;
  orden?: 'relevancia' | 'reciente';
  page?: number;
}

export interface FichaTarjeta {
  slug: string;
  nombre: string;
  resumen: string | null;
  ciclo: string | null;
  area: string | null;
  es_historico: boolean;
  destacado: boolean;
  motivo_destacado: string | null;
  publicada_en: string | null;
  portada: { url: string; texto_alt: string } | null;
  tecnologias: string[];
}

export interface FichaPublica extends FichaTarjeta {
  problema: string | null;
  solucion: string | null;
  /** Folio que emitió la coordinación (los históricos no tienen). */
  folio: string | null;
  integrantes: string[];
  mentor: string | null;
  enlaces: { demo: string | null; repositorio: string | null; video: string | null };
  fotos: FotoPublicaRow[];
  eventos: {
    slug: string;
    titulo: string;
    inicio: string;
    horario: string | null;
    sala: string | null;
  }[];
}

export interface PaginaFichas {
  fichas: FichaTarjeta[];
  pagina: number;
  por_pagina: number;
  total: number;
  total_paginas: number;
}

function aTarjeta(f: FichaTarjetaRow): FichaTarjeta {
  return {
    slug: f.slug,
    nombre: f.nombre,
    resumen: f.resumen,
    ciclo: f.ciclo,
    area: f.area,
    es_historico: f.es_historico,
    destacado: f.destacado,
    motivo_destacado: f.destacado ? f.motivo_destacado : null,
    publicada_en: f.publicada_en ? f.publicada_en.toISOString() : null,
    portada:
      f.portada_url && f.portada_alt ? { url: f.portada_url, texto_alt: f.portada_alt } : null,
    tecnologias: f.tecnologias,
  };
}

/** Integrantes de un histórico: uno por línea, coma o punto y coma. */
function separarNombres(texto: string | null): string[] {
  return (texto ?? '')
    .split(/\r?\n|[,;]/)
    .map((n) => n.trim())
    .filter((n) => n.length > 0);
}

/**
 * Nombres visibles. Ficha de equipo: todos los integrantes actuales, hayan
 * aprobado o no (lo dice el aviso v3); basta la mayoría para publicarla. Histórico: solo si la coordinación lo cargó con nombres.
 */
async function nombresVisibles(
  f: FichaPublicaRow,
): Promise<{ integrantes: string[]; mentor: string | null }> {
  if (f.es_historico) {
    if (!f.historico_con_nombres) return { integrantes: [], mentor: null };
    return { integrantes: separarNombres(f.integrantes_texto), mentor: f.mentor_texto };
  }
  const integrantes = f.id_proyecto === null ? [] : await nombresDeIntegrantes(f.id_proyecto);
  return { integrantes, mentor: f.mentor_nombre };
}

export async function buscarFichas(f: FiltrosFichasPublicas): Promise<PaginaFichas> {
  const pagina = Math.max(1, f.page ?? 1);
  const q = (f.q ?? '').trim();
  const mentor = (f.mentor ?? '').trim();
  const { filas, total } = await buscarFichasPublicadas({
    q: q || undefined,
    ciclo: f.ciclo,
    area: f.area,
    tecnologia: f.tecnologia,
    mentor: mentor || undefined,
    evento: f.evento,
    destacados: f.destacados,
    orden: f.orden ?? (q ? 'relevancia' : 'reciente'),
    limite: FICHAS_POR_PAGINA,
    desplazamiento: (pagina - 1) * FICHAS_POR_PAGINA,
  });
  return {
    fichas: filas.map(aTarjeta),
    pagina,
    por_pagina: FICHAS_POR_PAGINA,
    total,
    total_paginas: asegurarPaginaExiste(pagina, total, FICHAS_POR_PAGINA),
  };
}

export async function obtenerFichaPublica(slug: string): Promise<FichaPublica> {
  const f = await obtenerFichaPublicadaPorSlug(slug);
  if (!f) throw notFound('Proyecto no encontrado');
  const [nombres, fotos, eventos] = await Promise.all([
    nombresVisibles(f),
    listarFotosAprobadasDeFicha(f.id_ficha),
    eventosDeFicha(f.id_ficha),
  ]);
  return {
    ...aTarjeta(f),
    problema: f.problema,
    solucion: f.solucion,
    folio: f.es_historico ? null : f.codigo_folio,
    integrantes: nombres.integrantes,
    mentor: nombres.mentor,
    enlaces: { demo: f.demo_url, repositorio: f.repo_url, video: f.video_url },
    fotos,
    eventos: eventos.map((e) => ({
      slug: e.slug,
      titulo: e.titulo,
      inicio: e.inicio.toISOString(),
      horario: e.horario ? e.horario.toISOString() : null,
      sala: e.sala,
    })),
  };
}

export async function fichasDestacadas(): Promise<FichaTarjeta[]> {
  return (await listarDestacadas(MAX_DESTACADOS)).map(aTarjeta);
}

export function filtrosDisponibles(): Promise<{
  areas: OpcionFiltroRow[];
  tecnologias: OpcionFiltroRow[];
  ciclos: string[];
}> {
  return opcionesDeFiltros();
}
