// Carga bajo demanda del cliente de Google Identity Services (boton de
// "Iniciar sesion con Google").
//
// Antes iba como <script async> en index.html y el login lo usaba sin esperar:
// con la cache vacia, la app podia pintar el login antes de que el script
// terminara y mostraba "No se pudo cargar Google" aunque cargara un instante
// despues. Ahora el login espera la carga, con un limite, y puede reintentar.
const URL_GSI = 'https://accounts.google.com/gsi/client';

/** Tiempo maximo de espera antes de mostrar el error con "Reintentar". */
export const LIMITE_CARGA_GOOGLE_MS = 8000;

let enCurso: Promise<boolean> | null = null;

function googleListo(): boolean {
  return Boolean(window.google?.accounts?.id);
}

/**
 * Resuelve true cuando el cliente de Google esta listo; false si el script
 * fallo o no termino dentro del limite. Nunca rechaza. Cada llamada tras un
 * fallo agrega un <script> nuevo (es el "Reintentar").
 */
export function cargarGoogleIdentity(limiteMs = LIMITE_CARGA_GOOGLE_MS): Promise<boolean> {
  if (googleListo()) return Promise.resolve(true);
  if (enCurso) return enCurso;

  enCurso = new Promise<boolean>((resolve) => {
    document.querySelectorAll('script[data-gsi]').forEach((s) => s.remove());
    const script = document.createElement('script');
    script.src = URL_GSI;
    script.async = true;
    script.dataset.gsi = '';

    const terminar = (ok: boolean) => {
      window.clearTimeout(limite);
      enCurso = null;
      resolve(ok && googleListo());
    };
    const limite = window.setTimeout(() => terminar(false), limiteMs);
    script.addEventListener('load', () => terminar(true));
    script.addEventListener('error', () => terminar(false));
    document.head.appendChild(script);
  });
  return enCurso;
}
