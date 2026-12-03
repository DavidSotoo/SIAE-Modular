// Cabeceras de seguridad del frontend (auditoria QA, hallazgo 2). Vercel las
// manda en produccion desde frontend/vercel.json; vite.config.ts lee ese mismo
// archivo y las aplica en dev y en `vite preview`, asi que aqui se prueban las
// mismas que se publican.
import { readFileSync } from 'node:fs';
import { test, expect } from './fixtures.js';

const vercel = JSON.parse(readFileSync('frontend/vercel.json', 'utf8')) as {
  headers: { source: string; headers: { key: string; value: string }[] }[];
};
const esperadas = vercel.headers.find((r) => r.source === '/(.*)')!.headers;

test('vercel.json declara las cinco cabeceras de seguridad', () => {
  expect(Object.fromEntries(esperadas.map((h) => [h.key, h.value]))).toEqual({
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy': "frame-ancestors 'none'",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  });
});

for (const ruta of ['/', '/eventos']) {
  test(`el frontend responde ${ruta} con las cabeceras de seguridad`, async ({ request }) => {
    const res = await request.get(ruta);
    const recibidas = res.headers();
    for (const { key, value } of esperadas) expect(recibidas[key.toLowerCase()]).toBe(value);
  });
}

test.describe('marcos', () => {
  // Aqui la violacion de frame-ancestors es justo lo que se espera.
  test.use({ vigilarCsp: false });

  test('otro sitio no puede meter la app en un iframe', async ({ page, baseURL }) => {
    const bloqueos: string[] = [];
    page.on('console', (msg) => {
      if (/frame-ancestors 'none'.*blocked/i.test(msg.text())) bloqueos.push(msg.text());
    });
    await page.setContent(`<iframe src="${baseURL}/#/login" width="600" height="400"></iframe>`);
    await expect.poll(() => bloqueos.length).toBeGreaterThan(0);
    // La app (con su #main-content) nunca se carga dentro del marco.
    await expect(page.frameLocator('iframe').locator('#main-content')).toHaveCount(0);
  });
});
