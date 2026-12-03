// Punto de arranque. La app vive en app.ts para que las pruebas puedan
// montarla con supertest sin abrir un puerto.
import app from './app.js';
import { obtenerStorage } from './storage/index.js';

const PORT = parseInt(process.env.PORT ?? '4000', 10);
app.listen(PORT, () => {
  // Logs informativos de arranque: puerto y proveedor de fotos activo (solo
  // el nombre, nunca credenciales).
  // eslint-disable-next-line no-console
  console.log(`SIAE-Modular backend corriendo en http://localhost:${PORT}`);
  // eslint-disable-next-line no-console
  console.log(`Almacenamiento de fotos: ${obtenerStorage().nombre}`);
});

export default app;
