// Envío con la API REST de Gmail (solo el permiso gmail.send), con fetch
// directo en vez del paquete googleapis:
//   1. POST https://oauth2.googleapis.com/token  (grant_type=refresh_token)
//   2. POST https://gmail.googleapis.com/gmail/v1/users/me/messages/send
// El access token se guarda en memoria hasta un minuto antes de vencer.
// Nada de lo que se registra (códigos de error) lleva direcciones ni textos.
import { randomBytes } from 'node:crypto';
import type { EmailProvider, MensajeCorreo, ResultadoEnvio } from './emailProvider.js';

export const URL_TOKEN = 'https://oauth2.googleapis.com/token';
export const URL_ENVIO = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';

export interface ConfigGmail {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  /** "Nombre <cuenta@gmail.com>" o solo la dirección. */
  remitente: string;
}

/** Razones de Google que significan "se acabó el cupo" (403 o 429). */
const RAZONES_CUOTA = new Set([
  'rateLimitExceeded',
  'userRateLimitExceeded',
  'dailyLimitExceeded',
  'quotaExceeded',
]);

type FetchFn = typeof fetch;

/** Lee { error: { errors: [{ reason }] , status, message } } sin asumir la forma. */
function razonesDeError(cuerpo: unknown): { razones: string[]; mensaje: string } {
  const razones: string[] = [];
  let mensaje = '';
  if (typeof cuerpo === 'object' && cuerpo !== null && 'error' in cuerpo) {
    const error = (cuerpo as { error: unknown }).error;
    if (typeof error === 'string') razones.push(error); // endpoint de token
    if (typeof error === 'object' && error !== null) {
      const e = error as { errors?: unknown; status?: unknown; message?: unknown };
      if (Array.isArray(e.errors)) {
        for (const item of e.errors) {
          if (typeof item === 'object' && item !== null && 'reason' in item) {
            const r = (item as { reason: unknown }).reason;
            if (typeof r === 'string') razones.push(r);
          }
        }
      }
      if (typeof e.status === 'string') razones.push(e.status);
      if (typeof e.message === 'string') mensaje = e.message;
    }
  }
  return { razones, mensaje };
}

async function leerJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

/** Un código corto para ultimo_error: solo letras, dígitos y _ (sin datos). */
function codigoSeguro(texto: string): string {
  return texto.replace(/[^A-Za-z0-9_]/g, '').slice(0, 60) || 'desconocido';
}

/** Encabezado en UTF-8 según RFC 2047 (solo si hace falta). */
export function codificarEncabezado(texto: string): string {
  if (/^[\x20-\x7E]*$/.test(texto)) return texto;
  return `=?UTF-8?B?${Buffer.from(texto, 'utf8').toString('base64')}?=`;
}

/** "Nombre <correo>" con el nombre codificado si no es ASCII. */
function remitenteCodificado(remitente: string): string {
  const m = /^\s*(.*?)\s*<([^<>\s]+)>\s*$/.exec(remitente);
  if (!m) return remitente.trim();
  const nombre = m[1].replace(/^"|"$/g, '');
  return nombre ? `${codificarEncabezado(nombre)} <${m[2]}>` : m[2];
}

function base64Lineas(texto: string): string {
  return (
    Buffer.from(texto, 'utf8')
      .toString('base64')
      .match(/.{1,76}/g) ?? []
  ).join('\r\n');
}

/** Una dirección sin saltos de línea ni caracteres que rompan el encabezado. */
export function direccionValida(direccion: string): boolean {
  return /^[^\s<>()",;:\\@]+@[^\s<>()",;:\\@]+\.[^\s<>()",;:\\@]+$/.test(direccion);
}

/** Mensaje MIME multipart/alternative (texto y HTML) en UTF-8. */
export function construirMime(remitente: string, mensaje: MensajeCorreo): string {
  const limite = `siae-${randomBytes(12).toString('hex')}`;
  return [
    `From: ${remitenteCodificado(remitente)}`,
    `To: ${mensaje.para}`,
    `Subject: ${codificarEncabezado(mensaje.asunto)}`,
    'MIME-Version: 1.0',
    // Correo automático: los clientes y filtros no deben contestarlo.
    'Auto-Submitted: auto-generated',
    `Content-Type: multipart/alternative; boundary="${limite}"`,
    '',
    `--${limite}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    base64Lineas(mensaje.texto),
    `--${limite}`,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    base64Lineas(mensaje.html),
    `--${limite}--`,
    '',
  ].join('\r\n');
}

export class GmailEmailProvider implements EmailProvider {
  readonly nombre = 'gmail' as const;

  private token: { valor: string; venceEn: number } | null = null;

  constructor(
    private readonly config: ConfigGmail,
    private readonly fetchFn: FetchFn = fetch,
  ) {}

  /** Pide un access token (o usa el guardado). Devuelve el token o un código de falla. */
  private async accessToken(
    senal?: AbortSignal,
  ): Promise<{ token: string } | { falla: ResultadoEnvio & { ok: false } }> {
    if (this.token && this.token.venceEn > Date.now()) return { token: this.token.valor };
    let res: Response;
    try {
      res = await this.fetchFn(URL_TOKEN, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: this.config.clientId,
          client_secret: this.config.clientSecret,
          refresh_token: this.config.refreshToken,
          grant_type: 'refresh_token',
        }).toString(),
        signal: senal,
      });
    } catch {
      return { falla: { ok: false, tipo: 'transitorio', codigo: 'token_red' } };
    }
    const cuerpo = await leerJson(res);
    if (!res.ok) {
      const { razones } = razonesDeError(cuerpo);
      // invalid_grant: el refresh token se revocó o venció. Cuenta como
      // intento; el job diario lo deja en el log para que se renueve.
      return {
        falla: {
          ok: false,
          tipo: 'transitorio',
          codigo: `token_${codigoSeguro(razones[0] ?? String(res.status))}`,
        },
      };
    }
    const datos = cuerpo as { access_token?: unknown; expires_in?: unknown } | null;
    if (!datos || typeof datos.access_token !== 'string') {
      return { falla: { ok: false, tipo: 'transitorio', codigo: 'token_sin_access_token' } };
    }
    const segundos = typeof datos.expires_in === 'number' ? datos.expires_in : 3600;
    this.token = { valor: datos.access_token, venceEn: Date.now() + (segundos - 60) * 1000 };
    return { token: datos.access_token };
  }

  async enviar(mensaje: MensajeCorreo, senal?: AbortSignal): Promise<ResultadoEnvio> {
    if (!direccionValida(mensaje.para)) {
      return { ok: false, tipo: 'permanente', codigo: 'direccion_invalida' };
    }
    const acceso = await this.accessToken(senal);
    if ('falla' in acceso) return acceso.falla;

    const raw = Buffer.from(construirMime(this.config.remitente, mensaje), 'utf8').toString(
      'base64url',
    );
    let res: Response;
    try {
      res = await this.fetchFn(URL_ENVIO, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${acceso.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ raw }),
        signal: senal,
      });
    } catch {
      return { ok: false, tipo: 'transitorio', codigo: 'envio_red' };
    }
    const cuerpo = await leerJson(res);
    if (res.ok) {
      const id = (cuerpo as { id?: unknown } | null)?.id;
      return { ok: true, idProveedor: typeof id === 'string' ? id : 'sin_id' };
    }

    const { razones, mensaje: texto } = razonesDeError(cuerpo);
    const codigo = `gmail_${res.status}_${codigoSeguro(razones[0] ?? '')}`;
    const esCuota =
      res.status === 429 ||
      (res.status === 403 && razones.some((r) => RAZONES_CUOTA.has(r))) ||
      // Límite de envío de la cuenta ("Mail sending limit exceeded" / "User-rate limit exceeded").
      ((res.status === 400 || res.status === 403) && /limit exceeded/i.test(texto));
    if (esCuota) return { ok: false, tipo: 'cuota', codigo };
    if (res.status === 401) {
      // Token rechazado: se descarta el guardado y se reintenta más tarde.
      this.token = null;
      return { ok: false, tipo: 'transitorio', codigo };
    }
    if (res.status === 400) return { ok: false, tipo: 'permanente', codigo };
    return { ok: false, tipo: 'transitorio', codigo };
  }

  async verificarCredenciales(senal?: AbortSignal): Promise<string | null> {
    this.token = null; // fuerza el uso del refresh token
    const acceso = await this.accessToken(senal);
    return 'falla' in acceso ? acceso.falla.codigo : null;
  }
}
