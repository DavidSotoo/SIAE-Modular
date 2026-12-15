import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolverApiUrl } from '../config/apiUrl.ts';

const PRODUCCION = 'https://siae-modular.vercel.app/api';

test('en Preview usa /api e ignora VITE_API_URL', () => {
  assert.equal(resolverApiUrl({ VERCEL_ENV: 'preview', VITE_API_URL: PRODUCCION }), '/api');
  assert.equal(resolverApiUrl({ VERCEL_ENV: 'preview' }), '/api');
});

test('en producción usa VITE_API_URL exacta', () => {
  assert.equal(resolverApiUrl({ VERCEL_ENV: 'production', VITE_API_URL: PRODUCCION }), PRODUCCION);
});

test('fuera de Vercel (local, e2e) usa VITE_API_URL', () => {
  assert.equal(
    resolverApiUrl({ VITE_API_URL: 'http://localhost:4000/api' }),
    'http://localhost:4000/api',
  );
  assert.equal(resolverApiUrl({ VERCEL_ENV: 'development', VITE_API_URL: 'x' }), 'x');
});
