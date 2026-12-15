// Tabla de rutas internas (con hash) y permisos por rol. La usan el router
// (main.ts) y el regreso tras iniciar sesion (services/sesion.ts), asi que la
// regla de quien entra a donde vive en un solo lugar.
import type { Rol } from './components/Sidebar.js';

/**
 * Rutas internas conocidas. `null`: cualquier rol con sesion. /perfil es comun
 * a todos (vista basica para mentor y admin).
 */
const RUTAS: Record<string, Rol | null> = {
  '/perfil': null,
  '/equipo': 'alumno',
  '/asesores': 'alumno',
  '/proyecto': 'alumno',
  '/mi-vitrina': 'alumno',
  '/mentor': 'mentor',
  '/revisiones-vitrina': 'mentor',
  '/admin': 'admin',
  '/admin/eventos': 'admin',
  '/admin/moderacion': 'admin',
  '/admin/fichas': 'admin',
};

/** Pagina de inicio de cada rol (tras iniciar sesion o al pedir una ruta prohibida). */
export function inicioDeRol(rol?: Rol): string {
  if (rol === 'admin') return '#/admin';
  if (rol === 'mentor') return '#/mentor';
  return '#/perfil';
}

/** Rol exclusivo de la ruta, o null si es comun o desconocida. */
export function rolRequerido(path: string): Rol | null {
  return RUTAS[path] ?? null;
}

/**
 * Valida un hash guardado (p. ej. en sessionStorage, que cualquiera puede
 * editar): devuelve la ruta solo si empieza con "#/", esta en la tabla y el rol
 * tiene permiso. Cualquier otro valor se descarta (sin redirecciones abiertas).
 */
export function rutaPermitida(hash: unknown, rol: Rol | undefined): string | null {
  if (typeof hash !== 'string' || !hash.startsWith('#/')) return null;
  const path = hash.slice(1);
  if (!Object.hasOwn(RUTAS, path)) return null;
  const requerido = RUTAS[path];
  if (requerido && requerido !== rol) return null;
  return hash;
}
