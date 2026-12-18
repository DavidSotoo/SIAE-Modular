import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // Las suites comparten la base de datos y encadenan estados del motor
    // (borrador -> pendiente -> validado -> registrado), asi que no pueden
    // correr en paralelo entre archivos ni dentro de un archivo.
    fileParallelism: false,
    sequence: { concurrent: false },
    hookTimeout: 30000,
    testTimeout: 30000,
    // Las pruebas usan siempre el almacenamiento falso, aunque backend/.env
    // tenga STORAGE_PROVIDER=cloudinary: dotenv no pisa variables ya definidas,
    // asi que este valor gana sobre el .env.
    // Igual con el correo: nunca sale uno real desde las pruebas.
    env: { STORAGE_PROVIDER: 'fake', EMAIL_PROVIDER: 'fake', VERCEL_ENV: '' },
  },
});
