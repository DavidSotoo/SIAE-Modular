// Contrato del almacenamiento de fotos de la vitrina. Las fotos no pasan por
// el backend ni por PostgreSQL: el navegador las sube directo al proveedor con
// una firma que emite el backend, y el backend despues verifica con el
// proveedor que el recurso existe antes de registrarlo.

export type FormatoImagen = 'jpg' | 'png' | 'webp';

export const FORMATOS_PERMITIDOS: readonly FormatoImagen[] = ['jpg', 'png', 'webp'];

/** Tope por archivo (10 MB). El navegador ya reduce la foto antes de subirla. */
export const MAX_BYTES_FOTO = 10 * 1024 * 1024;

/** Lado mayor maximo de una foto, en pixeles. */
export const MAX_LADO_FOTO = 2000;

/** Etiqueta que lleva todo archivo recien subido hasta que se registra. */
export const ETIQUETA_PENDIENTE = 'vitrina-pendiente';

/**
 * Lo que el navegador necesita para subir: hace un POST multipart a `url`
 * con todos los `campos` y el archivo en el campo `file`.
 */
export interface FirmaSubida {
  url: string;
  campos: Record<string, string>;
}

/** Datos del recurso tal como los reporta el proveedor (no el cliente). */
export interface RecursoVerificado {
  publicId: string;
  url: string;
  formato: string;
  ancho: number;
  alto: number;
  bytes: number;
  etiquetas: string[];
}

export interface StorageProvider {
  readonly nombre: 'cloudinary' | 'fake';
  /** Firma una subida para un public_id generado por el backend. */
  firmarSubida(publicId: string): FirmaSubida;
  /** Consulta el recurso en el proveedor; null si no existe. */
  verificarRecurso(publicId: string): Promise<RecursoVerificado | null>;
  /** Quita la etiqueta de pendiente una vez registrada la foto. */
  confirmarRecurso(publicId: string): Promise<void>;
  /** Borra el archivo. No falla si ya no existe. */
  borrar(publicId: string): Promise<void>;
}
