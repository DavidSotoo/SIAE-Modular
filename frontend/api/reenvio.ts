// ─── Reenvío de /api en las vistas previas (Vercel Preview) ─────────────────
//
// En Preview el frontend llama a /api en su propio origen y esta función lo
// reenvía al backend del Preview de la MISMA rama. Los dos proyectos siguen
// con Vercel Authentication: el navegador entra al frontend con su sesión de
// Vercel, y esta función entra al backend con un token OIDC de corta vida
// (Trusted Sources del backend: frontend, Preview → Preview). Ningún secreto
// llega al bundle del navegador.
//
// En producción (o cualquier entorno que no sea preview) responde 404 sin
// tocar el backend: ahí el frontend llama directo a VITE_API_URL.
//
// Todo vive en este archivo a propósito: Vercel compila cada archivo de api/
// como función y así no depende de cómo resuelva importaciones entre .ts.
// Está separado en capas: configuración (destino), validación (ruta y
// cuerpo), traducción de cabeceras y el manejador que las une.

type Entorno = Record<string, string | undefined>;

// ─── Configuración: destino del reenvío ──────────────────────────────────

/** Proyecto backend en Vercel (siae-modular). Va también en vercel.json. */
export const ID_PROYECTO_BACKEND = 'prj_FHrNdJNxYFMlrBnCtxv1pXqodEJM';

/**
 * Alias de rama del backend: `siae-modular-git-<rama>-<equipo>.vercel.app`.
 * Vercel recorta la rama y agrega un hash cuando el subdominio pasa de 63
 * caracteres, pero conserva el prefijo del proyecto y el sufijo del equipo.
 */
const ALIAS_BACKEND =
  /^siae-modular-git-[a-z0-9](?:[a-z0-9-]*[a-z0-9])?-angelstoodelgado-8481s-projects\.vercel\.app$/;
const LONGITUD_MAXIMA_ETIQUETA_DNS = 63;

export type Destino = { ok: true; host: string } | { ok: false; motivo: string };

/**
 * Host del backend al que se reenvía, leído SOLO de VERCEL_RELATED_PROJECTS
 * (lo escribe Vercel a partir de relatedProjects en vercel.json). Nunca sale
 * de la petición: ni Host, ni query, ni cabeceras.
 */
export function destinoDelBackend(env: Entorno): Destino {
  const crudo = env.VERCEL_RELATED_PROJECTS;
  if (!crudo) return { ok: false, motivo: 'falta VERCEL_RELATED_PROJECTS' };

  let proyectos: unknown;
  try {
    proyectos = JSON.parse(crudo);
  } catch {
    return { ok: false, motivo: 'VERCEL_RELATED_PROJECTS no es JSON válido' };
  }
  if (!Array.isArray(proyectos)) {
    return { ok: false, motivo: 'VERCEL_RELATED_PROJECTS no es una lista' };
  }

  const backend = proyectos.find(
    (p: unknown): p is { project: { id: string }; preview?: { branch?: unknown } } =>
      typeof p === 'object' &&
      p !== null &&
      typeof (p as { project?: { id?: unknown } }).project?.id === 'string' &&
      (p as { project: { id: string } }).project.id === ID_PROYECTO_BACKEND,
  );
  if (!backend) return { ok: false, motivo: 'el backend no está en relatedProjects' };

  const host = backend.preview?.branch;
  if (typeof host !== 'string' || !host) {
    return { ok: false, motivo: 'el backend no tiene alias de rama en Preview' };
  }
  const etiqueta = host.split('.')[0] ?? '';
  if (!ALIAS_BACKEND.test(host) || etiqueta.length > LONGITUD_MAXIMA_ETIQUETA_DNS) {
    return { ok: false, motivo: 'el alias de rama del backend no es del equipo' };
  }
  return { ok: true, host };
}

// ─── Validación de la ruta ────────────────────────────────────────────────

export type RutaValidada =
  { ok: true; rutaYQuery: string } | { ok: false; status: 400 | 404; motivo: string };

/**
 * Valida la ruta tal como llegó (sin normalizar: `new URL` resolvería `..`
 * antes de poder verlo). Solo pasa lo que empiece con /api/ y no tenga
 * secuencias que permitan salir de /api/ o cambiar de host.
 */
export function validarRuta(urlCruda: string): RutaValidada {
  // Quita esquema y host si la URL viene absoluta; el host de la petición
  // nunca se usa para nada.
  const sinOrigen = urlCruda.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i, '');
  const finRuta = sinOrigen.search(/[?#]/);
  const ruta = finRuta === -1 ? sinOrigen : sinOrigen.slice(0, finRuta);
  const query = finRuta === -1 || sinOrigen[finRuta] === '#' ? '' : sinOrigen.slice(finRuta);
  const queryLimpia = query.split('#')[0] ?? '';

  // Vercel colapsa "//" antes de invocar la función (visto en Request Logs),
  // así que ese filtro es defensa en profundidad para rutas que lleguen sin
  // normalizar.
  if (ruta.includes('..') || ruta.includes('//') || ruta.includes('\\')) {
    return { ok: false, status: 400, motivo: 'ruta con .., // o \\' };
  }
  // Codificados: punto, barra, barra invertida, % (doble codificación),
  // nulo y dos puntos (esquema de una URL absoluta).
  if (/%(2e|2f|5c|25|00|3a)/i.test(ruta)) {
    return { ok: false, status: 400, motivo: 'ruta con caracteres codificados no permitidos' };
  }
  if (ruta.includes(':') || ruta.includes('@')) {
    return { ok: false, status: 400, motivo: 'ruta con forma de URL absoluta' };
  }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\s]/.test(ruta + queryLimpia)) {
    return { ok: false, status: 400, motivo: 'ruta con caracteres de control o espacios' };
  }
  if (!ruta.startsWith('/api/')) {
    return { ok: false, status: 404, motivo: 'solo se reenvían rutas de /api/' };
  }
  return { ok: true, rutaYQuery: ruta + queryLimpia };
}

/**
 * Arma la URL final y comprueba que el host y la ruta son exactamente los
 * esperados (defensa en profundidad sobre validarRuta).
 */
export function urlDeDestino(host: string, rutaYQuery: string): URL | null {
  let url: URL;
  try {
    url = new URL(`https://${host}${rutaYQuery}`);
  } catch {
    return null;
  }
  const ruta = rutaYQuery.split('?')[0] ?? '';
  if (url.protocol !== 'https:' || url.host !== host || url.username || url.password) return null;
  if (url.pathname !== ruta || !url.pathname.startsWith('/api/')) return null;
  return url;
}

// ─── Validación del cuerpo ────────────────────────────────────────────────

/** El mismo tope que express.json({ limit: '100kb' }) del backend. */
export const LIMITE_JSON = 100 * 1024;
/**
 * Resto de cuerpos (PDF de protocolo vía multer, 4 MB): el tope que Vercel
 * impone a cualquier petición a una función, incluido el backend.
 */
export const LIMITE_OTROS = 4.5 * 1024 * 1024;

export function limiteDeCuerpo(contentType: string | null): number {
  return contentType?.toLowerCase().includes('application/json') ? LIMITE_JSON : LIMITE_OTROS;
}

export class CuerpoDemasiadoGrande extends Error {}

/** Lee el cuerpo cortando en cuanto pasa del límite (aunque no traiga Content-Length). */
export async function leerCuerpo(
  cuerpo: ReadableStream<Uint8Array> | null,
  limite: number,
): Promise<ArrayBuffer | undefined> {
  if (!cuerpo) return undefined;
  const lector = cuerpo.getReader();
  const partes: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await lector.read();
    if (done) break;
    total += value.byteLength;
    if (total > limite) {
      await lector.cancel();
      throw new CuerpoDemasiadoGrande();
    }
    partes.push(value);
  }
  const unido = new Uint8Array(total);
  let desplazamiento = 0;
  for (const parte of partes) {
    unido.set(parte, desplazamiento);
    desplazamiento += parte.byteLength;
  }
  return unido.buffer;
}

// ─── Traducción de cabeceras ──────────────────────────────────────────────

/** Únicas cabeceras del navegador que pasan al backend (lista blanca). */
export const CABECERAS_REENVIADAS = ['content-type', 'authorization'] as const;

/** Cabecera con la que Trusted Sources reconoce al frontend. */
export const CABECERA_OIDC_DESTINO = 'x-vercel-trusted-oidc-idp-token';
/** Cabecera en la que Vercel entrega a la función su token OIDC. */
export const CABECERA_OIDC_ORIGEN = 'x-vercel-oidc-token';

/**
 * Cabeceras para el backend. Al ser lista blanca, nunca pasan Cookie, Host,
 * X-Forwarded-*, las hop-by-hop ni el propio token OIDC de la petición.
 */
export function cabecerasHaciaBackend(entrantes: Headers, tokenOidc: string): Headers {
  const salida = new Headers();
  for (const nombre of CABECERAS_REENVIADAS) {
    const valor = entrantes.get(nombre);
    if (valor !== null) salida.set(nombre, valor);
  }
  salida.set(CABECERA_OIDC_DESTINO, tokenOidc);
  return salida;
}

const CABECERAS_DE_RESPUESTA_QUITADAS = new Set([
  'set-cookie',
  // hop-by-hop (RFC 9110 §7.6.1)
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  // fetch ya descomprimió el cuerpo y aquí se vuelve a armar: estas dos
  // describirían un cuerpo que ya no es el que se manda.
  'content-encoding',
  'content-length',
]);

export function cabecerasHaciaCliente(delBackend: Headers): Headers {
  const salida = new Headers();
  // Las que Connection declare como hop-by-hop también se quitan.
  const declaradas = (delBackend.get('connection') ?? '')
    .split(',')
    .map((n) => n.trim().toLowerCase())
    .filter(Boolean);
  delBackend.forEach((valor, nombre) => {
    const n = nombre.toLowerCase();
    if (CABECERAS_DE_RESPUESTA_QUITADAS.has(n) || declaradas.includes(n)) return;
    if (n === CABECERA_OIDC_DESTINO || n === CABECERA_OIDC_ORIGEN) return;
    salida.set(nombre, valor);
  });
  return salida;
}

// ─── Manejador ────────────────────────────────────────────────────────────

export const TIEMPO_LIMITE_MS = 10_000;

const METODOS_PERMITIDOS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);

function error(status: number, mensaje: string, code: string): Response {
  return Response.json({ error: mensaje, code }, { status });
}

export interface Dependencias {
  env: Entorno;
  fetch: typeof fetch;
  /** Para errores de configuración. Nunca recibe el token ni cabeceras. */
  avisar: (mensaje: string) => void;
  tiempoLimiteMs?: number;
}

export function crearReenvio(deps: Dependencias): (peticion: Request) => Promise<Response> {
  return async (peticion) => {
    // Fuera de Preview no existe: 404 sin tocar el backend.
    if (deps.env.VERCEL_ENV !== 'preview') {
      return error(404, 'Recurso no encontrado', 'NO_ENCONTRADO');
    }

    const ruta = validarRuta(peticion.url);
    if (!ruta.ok) {
      return ruta.status === 404
        ? error(404, 'Recurso no encontrado', 'NO_ENCONTRADO')
        : error(400, 'Ruta no válida', 'RUTA_INVALIDA');
    }

    const metodo = peticion.method.toUpperCase();
    if (!METODOS_PERMITIDOS.has(metodo)) {
      return error(405, 'Método no permitido', 'METODO_NO_PERMITIDO');
    }

    const destino = destinoDelBackend(deps.env);
    if (!destino.ok) {
      deps.avisar(`[reenvio] Preview mal configurado: ${destino.motivo}`);
      return error(
        503,
        'La vista previa no está configurada para llegar a la API',
        'PREVIEW_SIN_API',
      );
    }

    const url = urlDeDestino(destino.host, ruta.rutaYQuery);
    if (!url) return error(400, 'Ruta no válida', 'RUTA_INVALIDA');

    const tokenOidc = peticion.headers.get(CABECERA_OIDC_ORIGEN);
    if (!tokenOidc) {
      deps.avisar('[reenvio] Preview mal configurado: Vercel no entregó el token OIDC');
      return error(
        503,
        'La vista previa no está configurada para llegar a la API',
        'PREVIEW_SIN_API',
      );
    }

    const contentType = peticion.headers.get('content-type');
    const limite = limiteDeCuerpo(contentType);
    const declarado = Number(peticion.headers.get('content-length') ?? '0');
    if (Number.isFinite(declarado) && declarado > limite) {
      return error(413, 'La petición es demasiado grande', 'CUERPO_DEMASIADO_GRANDE');
    }

    let cuerpo: ArrayBuffer | undefined;
    if (metodo !== 'GET' && metodo !== 'HEAD') {
      try {
        cuerpo = await leerCuerpo(peticion.body, limite);
      } catch (e) {
        if (e instanceof CuerpoDemasiadoGrande) {
          return error(413, 'La petición es demasiado grande', 'CUERPO_DEMASIADO_GRANDE');
        }
        return error(400, 'No se pudo leer la petición', 'CUERPO_INVALIDO');
      }
    }

    // setTimeout propio (no AbortSignal.timeout, cuyo temporizador no
    // mantiene vivo el proceso) y se limpia al terminar.
    const controlador = new AbortController();
    const senal = controlador.signal;
    const temporizador = setTimeout(
      () => controlador.abort(),
      deps.tiempoLimiteMs ?? TIEMPO_LIMITE_MS,
    );
    try {
      const respuesta = await deps.fetch(url, {
        method: metodo,
        headers: cabecerasHaciaBackend(peticion.headers, tokenOidc),
        body: cuerpo,
        // Una redirección del backend (p. ej. al login de Vercel) no se sigue
        // ni se pasa al navegador.
        redirect: 'manual',
        signal: senal,
      });
      if (respuesta.status >= 300 && respuesta.status < 400) {
        deps.avisar(`[reenvio] el backend respondió ${respuesta.status} (¿Trusted Sources?)`);
        return error(
          502,
          'La API de la vista previa no respondió como se esperaba',
          'REENVIO_FALLIDO',
        );
      }
      // Se lee completo dentro del mismo tiempo límite.
      const datos = metodo === 'HEAD' ? null : await respuesta.arrayBuffer();
      return new Response(datos, {
        status: respuesta.status,
        statusText: respuesta.statusText,
        headers: cabecerasHaciaCliente(respuesta.headers),
      });
    } catch (e) {
      if (senal.aborted) {
        return error(
          504,
          'La API de la vista previa tardó demasiado en responder',
          'TIEMPO_AGOTADO',
        );
      }
      // Solo el nombre del error: el mensaje podría incluir la petición.
      deps.avisar(`[reenvio] no se pudo contactar al backend: ${(e as Error)?.name ?? 'Error'}`);
      return error(502, 'No se pudo contactar a la API de la vista previa', 'REENVIO_FALLIDO');
    } finally {
      clearTimeout(temporizador);
    }
  };
}

const reenviar = crearReenvio({
  env: process.env,
  fetch: (...args) => fetch(...args),
  avisar: (mensaje) => console.error(mensaje),
});

export default { fetch: reenviar };
