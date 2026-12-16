import { z } from 'zod';

/**
 * Mensajes de zod en español para toda la API. Sin esto, cualquier regla sin
 * mensaje propio (tipo equivocado, campo faltante, enum, tope de largo...)
 * sale en inglés en el 400 ("Invalid input: expected string..."). Se importa
 * una sola vez, al principio de app.ts, antes de evaluar cualquier esquema.
 *
 * El locale de zod deja pasar "int" sin traducir ("se esperaba int, recibido
 * número"); ese caso se reescribe aquí. Los mensajes propios de cada esquema
 * siguen ganando sobre ambos.
 */
z.config(z.locales.es());
z.config({
  customError: (issue) =>
    issue.code === 'invalid_type' && issue.expected === 'int'
      ? 'Entrada inválida: se esperaba un número entero'
      : undefined,
});
