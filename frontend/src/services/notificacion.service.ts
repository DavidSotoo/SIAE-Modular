// Avisos de la campana y preferencias de correo ("Correos que recibo").
// El backend solo devuelve y modifica los avisos del usuario de la sesión.
import { api } from './api.js';

/**
 * Tipos que llevan correo (los que se configuran en "Correos que recibo").
 * Los que son solo aviso en la app (ficha_revocada, foto_por_moderar) no
 * aparecen aquí: la API los rechaza.
 */
export type TipoNotificacion =
  | 'protocolo_enviado'
  | 'protocolo_correccion'
  | 'protocolo_validado'
  | 'proyecto_registrado'
  | 'asesoria_solicitada'
  | 'asesoria_respondida'
  | 'ficha_consentimiento_pendiente'
  | 'ficha_en_revision'
  | 'ficha_publicada'
  | 'ficha_cambios'
  | 'ficha_retirada';

export interface Aviso {
  id: number;
  tipo: string;
  titulo: string;
  cuerpo: string;
  enlace: string;
  leida: boolean;
  creada_en: string;
}

export interface Avisos {
  avisos: Aviso[];
  no_leidas: number;
}

export interface PreferenciaCorreo {
  tipo: TipoNotificacion;
  correo: boolean;
}

/**
 * Lectura periódica de la campana: no se cancela al cambiar de ruta y no
 * redirige al login si la sesión venció (de eso se encarga el router).
 */
export const getAvisos = () => api.getGlobal<Avisos>('/notificaciones', true);

export const marcarAvisoLeido = (id: number) => api.patch<void>(`/notificaciones/${id}/leida`, {});

export const marcarTodosLeidos = () =>
  api.post<{ actualizadas: number }>('/notificaciones/leer-todas', {});

export const getPreferenciasCorreo = () =>
  api.get<{ preferencias: PreferenciaCorreo[] }>('/notificaciones/preferencias');

export const guardarPreferenciaCorreo = (tipo: TipoNotificacion, correo: boolean) =>
  api.put<PreferenciaCorreo>(`/notificaciones/preferencias/${tipo}`, { correo });
