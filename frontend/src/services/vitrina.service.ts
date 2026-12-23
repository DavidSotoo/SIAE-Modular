import { api } from './api.js';
import type {
  AccionAdminFicha,
  AccionModeracion,
  AgendaAdmin,
  DetalleEventoAdmin,
  EntradaAgenda,
  EntradaFicha,
  EntradaHistorico,
  EventoConsentimiento,
  FichaCoordinacion,
  FichaEnRevision,
  FichaPublica,
  FichaTarjeta,
  FiltrosFichas,
  MiFicha,
  OpcionesFiltrosFichas,
  PaginaFichas,
  EntradaEvento,
  EstadoMedia,
  EventoAdmin,
  EventoPublicoConGaleria,
  FiltroModeracion,
  FiltrosEventos,
  FirmaSubida,
  MediaAdmin,
  MediaModeracion,
  PaginaEventos,
  ResultadoRetiro,
} from '../types/vitrina.js';

// ─── Publico (sin sesion) ──────────────────────────────────────────────────
// skipAuthRedirect: un visitante sin sesion no debe acabar en el login.

export function listarEventosPublicos(f: FiltrosEventos = {}): Promise<PaginaEventos> {
  const q = new URLSearchParams();
  if (f.ciclo) q.set('ciclo', f.ciclo);
  if (f.tipo) q.set('tipo', f.tipo);
  if (f.cuando) q.set('cuando', f.cuando);
  if (f.page && f.page > 1) q.set('page', String(f.page));
  const qs = q.toString();
  return api.get<PaginaEventos>(`/public/eventos${qs ? '?' + qs : ''}`, true);
}

export function obtenerEventoPublico(slug: string): Promise<EventoPublicoConGaleria> {
  return api.get<EventoPublicoConGaleria>(`/public/eventos/${encodeURIComponent(slug)}`, true);
}

/** Parametros de busqueda de fichas (los mismos que se guardan en la URL). */
export function parametrosDeFichas(f: FiltrosFichas): URLSearchParams {
  const q = new URLSearchParams();
  if (f.q) q.set('q', f.q);
  if (f.ciclo) q.set('ciclo', f.ciclo);
  if (f.area) q.set('area', String(f.area));
  if (f.tecnologia) q.set('tecnologia', String(f.tecnologia));
  if (f.mentor) q.set('mentor', f.mentor);
  if (f.evento) q.set('evento', f.evento);
  if (f.destacados) q.set('destacados', 'true');
  if (f.orden) q.set('orden', f.orden);
  if (f.page && f.page > 1) q.set('page', String(f.page));
  return q;
}

export function buscarFichas(f: FiltrosFichas = {}): Promise<PaginaFichas> {
  const qs = parametrosDeFichas(f).toString();
  return api.get<PaginaFichas>(`/public/fichas${qs ? '?' + qs : ''}`, true);
}

export const opcionesDeFiltros = () =>
  api.get<OpcionesFiltrosFichas>('/public/fichas/filtros', true);

export const obtenerFichaPublica = (slug: string) =>
  api.get<FichaPublica>(`/public/fichas/${encodeURIComponent(slug)}`, true);

export const fichasDestacadas = () => api.get<FichaTarjeta[]>('/public/destacados', true);

export function solicitarRetiro(
  idMedia: number,
  motivo: string,
): Promise<{ message: string; resultado: ResultadoRetiro }> {
  return api.post(`/media/${idMedia}/solicitar-retiro`, { motivo: motivo || null }, true);
}

// ─── Coordinacion ──────────────────────────────────────────────────────────

export const listarEventosAdmin = () => api.get<EventoAdmin[]>('/admin/eventos');
export const obtenerEventoAdmin = (id: number) =>
  api.get<DetalleEventoAdmin>(`/admin/eventos/${id}`);
export const crearEvento = (e: EntradaEvento) => api.post<EventoAdmin>('/admin/eventos', e);
export const actualizarEvento = (id: number, e: EntradaEvento) =>
  api.put<EventoAdmin>(`/admin/eventos/${id}`, e);
export const publicarEvento = (id: number) =>
  api.post<EventoAdmin>(`/admin/eventos/${id}/publicar`, {});
export const archivarEvento = (id: number) => api.delete<EventoAdmin>(`/admin/eventos/${id}`);
/** Borra de verdad un evento que nunca se publicó (409 si alguna vez lo estuvo). */
export const eliminarEvento = (id: number) => api.post<void>(`/admin/eventos/${id}/eliminar`, {});

export const colaModeracion = (filtro: FiltroModeracion) =>
  api.get<MediaModeracion[]>(`/admin/media?estado=${filtro}`);
export const moderarFoto = (id: number, accion: AccionModeracion, comentario?: string) =>
  api.patch<{ id_media: number; estado: EstadoMedia }>(`/admin/media/${id}`, {
    accion,
    comentario: comentario || null,
  });

export const listarFichasAdmin = () => api.get<FichaCoordinacion[]>('/admin/fichas');
export const historialConsentimientos = (id: number) =>
  api.get<EventoConsentimiento[]>(`/admin/fichas/${id}/consentimientos`);
export const crearHistorico = (h: EntradaHistorico) =>
  api.post<{ id_ficha: number; slug: string }>('/admin/fichas', h);
export const accionFichaAdmin = (id: number, accion: AccionAdminFicha, comentario?: string) =>
  api.patch<FichaCoordinacion>(`/admin/fichas/${id}`, { accion, comentario: comentario || null });
export const asignarAgenda = (idEvento: number, proyectos: EntradaAgenda[]) =>
  api.put<AgendaAdmin[]>(`/admin/eventos/${idEvento}/proyectos`, { proyectos });

// ─── Alumno: mi ficha ──────────────────────────────────────────────────────

export const obtenerMiFicha = () => api.get<MiFicha>('/vitrina/mi-ficha');
export const guardarMiFicha = (f: EntradaFicha) => api.put<MiFicha>('/vitrina/mi-ficha', f);
export const enviarMiFicha = () => api.post<MiFicha>('/vitrina/mi-ficha/enviar', {});
export const retirarMiFicha = (motivo: string) =>
  api.post<MiFicha>('/vitrina/mi-ficha/retirar', { motivo: motivo || null });
/** Acepta lo que se vio: la referencia que devolvió GET mi-ficha (#36). */
export const darConsentimiento = (referencia: string) =>
  api.post<MiFicha>('/vitrina/mi-ficha/consentimiento', { referencia });
export const revocarConsentimiento = () => api.delete<MiFicha>('/vitrina/mi-ficha/consentimiento');

// ─── Mentor (y coordinacion): revision ─────────────────────────────────────

export const listarRevisiones = () => api.get<FichaEnRevision[]>('/vitrina/revisiones');
export const aprobarFicha = (id: number) =>
  api.post<{ id_ficha: number; slug: string }>(`/vitrina/fichas/${id}/aprobar`, {});
export const rechazarFicha = (id: number, motivo: string) =>
  api.post<{ id_ficha: number }>(`/vitrina/fichas/${id}/rechazar`, { motivo });

// ─── Subida de fotos ───────────────────────────────────────────────────────

/**
 * Sube el archivo directo al proveedor (Cloudinary, o el falso en local) con
 * la firma emitida por el backend. Usa XMLHttpRequest y no fetch porque fetch
 * no reporta el progreso de subida.
 */
function subirAlProveedor(
  firma: FirmaSubida,
  archivo: Blob,
  alProgresar: (fraccion: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const datos = new FormData();
    for (const [k, v] of Object.entries(firma.campos)) datos.append(k, v);
    datos.append('file', archivo);

    const xhr = new XMLHttpRequest();
    xhr.open('POST', firma.url);
    xhr.upload.addEventListener('progress', (e) => {
      if (e.lengthComputable) alProgresar(e.loaded / e.total);
    });
    xhr.addEventListener('load', () =>
      xhr.status >= 200 && xhr.status < 300
        ? resolve()
        : reject(new Error('El almacenamiento rechazó la foto')),
    );
    xhr.addEventListener('error', () => reject(new Error('No se pudo subir la foto')));
    xhr.send(datos);
  });
}

/** Destino: un evento (coordinacion) o una ficha (coordinacion o su equipo). */
export interface FotoASubir {
  idEvento?: number;
  idFicha?: number;
  tipo?: 'foto' | 'poster';
  archivo: Blob;
  textoAlt: string;
  credito: string;
}

/** Firma -> subida directa con progreso -> registro en el backend. */
export async function subirFoto(
  f: FotoASubir,
  alProgresar: (fraccion: number) => void,
): Promise<MediaAdmin> {
  const firma = await api.post<FirmaSubida>('/media/firma', {
    id_evento: f.idEvento,
    id_ficha: f.idFicha,
    tipo: f.tipo,
    tipo_mime: f.archivo.type,
    bytes: f.archivo.size,
  });
  await subirAlProveedor(firma, f.archivo, alProgresar);
  return api.post<MediaAdmin>('/media', {
    public_id: firma.public_id,
    texto_alt: f.textoAlt,
    credito: f.credito || null,
  });
}
