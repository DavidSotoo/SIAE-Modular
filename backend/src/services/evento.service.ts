import type pg from 'pg';
import { withTransaction } from '../config/db.js';
import {
  actualizarDatosEvento,
  bloquearEvento,
  cambiarEstadoEvento,
  insertarEvento,
  listarEventosAdmin,
  listarEventosPublicados,
  obtenerEvento,
  obtenerEventoPublicadoPorSlug,
  slugsParecidos,
  type DatosEvento,
  type EstadoEvento,
  type EventoAdminRow,
  type EventoPublicoRow,
  type EventoRow,
  type TipoEvento,
} from '../models/evento.model.js';
import {
  listarFotosAprobadasDeEvento,
  listarMediaDeEvento,
  obtenerMedia,
} from '../models/media.model.js';
import type { FotoPublicaRow, MediaRow } from '../models/media.model.js';
import {
  agendaAdminDeEvento,
  agendaPublicaDeEvento,
  type AgendaAdminRow,
} from '../models/fichaPublica.model.js';
import {
  historialDe,
  insertarAuditoria,
  type RegistroAuditoria,
} from '../models/vitrinaAuditoria.model.js';
import { asegurarTransicionEvento } from './vitrinaEstados.service.js';
import { elegirSlugLibre, esChoqueDeSlug, generarSlugBase } from './slug.service.js';
import { normalizarTexto, validarCiclo } from './vitrinaValidacion.service.js';
import { badRequest, conflict, notFound } from '../utils/errors.js';

export const EVENTOS_POR_PAGINA = 12;

export interface EntradaEvento {
  titulo: string;
  tipo: TipoEvento;
  ciclo: string;
  descripcion?: string | null;
  inicio: string;
  fin: string;
  lugar?: string | null;
  /** Solo al editar: foto aprobada del propio evento, o null para quitarla. */
  id_portada?: number | null;
}

export interface EventoPublico {
  slug: string;
  titulo: string;
  tipo: TipoEvento;
  ciclo: string;
  descripcion: string | null;
  inicio: string;
  fin: string;
  lugar: string | null;
  portada: { url: string; texto_alt: string } | null;
}

/** Proyecto en la agenda publica de un evento (solo fichas publicadas). */
export interface ProyectoEnAgenda {
  slug: string;
  nombre: string;
  resumen: string | null;
  horario: string | null;
  sala: string | null;
}

export interface EventoPublicoConGaleria extends EventoPublico {
  fotos: FotoPublicaRow[];
  agenda: ProyectoEnAgenda[];
}

export interface PaginaEventosPublicos {
  eventos: EventoPublico[];
  pagina: number;
  por_pagina: number;
  total: number;
  total_paginas: number;
}

export interface FiltrosPublicos {
  ciclo?: string;
  tipo?: TipoEvento;
  cuando?: 'proximos' | 'pasados';
  page?: number;
}

export interface DetalleEventoAdmin {
  evento: EventoRow;
  media: MediaRow[];
  historial: RegistroAuditoria[];
  agenda: AgendaAdminRow[];
}

// ─── Slugs ─────────────────────────────────────────────────────────────────

// Viven en slug.service (los comparten las fichas); se reexportan para no
// romper a quien ya los importaba de aqui.
export { elegirSlugLibre, generarSlugBase };

function esChoqueDeSlugEvento(err: unknown): boolean {
  return esChoqueDeSlug(err, 'eventos_slug_key');
}

// ─── Validacion ────────────────────────────────────────────────────────────

function validarDatos(e: EntradaEvento): DatosEvento {
  const titulo = e.titulo.trim();
  if (titulo.length < 3 || titulo.length > 200) {
    throw badRequest('El título debe tener entre 3 y 200 caracteres', 'TITULO_INVALIDO');
  }
  const ciclo = validarCiclo(e.ciclo);
  const inicio = new Date(e.inicio);
  const fin = new Date(e.fin);
  if (Number.isNaN(inicio.getTime()) || Number.isNaN(fin.getTime())) {
    throw badRequest('Las fechas de inicio y fin no son válidas', 'FECHA_INVALIDA');
  }
  if (fin < inicio) {
    throw badRequest('La fecha de fin no puede ser anterior al inicio', 'FECHAS_INVERTIDAS');
  }
  return {
    titulo,
    tipo: e.tipo,
    ciclo,
    descripcion: normalizarTexto(e.descripcion),
    inicio,
    fin,
    lugar: normalizarTexto(e.lugar),
  };
}

async function validarPortada(
  idEvento: number,
  idPortada: number | null,
  client: pg.PoolClient,
): Promise<void> {
  if (idPortada === null) return;
  const foto = await obtenerMedia(idPortada, client);
  if (!foto || foto.id_evento !== idEvento || foto.estado !== 'aprobada') {
    throw badRequest('La portada debe ser una foto aprobada de este evento', 'PORTADA_INVALIDA');
  }
}

// ─── Coordinacion ──────────────────────────────────────────────────────────

/** Crea el evento en 'borrador' y registra la creacion en la auditoria. */
export async function crearEvento(entrada: EntradaEvento, idUsuario: number): Promise<EventoRow> {
  const datos = validarDatos(entrada);
  const base = generarSlugBase(datos.titulo);

  // Dos altas simultaneas con el mismo titulo pueden elegir el mismo slug; el
  // indice UNIQUE rechaza a la segunda y aqui se reintenta con el siguiente.
  for (let intento = 0; intento < 5; intento++) {
    try {
      return await withTransaction(async (client) => {
        const slug = elegirSlugLibre(base, await slugsParecidos(base, client));
        const evento = await insertarEvento(slug, datos, idUsuario, client);
        await insertarAuditoria(
          {
            entidad: 'evento',
            idEntidad: evento.id_evento,
            estadoAnterior: null,
            estadoNuevo: evento.estado,
            idUsuario,
            comentario: 'Evento creado',
          },
          client,
        );
        return evento;
      });
    } catch (err) {
      if (!esChoqueDeSlugEvento(err)) throw err;
    }
  }
  throw conflict('No se pudo generar un identificador único para el evento, intenta de nuevo');
}

/**
 * Edita los datos. Mientras el evento es borrador, el slug sigue al titulo;
 * una vez publicado se congela para no romper enlaces ya compartidos.
 */
export async function actualizarEvento(
  idEvento: number,
  entrada: EntradaEvento,
): Promise<EventoRow> {
  const datos = validarDatos(entrada);
  return withTransaction(async (client) => {
    const actual = await bloquearEvento(idEvento, client);
    if (!actual) throw notFound('Evento no encontrado');
    if (actual.estado === 'archivado') {
      throw conflict('Un evento archivado ya no se puede editar', 'EVENTO_ARCHIVADO');
    }

    const idPortada = entrada.id_portada === undefined ? actual.id_portada : entrada.id_portada;
    await validarPortada(idEvento, idPortada, client);

    let slug = actual.slug;
    if (actual.estado === 'borrador' && datos.titulo !== actual.titulo) {
      const base = generarSlugBase(datos.titulo);
      const ocupados = (await slugsParecidos(base, client)).filter((s) => s !== actual.slug);
      slug = elegirSlugLibre(base, ocupados);
    }
    return actualizarDatosEvento(idEvento, slug, datos, idPortada, client);
  });
}

async function transicionarEvento(
  idEvento: number,
  nuevo: EstadoEvento,
  idUsuario: number,
  comentario: string,
): Promise<EventoRow> {
  return withTransaction(async (client) => {
    const actual = await bloquearEvento(idEvento, client);
    if (!actual) throw notFound('Evento no encontrado');
    asegurarTransicionEvento(actual.estado, nuevo);
    await cambiarEstadoEvento(idEvento, nuevo, client);
    await insertarAuditoria(
      {
        entidad: 'evento',
        idEntidad: idEvento,
        estadoAnterior: actual.estado,
        estadoNuevo: nuevo,
        idUsuario,
        comentario,
      },
      client,
    );
    return { ...actual, estado: nuevo };
  });
}

/** borrador -> publicado: el evento aparece en el sitio publico. */
export function publicarEvento(idEvento: number, idUsuario: number): Promise<EventoRow> {
  return transicionarEvento(idEvento, 'publicado', idUsuario, 'Evento publicado');
}

/**
 * -> archivado: oculta el evento del sitio publico. No borra nada y en la
 * Fase 1 no tiene vuelta atras. Un evento que ya paso NO necesita archivarse:
 * sigue publicado y se lista en "pasados".
 */
export function archivarEvento(idEvento: number, idUsuario: number): Promise<EventoRow> {
  return transicionarEvento(
    idEvento,
    'archivado',
    idUsuario,
    'Evento archivado (oculto del sitio público)',
  );
}

export function listarEventosCoordinacion(): Promise<EventoAdminRow[]> {
  return listarEventosAdmin();
}

export async function obtenerEventoCoordinacion(idEvento: number): Promise<DetalleEventoAdmin> {
  const evento = await obtenerEvento(idEvento);
  if (!evento) throw notFound('Evento no encontrado');
  const [media, historial, agenda] = await Promise.all([
    listarMediaDeEvento(idEvento),
    historialDe('evento', idEvento),
    agendaAdminDeEvento(idEvento),
  ]);
  return { evento, media, historial, agenda };
}

// ─── Publico ───────────────────────────────────────────────────────────────

function aPublico(fila: EventoPublicoRow): EventoPublico {
  return {
    slug: fila.slug,
    titulo: fila.titulo,
    tipo: fila.tipo,
    ciclo: fila.ciclo,
    descripcion: fila.descripcion,
    inicio: fila.inicio.toISOString(),
    fin: fila.fin.toISOString(),
    lugar: fila.lugar,
    portada:
      fila.portada_url && fila.portada_alt
        ? { url: fila.portada_url, texto_alt: fila.portada_alt }
        : null,
  };
}

/** Solo eventos publicados, de 12 en 12. Nunca borradores ni archivados. */
export async function listarEventosPublicos(f: FiltrosPublicos): Promise<PaginaEventosPublicos> {
  const pagina = Math.max(1, f.page ?? 1);
  const { filas, total } = await listarEventosPublicados({
    ciclo: f.ciclo,
    tipo: f.tipo,
    cuando: f.cuando,
    limite: EVENTOS_POR_PAGINA,
    desplazamiento: (pagina - 1) * EVENTOS_POR_PAGINA,
  });
  return {
    eventos: filas.map(aPublico),
    pagina,
    por_pagina: EVENTOS_POR_PAGINA,
    total,
    total_paginas: Math.max(1, Math.ceil(total / EVENTOS_POR_PAGINA)),
  };
}

/** Evento publicado con su galeria de fotos aprobadas. */
export async function obtenerEventoPublico(slug: string): Promise<EventoPublicoConGaleria> {
  const fila = await obtenerEventoPublicadoPorSlug(slug);
  if (!fila) throw notFound('Evento no encontrado');
  const [fotos, agenda] = await Promise.all([
    listarFotosAprobadasDeEvento(fila.id_evento),
    agendaPublicaDeEvento(fila.id_evento),
  ]);
  return {
    ...aPublico(fila),
    fotos,
    agenda: agenda.map((p) => ({
      slug: p.slug,
      nombre: p.nombre,
      resumen: p.resumen,
      horario: p.horario ? p.horario.toISOString() : null,
      sala: p.sala,
    })),
  };
}
