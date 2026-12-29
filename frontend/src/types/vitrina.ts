// Tipos de Vitrina y Eventos. Deben coincidir con las respuestas del backend
// (backend/src/services/evento.service.ts, media.service.ts y ficha*.service.ts).

export type TipoEvento = 'presentacion_final' | 'feria' | 'demo_day' | 'taller' | 'otro';
export type EstadoEvento = 'borrador' | 'publicado' | 'archivado';
export type EstadoMedia = 'pendiente' | 'aprobada' | 'rechazada' | 'retirada';
export type AccionModeracion = 'aprobar' | 'rechazar' | 'retirar';

export const ETIQUETAS_TIPO_EVENTO: Record<TipoEvento, string> = {
  presentacion_final: 'Presentación final',
  feria: 'Feria',
  demo_day: 'Demo day',
  taller: 'Taller',
  otro: 'Otro',
};

export const ETIQUETAS_ESTADO_EVENTO: Record<EstadoEvento, string> = {
  borrador: 'Borrador',
  publicado: 'Publicado',
  archivado: 'Archivado',
};

export const ETIQUETAS_ESTADO_MEDIA: Record<EstadoMedia, string> = {
  pendiente: 'Pendiente',
  aprobada: 'Aprobada',
  rechazada: 'Rechazada',
  retirada: 'Retirada',
};

// ─── Publico ───────────────────────────────────────────────────────────────

export interface FotoPublica {
  id_media: number;
  url: string;
  tipo: 'foto' | 'poster';
  ancho: number | null;
  alto: number | null;
  texto_alt: string;
  credito: string | null;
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

export interface EventoPublicoConGaleria extends EventoPublico {
  fotos: FotoPublica[];
  /** Proyectos que se presentan (solo fichas publicadas). */
  agenda: ProyectoEnAgenda[];
}

export interface PaginaEventos {
  eventos: EventoPublico[];
  pagina: number;
  por_pagina: number;
  total: number;
  total_paginas: number;
}

export interface FiltrosEventos {
  ciclo?: string;
  tipo?: TipoEvento;
  cuando?: 'proximos' | 'pasados';
  page?: number;
}

// ─── Coordinacion ──────────────────────────────────────────────────────────

export interface EventoAdmin {
  id_evento: number;
  slug: string;
  titulo: string;
  tipo: TipoEvento;
  ciclo: string;
  descripcion: string | null;
  inicio: string;
  fin: string;
  lugar: string | null;
  id_portada: number | null;
  estado: EstadoEvento;
  fotos_aprobadas?: number;
  fotos_pendientes?: number;
  fotos_activas?: number;
  /** Publicado hoy o alguna vez (según la auditoría): no se puede eliminar, solo archivar. */
  publicado_alguna_vez?: boolean;
}

export interface MediaAdmin {
  id_media: number;
  url: string;
  tipo: 'foto' | 'poster';
  ancho: number | null;
  alto: number | null;
  texto_alt: string;
  credito: string | null;
  estado: EstadoMedia;
  created_at: string;
}

export interface DetalleEventoAdmin {
  evento: EventoAdmin;
  media: MediaAdmin[];
  agenda: AgendaAdmin[];
}

export interface EntradaEvento {
  titulo: string;
  tipo: TipoEvento;
  ciclo: string;
  descripcion: string | null;
  inicio: string;
  fin: string;
  lugar: string | null;
  id_portada?: number | null;
}

export interface MediaModeracion extends MediaAdmin {
  id_evento: number | null;
  evento_titulo: string | null;
  evento_slug: string | null;
  id_ficha: number | null;
  ficha_nombre: string | null;
  ficha_slug: string | null;
  subido_por_nombre: string | null;
  motivo_retiro: string | null;
  fecha_retiro: string | null;
}

export interface FirmaSubida {
  public_id: string;
  url: string;
  campos: Record<string, string>;
  expira_en: string;
}

// ─── Fichas de proyecto (Fase 2) ───────────────────────────────────────────
// Deben coincidir con backend/src/services/ficha.service.ts y fichaPublica.service.ts.

export type EstadoFicha = 'borrador' | 'en_revision' | 'publicada' | 'rechazada' | 'retirada';
export type AccionAdminFicha = 'retirar' | 'restaurar' | 'destacar' | 'quitar_destacado';
export type OrdenFichas = 'relevancia' | 'reciente';

export const ETIQUETAS_ESTADO_FICHA: Record<EstadoFicha, string> = {
  borrador: 'Borrador',
  en_revision: 'En revisión',
  publicada: 'Publicada',
  rechazada: 'Rechazada',
  retirada: 'Retirada',
};

export const CLASE_BADGE_FICHA: Record<EstadoFicha, string> = {
  borrador: 'badge--borrador',
  en_revision: 'badge--pendiente',
  publicada: 'badge--aceptada',
  rechazada: 'badge--rechazada',
  retirada: 'badge--cancelada',
};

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

export interface EventoDeFicha {
  slug: string;
  titulo: string;
  inicio: string;
  horario: string | null;
  sala: string | null;
}

export interface FichaPublica extends FichaTarjeta {
  problema: string | null;
  solucion: string | null;
  folio: string | null;
  integrantes: string[];
  mentor: string | null;
  enlaces: { demo: string | null; repositorio: string | null; video: string | null };
  fotos: FotoPublica[];
  eventos: EventoDeFicha[];
}

export interface PaginaFichas {
  fichas: FichaTarjeta[];
  pagina: number;
  por_pagina: number;
  total: number;
  total_paginas: number;
}

export interface FiltrosFichas {
  q?: string;
  ciclo?: string;
  area?: number;
  tecnologia?: number;
  mentor?: string;
  evento?: string;
  destacados?: boolean;
  orden?: OrdenFichas;
  page?: number;
}

export interface OpcionFiltro {
  id: number;
  nombre: string;
}

export interface OpcionesFiltrosFichas {
  areas: OpcionFiltro[];
  tecnologias: OpcionFiltro[];
  ciclos: string[];
}

export interface ProyectoEnAgenda {
  slug: string;
  nombre: string;
  resumen: string | null;
  horario: string | null;
  sala: string | null;
}

export interface Tecnologia {
  id_skill: number;
  nombre: string;
}

export interface FichaDeEquipo {
  id_ficha: number;
  slug: string;
  nombre: string;
  resumen: string | null;
  problema: string | null;
  solucion: string | null;
  id_area: number | null;
  area: string | null;
  ciclo: string | null;
  demo_url: string | null;
  repo_url: string | null;
  video_url: string | null;
  estado_publicacion: EstadoFicha;
  motivo_rechazo: string | null;
  publicada_en: string | null;
  slug_congelado: boolean;
  tecnologias: Tecnologia[];
}

/**
 * Estado de la aprobación de un integrante frente al contenido actual (#36).
 * 'revocado' (la retiró) solo llega para la propia persona: para los demás se
 * ve como 'pendiente' (no ha aprobado).
 */
export type EstadoConsentimiento = 'aceptado' | 'desactualizado' | 'pendiente' | 'revocado';

/** Por qué una aprobación ya no corresponde a la ficha actual. */
export type MotivoDesactualizado = 'aviso' | 'contenido' | 'foto';

export interface IntegranteConsentimiento {
  nombre: string;
  es_lider: boolean;
  es_yo: boolean;
  estado: EstadoConsentimiento;
  vigente: boolean;
  otorgado_en: string | null;
  /** Solo para la propia persona; vacío para los demás. */
  motivos: MotivoDesactualizado[];
}

/** Avance hacia la mayoría del equipo; el cálculo es solo del servidor. */
export interface ResumenAprobacion {
  aprobadas: number;
  integrantes: number;
  necesarias: number;
  suficiente: boolean;
}

export interface MiFicha {
  proyecto: {
    titulo: string;
    descripcion: string | null;
    estado: string;
    folio: string | null;
    mentor: string | null;
    puede_tener_ficha: boolean;
  };
  ficha: FichaDeEquipo | null;
  integrantes: IntegranteConsentimiento[];
  aprobacion: ResumenAprobacion;
  /** true si retirar la aprobación propia ahora regresaría la ficha a borrador. */
  retirar_regresa_a_borrador: boolean;
  /** Lo que falta llenar para poder enviarla. */
  campos_faltantes: string[];
  aviso: { version: string; texto: string };
  /** Lo que esta respuesta muestra; POST consentimiento la exige. null sin ficha. */
  referencia_contenido: string | null;
  fotos: MediaAdmin[];
  limites: { fotos: number; posters: number };
}

export interface EntradaFicha {
  nombre: string;
  resumen: string | null;
  problema: string | null;
  solucion: string | null;
  id_area: number | null;
  ciclo: string | null;
  demo_url: string | null;
  repo_url: string | null;
  video_url: string | null;
  tecnologias: number[];
}

export interface EntradaHistorico extends EntradaFicha {
  integrantes_texto: string | null;
  mentor_texto: string | null;
  historico_con_nombres: boolean;
}

export interface FichaEnRevision {
  id_ficha: number;
  slug: string;
  nombre: string;
  resumen: string | null;
  problema: string | null;
  solucion: string | null;
  ciclo: string | null;
  area: string | null;
  demo_url: string | null;
  repo_url: string | null;
  video_url: string | null;
  proyecto_titulo: string | null;
  folio: string | null;
  mentor: string | null;
  enviada_en: string;
  integrantes: {
    nombre: string;
    estado: Exclude<EstadoConsentimiento, 'revocado'>;
    vigente: boolean;
  }[];
  aprobacion: ResumenAprobacion;
  tecnologias: string[];
  fotos_pendientes: number;
}

/** Un evento del historial de aprobaciones (solo coordinación; sin correos). */
export interface EventoConsentimiento {
  id: string;
  nombre: string;
  accion: 'otorgado' | 'revocado';
  version_texto: string;
  creado_en: string;
}

export interface FichaCoordinacion {
  id_ficha: number;
  slug: string;
  nombre: string;
  es_historico: boolean;
  estado_publicacion: EstadoFicha;
  destacado: boolean;
  motivo_destacado: string | null;
  ciclo: string | null;
  proyecto_titulo: string | null;
  codigo_folio: string | null;
  mentor_nombre: string | null;
  area_nombre: string | null;
  fotos_pendientes: number;
  updated_at: string;
}

export interface EntradaAgenda {
  id_ficha: number;
  horario: string | null;
  sala: string | null;
}

export interface AgendaAdmin {
  id_ficha: number;
  nombre: string;
  slug: string;
  estado_publicacion: EstadoFicha;
  horario: string | null;
  sala: string | null;
}
