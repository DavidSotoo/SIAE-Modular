// ─── Error Messages ──────────────────────────────────────────────────────────
// Mapeo centralizado de códigos de error del backend a mensajes amigables en español.
// Diseñado para ser extensible: agregar nuevos códigos aquí afecta todos los componentes.
import { MAX_INTEGRANTES } from '../constants.js';
import { ApiRequestError } from './api.js';

/** Código de error devuelto por el backend en { error, code } */
type ApiErrorCode = string;

const ERROR_MESSAGES: Record<string, string> = {
  // Team Requests
  ALREADY_MEMBER: 'Este alumno ya es integrante del proyecto.',
  PROJECT_FULL: `El proyecto ya alcanzó el máximo de ${MAX_INTEGRANTES} integrantes.`,
  ALUMNO_HAS_PROJECT: 'El alumno ya tiene un proyecto activo y no puede unirse a otro.',
  DUPLICATE_REQUEST: 'Ya existe una solicitud pendiente para este alumno en este proyecto.',
  NOT_PROJECT_MEMBER: 'Debes ser integrante del proyecto para realizar esta acción.',

  // Advisor Requests
  ADVISOR_NO_CUPO: 'El asesor no está disponible o no tiene cupo libre en este momento.',
  DUPLICATE_ADVISOR_REQUEST:
    'Ya enviaste una solicitud de asesoría a este mentor para este proyecto.',
  ALREADY_HAS_MENTOR: 'El proyecto ya tiene un asesor asignado.',

  // Login con Google
  DOMAIN_NOT_ALLOWED:
    'Ese correo no pertenece a la UDG. Inicia sesión con tu cuenta institucional (@alumnos.udg.mx o @academicos.udg.mx).',

  // Vitrina y Eventos
  FIRMA_INVALIDA: 'La autorización de subida venció o ya se usó. Vuelve a subir la foto.',
  EVENTO_ARCHIVADO: 'El evento está archivado y ya no se puede modificar.',
  TRANSICION_INVALIDA:
    'Esa acción ya no aplica: alguien más cambió el estado. Actualiza la página.',
  SIN_SOLICITUD: 'Esa solicitud de retiro ya se resolvió. Actualiza la página.',
  FORMATO_NO_PERMITIDO: 'Solo se permiten fotos JPG, PNG o WebP.',
  ARCHIVO_DEMASIADO_GRANDE: 'La foto no puede pesar más de 10 MB.',
  TEXTO_ALT_REQUERIDO: 'Describe la foto en el texto alternativo (máximo 300 caracteres).',
  RECURSO_NO_ENCONTRADO: 'La foto no llegó al almacenamiento. Vuelve a subirla.',
  RECURSO_INVALIDO: 'La foto subida no cumple el formato o tamaño permitido.',
  CICLO_INVALIDO: 'El ciclo debe tener el formato 2026A o 2026B.',
  FECHAS_INVERTIDAS: 'La fecha de fin no puede ser anterior al inicio.',
  PORTADA_INVALIDA: 'La portada debe ser una foto aprobada de este evento.',
  MOTIVO_DEMASIADO_LARGO: 'El motivo no puede pasar de 500 caracteres.',
  RATE_LIMITED: 'Demasiadas solicitudes. Espera unos minutos e inténtalo de nuevo.',

  // Genéricos HTTP
  UNAUTHORIZED: 'Tu sesión expiró. Por favor inicia sesión nuevamente.',
  FORBIDDEN: 'No tienes permiso para realizar esta acción.',
  NOT_FOUND: 'El recurso solicitado no fue encontrado.',
  CONFLICT: 'Hubo un conflicto con el estado actual del recurso.',
};

/**
 * Codigos cuyo mensaje del servidor ya es el que hay que mostrar: viene en
 * español y trae el detalle (quiénes faltan por consentir, qué campos faltan,
 * el límite de fotos de un evento o de una ficha...).
 */
const MENSAJE_DEL_SERVIDOR = new Set([
  'VALIDATION_ERROR',
  'LIMITE_FOTOS',
  'CONSENTIMIENTO_INCOMPLETO',
  'FICHA_INCOMPLETA',
  'FICHA_NO_EDITABLE',
  'FICHA_NO_PUBLICADA',
  'FICHA_HISTORICA',
  'PROYECTO_NO_REGISTRADO',
  'SIN_PROYECTO',
  'SIN_FICHA',
  'SIN_CONSENTIMIENTO',
  'FICHA_CAMBIO_AL_ACEPTAR',
  'REFERENCIA_REQUERIDA',
  'SOLO_HISTORICOS',
  'MOTIVO_REQUERIDO',
  'MOTIVO_INVALIDO',
  'ENLACE_INVALIDO',
  'NOMBRE_INVALIDO',
  'RESUMEN_INVALIDO',
  'PROBLEMA_INVALIDO',
  'SOLUCION_INVALIDA',
  'AREA_INVALIDA',
  'TECNOLOGIA_INVALIDA',
  'DEMASIADAS_TECNOLOGIAS',
  'AGENDA_DUPLICADA',
  'SALA_INVALIDA',
  'DESTINO_REQUERIDO',
]);

const GENERIC_SERVER_ERROR = 'Ocurrió un error en el servidor. Inténtalo más tarde.';
const GENERIC_CLIENT_ERROR = 'Ocurrió un error inesperado. Verifica tu conexión.';

/**
 * Devuelve el mensaje amigable para un código/mensaje de error del backend.
 * Si no hay un mapeo para el código, devuelve un mensaje genérico según el status HTTP.
 *
 * @param code    Código de error del backend (opcional)
 * @param status  Código HTTP (opcional, para fallback genérico)
 */
export function getErrorMessage(code?: ApiErrorCode, status?: number): string {
  if (code && code in ERROR_MESSAGES) {
    return ERROR_MESSAGES[code];
  }
  if (status) {
    if (status === 401) return ERROR_MESSAGES.UNAUTHORIZED;
    if (status === 403) return ERROR_MESSAGES.FORBIDDEN;
    if (status === 404) return ERROR_MESSAGES.NOT_FOUND;
    if (status === 409) return ERROR_MESSAGES.CONFLICT;
    if (status >= 500) return GENERIC_SERVER_ERROR;
  }
  return GENERIC_CLIENT_ERROR;
}

/**
 * Mensaje amigable para cualquier error atrapado en un `catch`. Los errores de
 * la API (ApiRequestError) traen `code` y `status`; cualquier otro cae en el
 * mensaje generico.
 */
export function mensajeDeError(err: unknown): string {
  if (err instanceof ApiRequestError) {
    if (err.code && MENSAJE_DEL_SERVIDOR.has(err.code) && err.message) return err.message;
    return getErrorMessage(err.code, err.status);
  }
  return GENERIC_CLIENT_ERROR;
}
