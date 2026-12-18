// Trabajo que sigue después de responder (envío inmediato de correos).
//
// En Vercel, waitUntil() de @vercel/functions extiende la vida de la
// invocación hasta que la promesa termine (con el mismo límite de tiempo que
// la función). Funciona con este backend de Express porque el runtime de Node
// de Vercel publica el contexto de cada petición en un símbolo global
// (AsyncLocalStorage) y waitUntil lo lee. Fuera de Vercel no hace nada: en un
// servidor local el proceso sigue vivo y la promesa termina sola.
//
// Las promesas se guardan mientras corren para que las pruebas puedan
// esperarlas (esperarSegundoPlano) sin dormir.
import { waitUntil } from '@vercel/functions';

const enCurso = new Set<Promise<unknown>>();

export function enSegundoPlano(promesa: Promise<unknown>): void {
  const segura = promesa.catch((err: unknown) => {
    console.error('[segundo-plano] Falló una tarea:', err instanceof Error ? err.message : 'error');
  });
  enCurso.add(segura);
  void segura.finally(() => enCurso.delete(segura));
  waitUntil(segura);
}

/** Solo para pruebas: espera a que terminen las tareas en curso. */
export async function esperarSegundoPlano(): Promise<void> {
  while (enCurso.size > 0) await Promise.all([...enCurso]);
}
