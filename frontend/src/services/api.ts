// ─── API Client ──────────────────────────────────────────────────────────────
// Wrapper centralizado de fetch. Inyecta el token JWT del localStorage y
// maneja respuestas de error del backend ({ error, code }).
import { sesionExpirada } from './sesion.js';

const BASE = import.meta.env.VITE_API_URL as string;

export class ApiRequestError extends Error {
  constructor(
    public readonly status: number,
    public readonly message: string,
    public readonly code?: string,
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

// ─── Peticiones de la ruta actual ────────────────────────────────────────
// Las lecturas (GET) se ligan a la ruta en pantalla: al cambiar de ruta, el
// router llama a cancelarPeticionesDeRuta() y las que sigan en vuelo se
// abortan. Las escrituras no: cortar un POST a medias no deshace lo que el
// servidor ya hizo, y el usuario no sabria si se guardo.
let controladorRuta = new AbortController();

export function cancelarPeticionesDeRuta(): void {
  controladorRuta.abort();
  controladorRuta = new AbortController();
}

/**
 * Promesa que nunca se resuelve. Se devuelve cuando la respuesta ya no le
 * importa a nadie (peticion abortada, o 401 que ya mando al login): asi la
 * pagina que la pidio no corre su catch, no pinta un error encima del login
 * ni muestra un toast por cada peticion. Sin referencias, el recolector la
 * libera junto con la pagina.
 */
function sinRespuesta<T>(): Promise<T> {
  return new Promise<T>(() => {});
}

async function fetchDeApi(path: string, options: RequestInit): Promise<Response | null> {
  const metodo = (options.method ?? 'GET').toUpperCase();
  const signal = options.signal ?? (metodo === 'GET' ? controladorRuta.signal : undefined);
  try {
    return await fetch(`${BASE}${path}`, { ...options, signal });
  } catch {
    if (signal?.aborted) return null;
    throw new ApiRequestError(0, 'No se pudo conectar con el servidor', 'NETWORK_ERROR');
  }
}

/** La ruta pudo cambiar mientras llegaba el cuerpo: eso tambien es un aborto. */
async function leerCuerpo<T>(leer: () => Promise<T>): Promise<T> {
  try {
    return await leer();
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return sinRespuesta<T>();
    throw err;
  }
}

async function errorDeRespuesta(res: Response): Promise<ApiRequestError> {
  let errMsg = res.statusText;
  let errCode: string | undefined;
  try {
    const body = await res.json();
    errMsg = body.error ?? errMsg;
    errCode = body.code;
  } catch {
    /* ignore parse errors */
  }
  return new ApiRequestError(res.status, errMsg, errCode);
}

function encabezados(extra?: HeadersInit, json = true): Record<string, string> {
  const headers: Record<string, string> = { ...(extra as Record<string, string>) };
  if (json) headers['Content-Type'] = 'application/json';
  const token = localStorage.getItem('siae_token');
  if (token) headers['Authorization'] = `Bearer ${token}`;
  return headers;
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  skipAuthRedirect: boolean = false,
): Promise<T> {
  const headers = encabezados(options.headers, !(options.body instanceof FormData));
  const res = await fetchDeApi(path, { ...options, headers });
  if (!res) return sinRespuesta<T>();

  if (!res.ok) {
    if (res.status === 401 && !skipAuthRedirect) {
      sesionExpirada();
      return sinRespuesta<T>();
    }
    throw await errorDeRespuesta(res);
  }

  // 204 No Content
  if (res.status === 204) return undefined as T;
  return leerCuerpo(() => res.json() as Promise<T>);
}

async function requestBlob(path: string): Promise<Blob> {
  const res = await fetchDeApi(path, { headers: encabezados(undefined, false) });
  if (!res) return sinRespuesta<Blob>();

  if (!res.ok) {
    if (res.status === 401) {
      sesionExpirada();
      return sinRespuesta<Blob>();
    }
    throw await errorDeRespuesta(res);
  }

  return leerCuerpo(() => res.blob());
}

export const api = {
  get: <T>(path: string, skipAuthRedirect = false) => request<T>(path, undefined, skipAuthRedirect),
  /**
   * GET que no depende de la vista en pantalla (p. ej. la campana de la barra
   * lateral): no se cancela al cambiar de ruta, solo por su propio tiempo límite.
   */
  getGlobal: <T>(path: string, skipAuthRedirect = false) =>
    request<T>(path, { signal: AbortSignal.timeout(15_000) }, skipAuthRedirect),
  post: <T>(path: string, body: unknown, skipAuthRedirect = false) =>
    request<T>(path, { method: 'POST', body: JSON.stringify(body) }, skipAuthRedirect),
  put: <T>(path: string, body: unknown, skipAuthRedirect = false) =>
    request<T>(path, { method: 'PUT', body: JSON.stringify(body) }, skipAuthRedirect),
  delete: <T>(path: string, skipAuthRedirect = false) =>
    request<T>(path, { method: 'DELETE' }, skipAuthRedirect),
  patch: <T>(path: string, body: unknown, skipAuthRedirect = false) =>
    request<T>(path, { method: 'PATCH', body: JSON.stringify(body) }, skipAuthRedirect),
  upload: <T>(path: string, formData: FormData, skipAuthRedirect = false) =>
    request<T>(path, { method: 'POST', body: formData, headers: {} }, skipAuthRedirect),
  getBlob: (path: string) => requestBlob(path),
};
