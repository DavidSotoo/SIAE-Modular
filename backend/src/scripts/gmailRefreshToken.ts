// Obtiene el refresh token de Gmail (permiso gmail.send) para la cuenta
// dedicada de envío. Se corre a mano, en local, una sola vez:
//
//   cd backend && npm run gmail:token
//
// - Pide el Client ID y el Client secret en la terminal (el secret sin
//   mostrarse). No los lee de .env ni de argumentos (quedarían en el historial).
// - Abre un servidor de un solo uso en 127.0.0.1 (puerto libre): los clientes
//   OAuth de tipo "Desktop app" aceptan cualquier puerto de loopback.
// - Usa PKCE (S256) y un `state` aleatorio.
// - Imprime el refresh token SOLO en la terminal. No escribe ningún archivo.
//
// Inicia sesión con la cuenta dedicada que creó el proyecto en Personal mode:
// con cualquier otra cuenta Google responde client_user_mismatch.
// Pasos completos: docs/notificaciones.md.
import { createServer } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import type { AddressInfo } from 'node:net';

const URL_AUTORIZACION = 'https://accounts.google.com/o/oauth2/v2/auth';
const URL_TOKEN = 'https://oauth2.googleapis.com/token';
const PERMISO = 'https://www.googleapis.com/auth/gmail.send';
const ESPERA_MAXIMA_MS = 5 * 60 * 1000;

/** Salida en la terminal (solo aquí aparece el token; nunca en un archivo). */
function escribir(texto: string): void {
  process.stdout.write(`${texto}
`);
}

function base64url(bytes: Buffer): string {
  return bytes.toString('base64url');
}

async function preguntar(pregunta: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await rl.question(pregunta)).trim();
  } finally {
    rl.close();
  }
}

/** Lee sin mostrar lo que se escribe (si la terminal lo permite). */
async function preguntarOculto(pregunta: string): Promise<string> {
  const entrada = process.stdin;
  if (!entrada.isTTY || typeof entrada.setRawMode !== 'function') {
    escribir('(Esta terminal no permite ocultar lo que escribes; se verá en pantalla.)');
    return preguntar(pregunta);
  }
  process.stdout.write(pregunta);
  entrada.setRawMode(true);
  entrada.resume();
  entrada.setEncoding('utf8');
  return new Promise((resolve) => {
    let valor = '';
    const alEscribir = (texto: string) => {
      for (const c of texto) {
        if (c === '\r' || c === '\n') {
          entrada.setRawMode(false);
          entrada.pause();
          entrada.off('data', alEscribir);
          process.stdout.write('\n');
          resolve(valor.trim());
          return;
        }
        if (c === '\u0003') process.exit(130); // Ctrl+C
        if (c === '\u007f' || c === '\b') valor = valor.slice(0, -1);
        else valor += c;
      }
    };
    entrada.on('data', alEscribir);
  });
}

/** Espera la redirección de Google en 127.0.0.1 y devuelve el código. */
function esperarCodigo(
  servidor: ReturnType<typeof createServer>,
  stateEsperado: string,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const limite = setTimeout(
      () => reject(new Error('Pasaron 5 minutos sin respuesta de Google.')),
      ESPERA_MAXIMA_MS,
    );
    servidor.on('request', (req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (url.pathname !== '/') {
        res.writeHead(404).end();
        return;
      }
      const error = url.searchParams.get('error');
      const state = url.searchParams.get('state');
      const codigo = url.searchParams.get('code');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      if (error || state !== stateEsperado || !codigo) {
        res.end('<p>No se completó la autorización. Revisa la terminal.</p>');
        clearTimeout(limite);
        reject(
          new Error(
            error
              ? `Google respondió: ${error.replace(/[^a-z_]/gi, '')}`
              : 'La respuesta no corresponde a esta solicitud (state distinto o sin código).',
          ),
        );
        return;
      }
      res.end('<p>Listo. Puedes cerrar esta pestaña y volver a la terminal.</p>');
      clearTimeout(limite);
      resolve(codigo);
    });
  });
}

async function main(): Promise<void> {
  escribir('Refresh token de Gmail (gmail.send) para la cuenta dedicada de SIAE.\n');
  const clientId = await preguntar('Client ID: ');
  const clientSecret = await preguntarOculto('Client secret (no se muestra): ');
  if (!clientId || !clientSecret) throw new Error('Faltan el Client ID o el Client secret.');

  const verificador = base64url(randomBytes(32));
  const reto = base64url(createHash('sha256').update(verificador).digest());
  const state = base64url(randomBytes(24));

  const servidor = createServer();
  await new Promise<void>((resolve) => servidor.listen(0, '127.0.0.1', resolve));
  const { port } = servidor.address() as AddressInfo;
  const redirectUri = `http://127.0.0.1:${port}`;

  const autorizacion = new URL(URL_AUTORIZACION);
  autorizacion.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: PERMISO,
    access_type: 'offline',
    prompt: 'consent',
    code_challenge: reto,
    code_challenge_method: 'S256',
    state,
  }).toString();

  escribir('\n1. Abre este enlace en el navegador e inicia sesión con la CUENTA DEDICADA:\n');
  escribir(autorizacion.toString());
  escribir('\n2. Acepta el permiso "Enviar correo electrónico en tu nombre". Esperando...\n');

  let codigo: string;
  try {
    codigo = await esperarCodigo(servidor, state);
  } finally {
    servidor.close();
  }

  const res = await fetch(URL_TOKEN, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code: codigo,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
      code_verifier: verificador,
    }).toString(),
  });
  const datos = (await res.json().catch(() => null)) as {
    refresh_token?: unknown;
    scope?: unknown;
    error?: unknown;
  } | null;
  if (!res.ok || !datos) {
    const error =
      typeof datos?.error === 'string' ? datos.error.replace(/[^a-z_]/gi, '') : res.status;
    throw new Error(`Google rechazó el intercambio del código (${error}).`);
  }
  if (typeof datos.scope === 'string' && !datos.scope.split(' ').includes(PERMISO)) {
    throw new Error(
      'El token no incluye el permiso gmail.send. Vuelve a correr el script y acéptalo.',
    );
  }
  if (typeof datos.refresh_token !== 'string') {
    throw new Error(
      'Google no devolvió refresh token. Quita el acceso de la app en ' +
        'https://myaccount.google.com/connections (cuenta dedicada) y vuelve a correr el script.',
    );
  }

  escribir('3. Refresh token (cópialo ahora; no se guarda en ningún archivo):\n');
  escribir(datos.refresh_token);
  escribir(
    '\nPégalo en Vercel → proyecto del backend → Settings → Environment Variables, como\n' +
      'GMAIL_REFRESH_TOKEN, solo en Production y marcado como Sensitive. Después vuelve a\n' +
      'desplegar. Limpia la terminal (o ciérrala) cuando termines.',
  );
}

main().catch((err: unknown) => {
  console.error(`\nError: ${err instanceof Error ? err.message : 'desconocido'}`);
  process.exit(1);
});
