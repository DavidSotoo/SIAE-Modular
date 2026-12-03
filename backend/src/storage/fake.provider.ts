// StorageProvider falso para pruebas y desarrollo local sin cuenta de
// Cloudinary. Imita su contrato: el navegador sube con una firma a un endpoint
// del propio backend (/api/media/fake-subida) y las fotos se sirven desde
// /api/media/fake/:archivo. Guarda en una carpeta temporal del sistema (no en
// memoria) para que sobrevivan a los reinicios de `tsx watch`.
//
// Nunca se usa en produccion: storage/index.ts se niega a arrancar si
// NODE_ENV=production y el proveedor no es Cloudinary.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { leerInfoImagen } from './dimensionesImagen.js';
import {
  ETIQUETA_PENDIENTE,
  FORMATOS_PERMITIDOS,
  MAX_BYTES_FOTO,
  type FirmaSubida,
  type FormatoImagen,
  type RecursoVerificado,
  type StorageProvider,
} from './storageProvider.js';

interface Metadatos {
  publicId: string;
  formato: FormatoImagen;
  ancho: number;
  alto: number;
  bytes: number;
  etiquetas: string[];
}

export interface OpcionesFake {
  /** Origen publico del backend, para armar las URLs de subida y de las fotos. */
  baseUrl: string;
  /** Secreto con el que se firman las subidas falsas. */
  secreto: string;
  /** Carpeta donde se guardan los archivos. */
  carpeta?: string;
}

export const MIME_POR_FORMATO: Record<FormatoImagen, string> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

export class FakeStorageProvider implements StorageProvider {
  readonly nombre = 'fake' as const;
  private readonly carpeta: string;

  constructor(private readonly opciones: OpcionesFake) {
    this.carpeta = opciones.carpeta ?? join(tmpdir(), 'siae-fake-storage');
    mkdirSync(this.carpeta, { recursive: true });
  }

  /** El public_id lleva "/" (vitrina/eventos/1/uuid); en disco se aplana. */
  static nombreArchivo(publicId: string): string {
    return encodeURIComponent(publicId);
  }

  private ruta(publicId: string, ext: 'bin' | 'json'): string {
    return join(this.carpeta, `${FakeStorageProvider.nombreArchivo(publicId)}.${ext}`);
  }

  private firmar(publicId: string): string {
    return createHmac('sha256', this.opciones.secreto).update(publicId).digest('hex');
  }

  firmarSubida(publicId: string): FirmaSubida {
    return {
      url: `${this.opciones.baseUrl}/api/media/fake-subida`,
      campos: { public_id: publicId, signature: this.firmar(publicId) },
    };
  }

  /**
   * Lo que haria Cloudinary al recibir la subida: valida la firma y el
   * formato, y guarda el archivo con la etiqueta de pendiente.
   */
  recibirSubida(campos: Record<string, unknown>, archivo: Buffer): void {
    const publicId = typeof campos.public_id === 'string' ? campos.public_id : '';
    const firma = typeof campos.signature === 'string' ? campos.signature : '';
    const esperada = Buffer.from(this.firmar(publicId));
    const recibida = Buffer.from(firma);
    if (!publicId || esperada.length !== recibida.length || !timingSafeEqual(esperada, recibida)) {
      throw new Error('Firma de subida invalida');
    }
    if (existsSync(this.ruta(publicId, 'json'))) {
      throw new Error('El recurso ya existe');
    }
    if (archivo.length > MAX_BYTES_FOTO) throw new Error('Archivo demasiado grande');
    const info = leerInfoImagen(archivo);
    if (!info || !FORMATOS_PERMITIDOS.includes(info.formato)) {
      throw new Error('Formato no permitido');
    }
    const meta: Metadatos = {
      publicId,
      ...info,
      bytes: archivo.length,
      etiquetas: [ETIQUETA_PENDIENTE],
    };
    writeFileSync(this.ruta(publicId, 'bin'), archivo);
    writeFileSync(this.ruta(publicId, 'json'), JSON.stringify(meta));
  }

  /** Para servir la foto. null si no existe. */
  leer(nombreArchivo: string): { contenido: Buffer; mime: string } | null {
    const publicId = decodeURIComponent(nombreArchivo);
    const meta = this.leerMeta(publicId);
    if (!meta) return null;
    return {
      contenido: readFileSync(this.ruta(publicId, 'bin')),
      mime: MIME_POR_FORMATO[meta.formato],
    };
  }

  private leerMeta(publicId: string): Metadatos | null {
    const ruta = this.ruta(publicId, 'json');
    if (!existsSync(ruta)) return null;
    return JSON.parse(readFileSync(ruta, 'utf8')) as Metadatos;
  }

  async verificarRecurso(publicId: string): Promise<RecursoVerificado | null> {
    const meta = this.leerMeta(publicId);
    if (!meta) return null;
    return {
      publicId,
      url: `${this.opciones.baseUrl}/api/media/fake/${encodeURIComponent(FakeStorageProvider.nombreArchivo(publicId))}`,
      formato: meta.formato,
      ancho: meta.ancho,
      alto: meta.alto,
      bytes: meta.bytes,
      etiquetas: meta.etiquetas,
    };
  }

  async confirmarRecurso(publicId: string): Promise<void> {
    const meta = this.leerMeta(publicId);
    if (!meta) return;
    meta.etiquetas = meta.etiquetas.filter((e) => e !== ETIQUETA_PENDIENTE);
    writeFileSync(this.ruta(publicId, 'json'), JSON.stringify(meta));
  }

  async borrar(publicId: string): Promise<void> {
    rmSync(this.ruta(publicId, 'bin'), { force: true });
    rmSync(this.ruta(publicId, 'json'), { force: true });
  }

  /** Solo para pruebas: indica si el archivo sigue guardado. */
  existe(publicId: string): boolean {
    return existsSync(this.ruta(publicId, 'json'));
  }
}
