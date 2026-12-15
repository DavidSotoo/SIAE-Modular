// Configuracion de Vite. Hace dos cosas para que lo que se prueba en local
// (incluidas las pruebas e2e) sea lo que llega a produccion:
//   1. Inyecta la Content Security Policy en index.html (dev y build).
//   2. Sirve en dev y en `vite preview` las mismas cabeceras de seguridad que
//      Vercel, leidas de vercel.json (unica fuente).
import { readFileSync } from 'node:fs';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { resolverApiUrl } from './config/apiUrl.ts';

interface ReglaDeCabeceras {
  source: string;
  headers: { key: string; value: string }[];
}

/**
 * Cabeceras de vercel.json que aplican a todas las rutas ("/(.*)"). Vercel las
 * manda en produccion; Vite no lee ese archivo, asi que se copian aqui.
 */
function cabecerasDeVercel(): Record<string, string> {
  const ruta = new URL('./vercel.json', import.meta.url);
  const { headers = [] } = JSON.parse(readFileSync(ruta, 'utf8')) as {
    headers?: ReglaDeCabeceras[];
  };
  return Object.fromEntries(
    headers
      .filter((regla) => regla.source === '/(.*)')
      .flatMap((regla) => regla.headers.map(({ key, value }) => [key, value])),
  );
}

/**
 * CSP estricta para scripts: solo los del propio origen y el cliente de Google
 * Identity. Sin 'unsafe-inline' en script-src, un HTML inyectado (XSS) no puede
 * ejecutar ni <script> ni manejadores como onerror="...".
 *
 * style-src conserva 'unsafe-inline': las vistas usan atributos style= y Vite
 * inyecta el CSS como <style> en desarrollo. El riesgo de estilos en linea es
 * mucho menor que el de scripts.
 */
function construirCsp(apiUrl: string | undefined, desarrollo: boolean): string {
  // Si la API vive en otro origen (en desarrollo, localhost:4000), hay que
  // permitirlo; si es una ruta relativa, ya la cubre 'self'.
  const origenApi = apiUrl && /^https?:\/\//.test(apiUrl) ? new URL(apiUrl).origin : '';
  const google = 'https://accounts.google.com/gsi/';
  const cloudinaryImg = 'https://res.cloudinary.com';
  const cloudinaryApi = 'https://api.cloudinary.com';

  const directivas: Record<string, string[]> = {
    'default-src': ["'self'"],
    'script-src': ["'self'", `${google}client`],
    'style-src': ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com', `${google}style`],
    'font-src': ["'self'", 'https://fonts.gstatic.com'],
    // Fotos de perfil de Google y logotipos alojados en googleusercontent.
    // Vitrina: las fotos de eventos viven en Cloudinary (res.cloudinary.com);
    // con el almacenamiento falso (local y e2e) las sirve el propio backend
    // (origenApi). blob: es la vista previa de las fotos antes de subirlas.
    'img-src': [
      "'self'",
      'data:',
      'blob:',
      'https://*.googleusercontent.com',
      cloudinaryImg,
      origenApi,
    ],
    // En desarrollo, el websocket de recarga en caliente de Vite. El navegador
    // sube las fotos directo a la API de Cloudinary con la firma del backend.
    'connect-src': ["'self'", google, origenApi, cloudinaryApi, desarrollo ? 'ws:' : ''],
    'frame-src': [google],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
  };

  return Object.entries(directivas)
    .map(([nombre, fuentes]) => [nombre, ...fuentes.filter(Boolean)].join(' '))
    .join('; ');
}

function cspPlugin(apiUrl: string | undefined): Plugin {
  return {
    name: 'siae-csp',
    transformIndexHtml(_html, ctx) {
      return [
        {
          tag: 'meta',
          attrs: {
            'http-equiv': 'Content-Security-Policy',
            content: construirCsp(apiUrl, Boolean(ctx.server)),
          },
          // Antes que cualquier <script> o <link>, para que ya aplique a ellos.
          injectTo: 'head-prepend',
        },
      ];
    },
  };
}

export default defineConfig(({ mode }) => {
  // Las variables del entorno del proceso ganan sobre frontend/.env (asi las
  // fijan las pruebas e2e), igual que en el resto de Vite.
  const env = { ...loadEnv(mode, process.cwd()), ...process.env };
  const cabeceras = cabecerasDeVercel();
  // En un Preview de Vercel es "/api" aunque VITE_API_URL diga otra cosa
  // (config/apiUrl.ts). Se fija aqui para que bundle y CSP usen la misma.
  const apiUrl = resolverApiUrl(env);
  return {
    plugins: [cspPlugin(apiUrl)],
    define: apiUrl === undefined ? {} : { 'import.meta.env.VITE_API_URL': JSON.stringify(apiUrl) },
    server: { headers: cabeceras },
    preview: { headers: cabeceras },
  };
});
