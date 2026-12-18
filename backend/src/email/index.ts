// Elige el proveedor de correo según las variables de entorno.
//
// A diferencia de las fotos (Cloudinary), las notificaciones NO son
// críticas: en producción el backend arranca aunque falte Gmail. Los avisos
// de la app funcionan y los correos se quedan 'pendiente' en la bandeja (sin
// contar intentos) hasta que se configure y se vuelva a desplegar.
//
// Se decide con VERCEL_ENV y no con NODE_ENV, porque los Preview de Vercel
// también corren con NODE_ENV=production (docs/despliegue.md, sección 8):
// - VERCEL_ENV=production: solo envía con EMAIL_PROVIDER=gmail y todas sus
//   variables; con cualquier otra cosa queda "sin configurar" (y lo avisa).
// - VERCEL_ENV=preview con EMAIL_PROVIDER=gmail: NO arranca. El Preview usa
//   una copia de datos reales y no debe escribirle a nadie.
// - Local, CI y Preview: "fake" por defecto; nunca sale un correo real.
import { FakeEmailProvider } from './fake.provider.js';
import { GmailEmailProvider } from './gmail.provider.js';
import type { EmailProvider } from './emailProvider.js';

type Entorno = Record<string, string | undefined>;

export const VARIABLES_GMAIL = [
  'GMAIL_CLIENT_ID',
  'GMAIL_CLIENT_SECRET',
  'GMAIL_REFRESH_TOKEN',
  'EMAIL_FROM',
] as const;

const APP_URL_LOCAL = 'http://localhost:5173';

export type ConfigCorreo =
  | { estado: 'listo'; proveedor: EmailProvider; appUrl: string }
  | { estado: 'sin_configurar'; motivo: string; appUrl: string | null };

/**
 * Origen de la app (https://dominio) a partir de APP_URL, o null si no
 * sirve. Solo esquema y host: los enlaces se arman con rutas internas.
 */
export function normalizarAppUrl(valor: string | undefined, exigirHttps: boolean): string | null {
  const texto = valor?.trim();
  if (!texto) return null;
  let url: URL;
  try {
    url = new URL(texto);
  } catch {
    return null;
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local && !exigirHttps))
    return null;
  if (url.username || url.password || url.search || url.hash) return null;
  if (url.pathname !== '/' && url.pathname !== '') return null;
  return url.origin;
}

/** Remitente "Nombre <correo>" o "correo", sin saltos de línea. */
function remitenteValido(valor: string): boolean {
  return (
    !/[\r\n]/.test(valor) &&
    /^([^<>]*<[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+>|[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+)$/.test(valor.trim())
  );
}

export function resolverConfigCorreo(env: Entorno): ConfigCorreo {
  const entornoVercel = env.VERCEL_ENV?.trim();
  const produccion = entornoVercel === 'production';
  const nombre = env.EMAIL_PROVIDER?.trim() ?? '';

  if (entornoVercel === 'preview' && nombre === 'gmail') {
    throw new Error(
      'EMAIL_PROVIDER=gmail no está permitido en Preview: el Preview usa una copia de datos reales. ' +
        'Usa EMAIL_PROVIDER=fake (o quítala) en el entorno Preview de Vercel.',
    );
  }

  if (nombre !== '' && nombre !== 'gmail' && nombre !== 'fake') {
    const motivo = 'EMAIL_PROVIDER tiene un valor no válido (usa "gmail" o "fake")';
    if (produccion) return { estado: 'sin_configurar', motivo, appUrl: null };
    throw new Error(motivo + '.');
  }

  const appUrl = normalizarAppUrl(env.APP_URL, produccion);

  if (produccion) {
    if (nombre !== 'gmail') {
      return {
        estado: 'sin_configurar',
        motivo: nombre
          ? `EMAIL_PROVIDER es "${nombre}" y en producción solo envía "gmail"`
          : 'falta EMAIL_PROVIDER',
        appUrl,
      };
    }
  } else if (nombre !== 'gmail') {
    return {
      estado: 'listo',
      proveedor: new FakeEmailProvider(),
      appUrl: appUrl ?? APP_URL_LOCAL,
    };
  }

  // A partir de aquí: gmail (producción o local a propósito).
  const faltan = VARIABLES_GMAIL.filter((v) => !env[v]?.trim());
  const problemas: string[] = [];
  if (faltan.length > 0) problemas.push(`faltan ${faltan.join(', ')}`);
  if (env.EMAIL_FROM?.trim() && !remitenteValido(env.EMAIL_FROM)) {
    problemas.push('EMAIL_FROM no tiene el formato "Nombre <correo>" o "correo"');
  }
  if (!appUrl)
    problemas.push(
      `falta APP_URL o no es válida (${produccion ? 'https://' : 'http(s)://'} sin ruta)`,
    );

  if (problemas.length > 0) {
    const motivo = problemas.join('; ');
    if (produccion) return { estado: 'sin_configurar', motivo, appUrl };
    throw new Error(`EMAIL_PROVIDER=gmail pero ${motivo}. Ver docs/despliegue.md.`);
  }

  return {
    estado: 'listo',
    proveedor: new GmailEmailProvider({
      clientId: env.GMAIL_CLIENT_ID!.trim(),
      clientSecret: env.GMAIL_CLIENT_SECRET!.trim(),
      refreshToken: env.GMAIL_REFRESH_TOKEN!.trim(),
      remitente: env.EMAIL_FROM!.trim(),
    }),
    appUrl: appUrl!,
  };
}

/** Texto del aviso de log cuando no hay envío (sin valores, solo nombres). */
export function avisoSinConfigurar(motivo: string): string {
  return (
    `[correo] Envío de correos sin configurar: ${motivo}. Los avisos de la app funcionan y ` +
    'los correos se quedan pendientes (sin contar intentos) hasta configurar Gmail y volver a desplegar.'
  );
}

let instancia: ConfigCorreo | null = null;

/** Configuración del correo de la app (una por proceso). */
export function obtenerConfigCorreo(): ConfigCorreo {
  instancia ??= resolverConfigCorreo(process.env);
  return instancia;
}

/**
 * Valida al arrancar: lanza en Preview con gmail o con una configuración
 * local inválida; en producción sin Gmail solo avisa en el log.
 */
export function iniciarCorreo(avisar: (mensaje: string) => void = console.warn): ConfigCorreo {
  const config = obtenerConfigCorreo();
  if (config.estado === 'sin_configurar') avisar(avisoSinConfigurar(config.motivo));
  return config;
}

/** Solo para pruebas: sustituye la configuración (p. ej. "sin configurar"). */
export function reemplazarConfigCorreo(config: ConfigCorreo | null): void {
  instancia = config;
}
