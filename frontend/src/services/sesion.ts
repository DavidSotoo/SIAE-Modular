// Sesion del usuario: guardarla, cerrarla y mandar al login recordando por que
// (nunca inicio sesion o su sesion vencio) y a que ruta queria ir.
//
// El motivo y la ruta pedida viven en sessionStorage: sobreviven a una recarga
// del login pero no a cerrar la pestana. La ruta pedida se valida al leerla
// (rutaPermitida): sessionStorage lo puede editar cualquiera.
import type { Rol } from '../components/Sidebar.js';
import { inicioDeRol, rutaPermitida } from '../rutas.js';

const CLAVE_TOKEN = 'siae_token';
const CLAVE_USUARIO = 'siae_user';
const CLAVE_MOTIVO = 'siae_login_motivo';
const CLAVE_VOLVER_A = 'siae_login_volver_a';

/** requerida: entro sin sesion. expirada: tenia sesion y el token ya no sirve. */
export type MotivoLogin = 'requerida' | 'expirada';

// Varias peticiones de la pagina anterior pueden responder 401 a la vez: solo
// la primera manda al login. Se rearma al guardar una sesion nueva.
let redirigiendoPorExpiracion = false;

function leer(almacen: Storage, clave: string): string | null {
  try {
    return almacen.getItem(clave);
  } catch {
    return null;
  }
}

function escribir(almacen: Storage, clave: string, valor: string | null): void {
  try {
    if (valor === null) almacen.removeItem(clave);
    else almacen.setItem(clave, valor);
  } catch {
    /* almacenamiento bloqueado: el login funciona igual, sin aviso ni regreso */
  }
}

function borrarCredenciales(): void {
  escribir(localStorage, CLAVE_TOKEN, null);
  escribir(localStorage, CLAVE_USUARIO, null);
}

/**
 * true si el JWT ya vencio o no se puede leer. Solo mira `exp` para no pintar
 * una pagina que de todos modos va a recibir 401; quien valida es el backend.
 */
export function tokenVencido(token: string, ahora = Date.now()): boolean {
  try {
    const base64 = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const { exp } = JSON.parse(atob(base64)) as { exp?: unknown };
    return typeof exp === 'number' && exp * 1000 <= ahora;
  } catch {
    return true;
  }
}

/**
 * Manda al login. `hashPedido` es la ruta a la que se queria entrar; se guarda
 * para regresar ahi despues (si el rol tiene permiso).
 */
export function pedirInicioDeSesion(motivo: MotivoLogin, hashPedido: string | null): void {
  borrarCredenciales();
  escribir(sessionStorage, CLAVE_MOTIVO, motivo);
  escribir(sessionStorage, CLAVE_VOLVER_A, hashPedido?.startsWith('#/') ? hashPedido : null);
  window.location.hash = '#/login';
}

/** El backend respondio 401: la sesion vencio. Idempotente. */
export function sesionExpirada(): void {
  if (redirigiendoPorExpiracion) return;
  redirigiendoPorExpiracion = true;
  const actual = window.location.hash;
  pedirInicioDeSesion('expirada', actual === '#/login' ? null : actual);
}

/** Por que se muestra el login (para el aviso), o null si se entro directo. */
export function motivoDeLogin(): MotivoLogin | null {
  const motivo = leer(sessionStorage, CLAVE_MOTIVO);
  return motivo === 'requerida' || motivo === 'expirada' ? motivo : null;
}

export function guardarSesion(token: string, usuario: unknown): void {
  escribir(localStorage, CLAVE_TOKEN, token);
  escribir(localStorage, CLAVE_USUARIO, JSON.stringify(usuario));
  escribir(sessionStorage, CLAVE_MOTIVO, null);
  redirigiendoPorExpiracion = false;
}

/**
 * A donde ir tras iniciar sesion (o completar el perfil): la ruta pedida si es
 * interna, conocida y el rol puede verla; si no, el inicio del rol. Consume el
 * valor guardado.
 */
export function destinoTrasLogin(rol: Rol | undefined): string {
  const pedido = leer(sessionStorage, CLAVE_VOLVER_A);
  escribir(sessionStorage, CLAVE_VOLVER_A, null);
  return rutaPermitida(pedido, rol) ?? inicioDeRol(rol);
}

/** Cierre de sesion voluntario: login sin aviso ni ruta de regreso. */
export function cerrarSesion(): void {
  borrarCredenciales();
  escribir(sessionStorage, CLAVE_MOTIVO, null);
  escribir(sessionStorage, CLAVE_VOLVER_A, null);
  window.location.hash = '#/login';
}
