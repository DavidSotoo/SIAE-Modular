// Tipos de notificación (mismo orden que el enum tipo_notificacion de la
// migración 011) y cuáles tienen correo.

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

/**
 * Tipos que llevan correo (y por eso se configuran en "Correos que recibo"),
 * en el orden en que se muestran: protocolo y asesoría, luego vitrina.
 */
export const TIPOS_CORREO_PROTOCOLO = [
  'protocolo_enviado',
  'protocolo_correccion',
  'protocolo_validado',
  'proyecto_registrado',
  'asesoria_solicitada',
  'asesoria_respondida',
] as const satisfies readonly TipoNotificacion[];

export const TIPOS_CORREO_VITRINA = [
  'ficha_consentimiento_pendiente',
  'ficha_en_revision',
  'ficha_publicada',
  'ficha_cambios',
  'ficha_retirada',
] as const satisfies readonly TipoNotificacion[];

export const TIPOS_CON_CORREO = [...TIPOS_CORREO_PROTOCOLO, ...TIPOS_CORREO_VITRINA] as const;

export type TipoConCorreo = (typeof TIPOS_CON_CORREO)[number];

/**
 * Tipos que son solo aviso en la app: nunca generan correo y no aparecen en
 * las preferencias (la API los rechaza con 400).
 */
export const TIPOS_SOLO_APP = [
  'ficha_revocada',
  'foto_por_moderar',
] as const satisfies readonly TipoNotificacion[];

export function tieneCorreo(tipo: TipoNotificacion): tipo is TipoConCorreo {
  return (TIPOS_CON_CORREO as readonly string[]).includes(tipo);
}

/** Zona de la coordinación (Guadalajara): define qué es "un día" en los avisos. */
export const ZONA_HORARIA = 'America/Mexico_City';

/**
 * Fecha AAAA-MM-DD en America/Mexico_City. Es el único lugar donde se
 * calcula el día de las llaves con límite diario (#7 y #13).
 */
export function diaLocal(ahora: Date = new Date()): string {
  // en-CA da el formato ISO (2026-12-22).
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: ZONA_HORARIA,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(ahora);
}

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
