// Limites de las solicitudes de retiro de fotos (publicas, sin sesion).
//
//   1. Por IP: 5 cada 15 minutos. El conteo vive en Postgres
//      (retiro_solicitudes), no en memoria: en Vercel cada instancia sin
//      servidor tendria su propio contador y el limite no se cumpliria.
//   2. Freno global por evento: si un evento ya recibio 5 solicitudes en la
//      ultima hora (entre todas las IPs), las siguientes NO ocultan la foto al
//      instante; quedan como "retiro solicitado" y la coordinacion decide.
//
// La IP nunca se guarda: solo su HMAC-SHA-256 con una sal secreta
// (RETIRO_IP_SALT), obligatoria en produccion.
import { createHmac } from 'node:crypto';

export const LIMITE_RETIROS_POR_IP = 5;
export const VENTANA_RETIROS_IP_MIN = 15;
export const LIMITE_RETIROS_POR_EVENTO = 5;
export const VENTANA_RETIROS_EVENTO_MIN = 60;
/** Las solicitudes viejas se borran en la limpieza de huerfanas. */
export const RETENCION_SOLICITUDES_HORAS = 24;

const SAL_SOLO_DESARROLLO = 'retiro-ip-sal-solo-desarrollo';

type Entorno = Record<string, string | undefined>;

/** Valida la sal al arrancar: en produccion es obligatoria. */
export function salDeIp(env: Entorno = process.env): string {
  const sal = env.RETIRO_IP_SALT?.trim();
  if (sal) {
    if (sal.length < 16) {
      throw new Error('RETIRO_IP_SALT debe tener al menos 16 caracteres');
    }
    return sal;
  }
  if (env.NODE_ENV === 'production') {
    throw new Error(
      'RETIRO_IP_SALT es obligatoria en produccion (sal secreta para el hash de IPs de los retiros). Ver docs/despliegue.md.',
    );
  }
  return SAL_SOLO_DESARROLLO;
}

/** Hash de la IP para contar solicitudes sin guardar la IP. */
export function hashDeIp(ip: string | null | undefined, sal = salDeIp()): string {
  return createHmac('sha256', sal)
    .update(ip?.trim() || 'desconocida')
    .digest('hex');
}

// Las pruebas lanzan muchas solicitudes desde la misma IP, asi que los
// limites vienen apagados con NODE_ENV=test; las pruebas que los cubren los
// encienden con activarLimitesRetiro(true).
let activos = process.env.NODE_ENV !== 'test';

export function limitesRetiroActivos(): boolean {
  return activos;
}

export function activarLimitesRetiro(valor: boolean): void {
  activos = valor;
}
