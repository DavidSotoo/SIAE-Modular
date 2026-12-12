// Validacion de JWT_SECRET al arrancar (issue #29).
//
// Con NODE_ENV=production el backend no arranca si el secreto falta, es un
// valor de ejemplo conocido o mide menos de 32 caracteres: con cualquiera de
// esos, alguien podria firmar sesiones validas. Fuera de produccion solo se
// avisa en el log. Ni el error ni el aviso incluyen el valor.

export const JWT_SECRET_LONGITUD_MINIMA = 32;

/**
 * Valores que aparecen en el repositorio (o en su historia) como ejemplo o
 * para pruebas. Son publicos, asi que nunca sirven como secreto real.
 */
export const JWT_SECRETS_DE_EJEMPLO: readonly string[] = [
  'change_this_in_production', // backend/.env.example
  'secret', // el fallback que tuvo googleAuth.service.ts (BITACORA, C2)
  'secreto_solo_para_e2e', // e2e/entorno.ts
  'secreto_solo_para_ci', // .github/workflows/ci.yml
  'fake-storage-solo-desarrollo', // respaldo del almacenamiento falso
];

type Entorno = Record<string, string | undefined>;

/** Que falla del secreto, o null si es aceptable. Nunca incluye el valor. */
export function problemaDeJwtSecret(valor: string | undefined): string | null {
  const secreto = valor?.trim() ?? '';
  if (!secreto) return 'falta';
  if (JWT_SECRETS_DE_EJEMPLO.includes(secreto.toLowerCase())) {
    return 'es un valor de ejemplo conocido del repositorio';
  }
  if (secreto.length < JWT_SECRET_LONGITUD_MINIMA) {
    return `mide ${secreto.length} caracteres; el minimo es ${JWT_SECRET_LONGITUD_MINIMA}`;
  }
  return null;
}

/**
 * En produccion lanza un error si JWT_SECRET no sirve; fuera de produccion
 * solo avisa con `avisar`.
 */
export function validarJwtSecret(
  env: Entorno = process.env,
  avisar: (mensaje: string) => void = console.warn,
): void {
  const problema = problemaDeJwtSecret(env.JWT_SECRET);
  if (!problema) return;

  if (env.NODE_ENV === 'production') {
    throw new Error(
      `JWT_SECRET ${problema}. En produccion debe ser un valor aleatorio propio de ` +
        `${JWT_SECRET_LONGITUD_MINIMA}+ caracteres (openssl rand -base64 32). Ver docs/despliegue.md.`,
    );
  }
  avisar(
    `Aviso: JWT_SECRET ${problema}. Sirve para desarrollo y pruebas, pero en produccion el backend no arrancaria.`,
  );
}
