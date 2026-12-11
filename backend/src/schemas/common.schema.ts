import { z } from 'zod';

// Los mensajes de validacion que genera zod (tipo equivocado, opcion
// invalida...) salen en español en toda la API. Este modulo lo importan
// todos los schemas, asi que se configura una sola vez al arrancar.
z.config(z.locales.es());

/** Id de base de datos: entero positivo, recibido como texto en la URL. */
export const idEntero = z
  .string()
  .regex(/^\d+$/, 'debe ser un entero positivo')
  .transform(Number)
  .refine((n) => n > 0 && Number.isSafeInteger(n), 'debe ser un entero positivo');

export const paramsIdProyecto = z.object({ id_proyecto: idEntero });
export const paramsIdSolicitud = z.object({ id_solicitud: idEntero });
export const paramsIdMentor = z.object({ id_mentor: idEntero });

/** Codigo CUCEI: exactamente 9 digitos (solo lo tienen los alumnos). */
export const codigoCucei = z.string().regex(/^\d{9}$/, 'debe tener 9 digitos');
