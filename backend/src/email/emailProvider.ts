// Contrato del envío de correos. Igual que StorageProvider: una
// implementación real (gmail) y una falsa (fake) para desarrollo, CI y
// Preview, elegidas con EMAIL_PROVIDER (ver email/index.ts).

export interface MensajeCorreo {
  /** Dirección del destinatario. Solo vive en memoria durante el envío. */
  para: string;
  asunto: string;
  html: string;
  texto: string;
}

/**
 * Por qué falló un envío, para decidir qué hace la bandeja:
 * - cuota: se acabó el cupo diario; se reintenta en 24 h sin contar intento.
 * - transitorio: red, 5xx, token caducado...; cuenta intento y espera.
 * - permanente: el proveedor rechazó el mensaje (p. ej. dirección inválida);
 *   reintentar no sirve, así que queda 'fallido' de inmediato.
 */
export type TipoFalla = 'cuota' | 'transitorio' | 'permanente';

export type ResultadoEnvio =
  | { ok: true; idProveedor: string }
  | {
      ok: false;
      tipo: TipoFalla;
      /** Código corto sin datos personales (va a correos_salida.ultimo_error). */
      codigo: string;
    };

export interface EmailProvider {
  readonly nombre: 'gmail' | 'fake';
  enviar(mensaje: MensajeCorreo, senal?: AbortSignal): Promise<ResultadoEnvio>;
  /**
   * Comprueba que las credenciales siguen sirviendo (el job diario lo llama:
   * así el refresh token no pasa 6 meses sin usarse y una revocación aparece
   * en el log). Devuelve null si todo bien, o un código corto si no.
   */
  verificarCredenciales(senal?: AbortSignal): Promise<string | null>;
}
