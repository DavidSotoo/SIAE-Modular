// Tipos de notificación (mismo orden que el enum tipo_notificacion de la
// migración 011) y los que tienen correo en la Fase 1.

export const TIPOS_NOTIFICACION = [
  'protocolo_enviado',
  'protocolo_correccion',
  'protocolo_validado',
  'proyecto_registrado',
  'asesoria_solicitada',
  'asesoria_respondida',
  'ficha_consentimiento_pendiente',
  'ficha_en_revision',
  'ficha_publicada',
  'ficha_cambios',
  'ficha_revocada',
  'ficha_retirada',
  'foto_por_moderar',
] as const;

export type TipoNotificacion = (typeof TIPOS_NOTIFICACION)[number];

/** Los 6 tipos de la Fase 1: los únicos que se generan y se configuran hoy. */
export const TIPOS_FASE1 = [
  'protocolo_enviado',
  'protocolo_correccion',
  'protocolo_validado',
  'proyecto_registrado',
  'asesoria_solicitada',
  'asesoria_respondida',
] as const satisfies readonly TipoNotificacion[];

export type TipoFase1 = (typeof TIPOS_FASE1)[number];

/** Límites de la tabla notificaciones (CHECK de la 011). */
export const MAX_TITULO = 120;
export const MAX_CUERPO = 500;

/** Ruta donde se eligen los correos (Mi Perfil → "Correos que recibo"). */
export const RUTA_PREFERENCIAS = '#/perfil';

/**
 * La misma regla que el CHECK de notificaciones.enlace: "#/..." o "/...",
 * nunca "//..." ni "/\..." (otro dominio para el navegador), sin espacios
 * ni barras invertidas, hasta 300 caracteres.
 */
export function esRutaInterna(enlace: string): boolean {
  return (
    enlace.length <= 300 &&
    /^(#\/|\/)/.test(enlace) &&
    !/^\/[/\\]/.test(enlace) &&
    !/[\s\\]/.test(enlace)
  );
}
