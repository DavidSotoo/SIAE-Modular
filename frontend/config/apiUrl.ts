// URL de la API que se compila en el bundle (y cuyo origen entra en la CSP).
//
// - En un Preview de Vercel (VERCEL_ENV=preview) siempre es "/api", en el
//   mismo origen: ahí la atiende api/reenvio.ts, que la pasa al backend del
//   Preview de la misma rama. VITE_API_URL se ignora a propósito, para que una
//   vista previa nunca vuelva a llamar a la API de producción.
// - En cualquier otro caso (producción, local, e2e) es VITE_API_URL tal cual.

export const API_URL_PREVIEW = '/api';

export function resolverApiUrl(env: Record<string, string | undefined>): string | undefined {
  if (env.VERCEL_ENV === 'preview') return API_URL_PREVIEW;
  return env.VITE_API_URL;
}
