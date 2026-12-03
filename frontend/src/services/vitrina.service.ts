import { api } from './api.js';
import type {
  AccionModeracion,
  DetalleEventoAdmin,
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

export const colaModeracion = (filtro: FiltroModeracion) =>
  api.get<MediaModeracion[]>(`/admin/media?estado=${filtro}`);
export const moderarFoto = (id: number, accion: AccionModeracion, comentario?: string) =>
  api.patch<{ id_media: number; estado: EstadoMedia }>(`/admin/media/${id}`, {
    accion,
    comentario: comentario || null,
  });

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

export interface FotoASubir {
  idEvento: number;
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
