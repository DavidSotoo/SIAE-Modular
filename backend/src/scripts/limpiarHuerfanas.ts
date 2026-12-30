// Limpieza manual de subidas huerfanas de la vitrina: firmas vencidas sin
// usar (alguien subio a Cloudinary y nunca registro la foto) y registros que
// fallaron a medias. Borra el archivo en el proveedor y la firma. De paso
// borra lo que quede de las antiguas solicitudes publicas de retiro (hash de
// IP incluido): esa opcion ya no existe, asi que la tabla termina vacia.
//
// Uso (ver docs/despliegue.md):
//   cd backend
//   DATABASE_URL=... STORAGE_PROVIDER=cloudinary CLOUDINARY_CLOUD_NAME=... \
//   CLOUDINARY_API_KEY=... CLOUDINARY_API_SECRET=... npm run limpiar:huerfanas
import pool from '../config/db.js';
import { limpiarSolicitudesDeRetiro, limpiarSubidasHuerfanas } from '../services/media.service.js';

async function main(): Promise<void> {
  let total = { revisadas: 0, borradas: 0, errores: 0 };
  // Por tandas de 200 hasta que no quede nada (o solo queden errores).
  for (;;) {
    const r = await limpiarSubidasHuerfanas(200);
    total = {
      revisadas: total.revisadas + r.revisadas,
      borradas: total.borradas + r.borradas,
      errores: total.errores + r.errores,
    };
    if (r.revisadas === 0 || r.borradas === 0) break;
  }
  const solicitudes = await limpiarSolicitudesDeRetiro();
  // eslint-disable-next-line no-console
  console.log(
    `Limpieza terminada: ${total.revisadas} revisadas, ${total.borradas} borradas, ${total.errores} con error. ` +
      `Solicitudes de retiro de más de 24 h borradas: ${solicitudes}.`,
  );
  if (total.errores > 0) process.exitCode = 1;
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
