// Tipos de Vitrina y Eventos. Deben coincidir con las respuestas del backend
// (backend/src/services/evento.service.ts y media.service.ts).

export type TipoEvento = 'presentacion_final' | 'feria' | 'demo_day' | 'taller' | 'otro';
export type EstadoEvento = 'borrador' | 'publicado' | 'archivado';
export type EstadoMedia = 'pendiente' | 'aprobada' | 'rechazada' | 'retirada';
export type AccionModeracion = 'aprobar' | 'rechazar' | 'retirar' | 'mantener';
/** Filtros de la cola: los estados, mas las solicitudes frenadas (foto aun visible). */
export type FiltroModeracion = EstadoMedia | 'retiro_solicitado';
/** 'en_revision': el evento estaba bajo el freno global y la foto sigue visible. */
export type ResultadoRetiro = 'oculta' | 'en_revision';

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
  subido_por_nombre: string | null;
  retiro_solicitado_en: string | null;
  motivo_retiro: string | null;
  fecha_retiro: string | null;
}

export interface FirmaSubida {
  public_id: string;
  url: string;
  campos: Record<string, string>;
  expira_en: string;
}
