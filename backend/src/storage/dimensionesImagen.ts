// Lee formato y dimensiones de una imagen desde sus bytes (cabeceras PNG,
// JPEG y WebP). Lo usa el FakeStorageProvider para reportar lo mismo que
// reportaria Cloudinary, sin depender del dato que manda el cliente.
import type { FormatoImagen } from './storageProvider.js';

export interface InfoImagen {
  formato: FormatoImagen;
  ancho: number;
  alto: number;
}

function leerPng(b: Buffer): InfoImagen | null {
  const firma = '89504e470d0a1a0a';
  if (b.length < 24 || b.subarray(0, 8).toString('hex') !== firma) return null;
  return { formato: 'png', ancho: b.readUInt32BE(16), alto: b.readUInt32BE(20) };
}

function leerJpeg(b: Buffer): InfoImagen | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const marcador = b[i + 1];
    // SOF0..SOF15 traen las dimensiones; C4 (DHT), C8 y CC no son SOF.
    const esSof = marcador >= 0xc0 && marcador <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marcador);
    if (esSof) {
      return { formato: 'jpg', alto: b.readUInt16BE(i + 5), ancho: b.readUInt16BE(i + 7) };
    }
    i += 2 + b.readUInt16BE(i + 2);
  }
  return null;
}

function leerWebp(b: Buffer): InfoImagen | null {
  if (b.length < 30) return null;
  if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WEBP') return null;
  const trozo = b.toString('ascii', 12, 16);
  if (trozo === 'VP8 ') {
    return {
      formato: 'webp',
      ancho: b.readUInt16LE(26) & 0x3fff,
      alto: b.readUInt16LE(28) & 0x3fff,
    };
  }
  if (trozo === 'VP8L') {
    const bits = b.readUInt32LE(21);
    return { formato: 'webp', ancho: (bits & 0x3fff) + 1, alto: ((bits >> 14) & 0x3fff) + 1 };
  }
  if (trozo === 'VP8X') {
    return { formato: 'webp', ancho: 1 + b.readUIntLE(24, 3), alto: 1 + b.readUIntLE(27, 3) };
  }
  return null;
}

export function leerInfoImagen(b: Buffer): InfoImagen | null {
  return leerPng(b) ?? leerJpeg(b) ?? leerWebp(b);
}
