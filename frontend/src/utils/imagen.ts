// Prepara una foto antes de subirla:
// 1. La decodifica respetando la orientacion EXIF (imageOrientation:
//    'from-image'); si no, las fotos de celular quedan giradas al perder el
//    EXIF en el paso 3.
// 2. La reduce a 2000 px en su lado mayor.
// 3. La vuelve a codificar desde un canvas: el archivo nuevo no lleva ningun
//    metadato (EXIF, GPS, modelo de la camara...).
// Exporta a WebP con calidad 0.85 (JPEG si el navegador no sabe codificar
// WebP), salvo los PNG con transparencia, que siguen siendo PNG.

export const MAX_LADO = 2000;
export const MAX_BYTES = 10 * 1024 * 1024;
export const CALIDAD = 0.85;
export const TIPOS_ACEPTADOS = ['image/jpeg', 'image/png', 'image/webp'] as const;

export interface ImagenProcesada {
  blob: Blob;
  ancho: number;
  alto: number;
}

export class ErrorImagen extends Error {}

/** Dimensiones finales: el lado mayor queda en `max` como mucho. */
export function escalar(ancho: number, alto: number, max = MAX_LADO): [number, number] {
  const factor = Math.min(1, max / Math.max(ancho, alto));
  return [Math.max(1, Math.round(ancho * factor)), Math.max(1, Math.round(alto * factor))];
}

function tieneTransparencia(ctx: CanvasRenderingContext2D, ancho: number, alto: number): boolean {
  const { data } = ctx.getImageData(0, 0, ancho, alto);
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] < 255) return true;
  }
  return false;
}

function aBlob(canvas: HTMLCanvasElement, tipo: string, calidad?: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, tipo, calidad));
}

export async function procesarImagen(archivo: File | Blob): Promise<ImagenProcesada> {
  if (!(TIPOS_ACEPTADOS as readonly string[]).includes(archivo.type)) {
    throw new ErrorImagen('Solo se permiten fotos JPG, PNG o WebP.');
  }

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(archivo, { imageOrientation: 'from-image' });
  } catch {
    throw new ErrorImagen('No se pudo leer la imagen. ¿Está dañada?');
  }

  const [ancho, alto] = escalar(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = ancho;
  canvas.height = alto;
  const ctx = canvas.getContext('2d', { willReadFrequently: archivo.type === 'image/png' });
  if (!ctx) throw new ErrorImagen('Tu navegador no puede procesar imágenes.');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, ancho, alto);
  bitmap.close();

  let blob: Blob | null = null;
  if (archivo.type === 'image/png' && tieneTransparencia(ctx, ancho, alto)) {
    blob = await aBlob(canvas, 'image/png');
  } else {
    blob = await aBlob(canvas, 'image/webp', CALIDAD);
    // Un navegador que no codifica WebP devuelve PNG en silencio.
    if (!blob || blob.type !== 'image/webp') blob = await aBlob(canvas, 'image/jpeg', CALIDAD);
  }
  if (!blob) throw new ErrorImagen('No se pudo procesar la imagen.');
  if (blob.size > MAX_BYTES) throw new ErrorImagen('La foto no puede pesar más de 10 MB.');
  return { blob, ancho, alto };
}
