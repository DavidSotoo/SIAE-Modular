// Implementacion de StorageProvider sobre la API REST de Cloudinary. Se usa
// fetch + crypto en vez del SDK oficial: son tres llamadas, y asi no se suma
// otra dependencia con tipos problematicos al build de Vercel (ver los casts
// de helmet y express-rate-limit).
import { createHash } from 'node:crypto';
import {
  ETIQUETA_PENDIENTE,
  FORMATOS_PERMITIDOS,
  MAX_LADO_FOTO,
  type FirmaSubida,
  type RecursoVerificado,
  type StorageProvider,
} from './storageProvider.js';

export interface CredencialesCloudinary {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
}

interface RespuestaRecurso {
  public_id: string;
  secure_url: string;
  format: string;
  width: number;
  height: number;
  bytes: number;
  tags?: string[];
}

/**
 * Firma de Cloudinary: parametros ordenados por nombre, unidos como
 * `a=1&b=2`, seguidos del api_secret, en SHA-1 hexadecimal.
 * https://cloudinary.com/documentation/authentication_signatures
 */
export function firmarParametrosCloudinary(
  params: Record<string, string>,
  apiSecret: string,
): string {
  const cadena = Object.keys(params)
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('&');
  return createHash('sha1')
    .update(cadena + apiSecret)
    .digest('hex');
}

export class CloudinaryStorageProvider implements StorageProvider {
  readonly nombre = 'cloudinary' as const;
  private readonly base: string;

  constructor(private readonly cred: CredencialesCloudinary) {
    this.base = `https://api.cloudinary.com/v1_1/${cred.cloudName}`;
  }

  private marcaDeTiempo(): string {
    return Math.floor(Date.now() / 1000).toString();
  }

  private autorizacionBasica(): string {
    return 'Basic ' + Buffer.from(`${this.cred.apiKey}:${this.cred.apiSecret}`).toString('base64');
  }

  firmarSubida(publicId: string): FirmaSubida {
    // Todo lo que va aqui entra en la firma: el cliente no puede cambiar el
    // public_id, los formatos ni la transformacion de entrada sin invalidarla.
    const params: Record<string, string> = {
      public_id: publicId,
      timestamp: this.marcaDeTiempo(),
      tags: ETIQUETA_PENDIENTE,
      allowed_formats: FORMATOS_PERMITIDOS.join(','),
      overwrite: 'false',
      // Transformacion de entrada: limita el tamano y vuelve a codificar la
      // imagen, con lo que Cloudinary no conserva los metadatos EXIF aunque
      // un cliente se salte el paso del navegador.
      transformation: `c_limit,w_${MAX_LADO_FOTO},h_${MAX_LADO_FOTO}`,
    };
    return {
      url: `${this.base}/image/upload`,
      campos: {
        ...params,
        api_key: this.cred.apiKey,
        signature: firmarParametrosCloudinary(params, this.cred.apiSecret),
      },
    };
  }

  async verificarRecurso(publicId: string): Promise<RecursoVerificado | null> {
    const res = await fetch(
      `${this.base}/resources/image/upload/${encodeURIComponent(publicId).replace(/%2F/g, '/')}`,
      { headers: { Authorization: this.autorizacionBasica() } },
    );
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new Error(`Cloudinary respondio ${res.status} al verificar ${publicId}`);
    }
    const r = (await res.json()) as RespuestaRecurso;
    return {
      publicId: r.public_id,
      url: r.secure_url,
      formato: r.format,
      ancho: r.width,
      alto: r.height,
      bytes: r.bytes,
      etiquetas: r.tags ?? [],
    };
  }

  private async llamadaFirmada(ruta: string, params: Record<string, string>): Promise<Response> {
    const conTiempo = { ...params, timestamp: this.marcaDeTiempo() };
    const cuerpo = new URLSearchParams({
      ...conTiempo,
      api_key: this.cred.apiKey,
      signature: firmarParametrosCloudinary(conTiempo, this.cred.apiSecret),
    });
    return fetch(`${this.base}${ruta}`, { method: 'POST', body: cuerpo });
  }

  async confirmarRecurso(publicId: string): Promise<void> {
    const res = await this.llamadaFirmada('/image/tags', {
      command: 'remove',
      public_ids: publicId,
      tag: ETIQUETA_PENDIENTE,
    });
    if (!res.ok) {
      throw new Error(`Cloudinary respondio ${res.status} al quitar la etiqueta de ${publicId}`);
    }
  }

  async borrar(publicId: string): Promise<void> {
    const res = await this.llamadaFirmada('/image/destroy', {
      public_id: publicId,
      invalidate: 'true',
    });
    // destroy responde 200 con { result: 'not found' } si ya no existe.
    if (!res.ok) {
      throw new Error(`Cloudinary respondio ${res.status} al borrar ${publicId}`);
    }
  }
}
