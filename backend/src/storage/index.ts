// Elige el proveedor de almacenamiento de fotos segun las variables de
// entorno. En produccion solo se acepta Cloudinary con sus tres credenciales:
// si falta algo, el backend no arranca y el error dice exactamente que falta.
import { CloudinaryStorageProvider } from './cloudinary.provider.js';
import { FakeStorageProvider } from './fake.provider.js';
import type { StorageProvider } from './storageProvider.js';

type Entorno = Record<string, string | undefined>;

const VARIABLES_CLOUDINARY = [
  'CLOUDINARY_CLOUD_NAME',
  'CLOUDINARY_API_KEY',
  'CLOUDINARY_API_SECRET',
] as const;

export function crearStorageProvider(env: Entorno): StorageProvider {
  const produccion = env.NODE_ENV === 'production';
  const nombre = env.STORAGE_PROVIDER?.trim() || (produccion ? 'cloudinary' : 'fake');

  if (nombre !== 'cloudinary' && nombre !== 'fake') {
    throw new Error(`STORAGE_PROVIDER="${nombre}" no es valido. Usa "cloudinary" o "fake".`);
  }

  if (produccion && nombre !== 'cloudinary') {
    throw new Error(
      'En produccion STORAGE_PROVIDER debe ser "cloudinary" (el proveedor "fake" es solo para pruebas y desarrollo).',
    );
  }

  if (nombre === 'cloudinary') {
    const faltan = VARIABLES_CLOUDINARY.filter((v) => !env[v]?.trim());
    if (faltan.length > 0) {
      throw new Error(
        `Faltan variables de entorno de Cloudinary: ${faltan.join(', ')}. ` +
          'Configuralas (ver docs/despliegue.md) o usa STORAGE_PROVIDER=fake en desarrollo.',
      );
    }
    return new CloudinaryStorageProvider({
      cloudName: env.CLOUDINARY_CLOUD_NAME!.trim(),
      apiKey: env.CLOUDINARY_API_KEY!.trim(),
      apiSecret: env.CLOUDINARY_API_SECRET!.trim(),
    });
  }

  return new FakeStorageProvider({
    baseUrl: env.FAKE_STORAGE_BASE_URL?.trim() || `http://localhost:${env.PORT ?? '4000'}`,
    secreto: env.JWT_SECRET ?? 'fake-storage-solo-desarrollo',
    carpeta: env.FAKE_STORAGE_DIR?.trim() || undefined,
  });
}

let instancia: StorageProvider | null = null;

/** Proveedor de la app (uno por proceso). */
export function obtenerStorage(): StorageProvider {
  instancia ??= crearStorageProvider(process.env);
  return instancia;
}
