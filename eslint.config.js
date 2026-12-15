// Configuracion plana de ESLint 9+ compartida por backend y frontend.
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';

export default tseslint.config(
  {
    ignores: ['**/dist/**', '**/node_modules/**', 'stitch_*/**', 'frontend/public/**'],
  },

  js.configs.recommended,
  // Reglas sin informacion de tipos: mucho mas rapidas y suficientes para lo
  // que buscamos aqui. Si mas adelante hace falta detectar promesas sin
  // await, se puede pasar a recommendedTypeChecked.
  ...tseslint.configs.recommended,

  // ─── Backend (Node) ───────────────────────────────────────────────────
  {
    files: ['backend/**/*.ts', 'e2e/**/*.ts', 'playwright.config.ts'],
    languageOptions: {
      globals: { ...globals.node },
    },
  },

  // ─── Frontend (navegador) ─────────────────────────────────────────────
  {
    files: ['frontend/**/*.ts'],
    languageOptions: {
      globals: { ...globals.browser },
    },
  },

  // ─── Frontend del lado de Node ────────────────────────────────────────
  // La función de Vercel (api/), la config de Vite y sus pruebas corren en
  // Node, no en el navegador.
  {
    files: [
      'frontend/api/**/*.ts',
      'frontend/config/**/*.ts',
      'frontend/tests/**/*.ts',
      'frontend/vite.config.ts',
    ],
    languageOptions: {
      globals: { ...globals.node },
    },
  },

  // ─── Ajustes comunes ──────────────────────────────────────────────────
  {
    files: ['**/*.ts'],
    rules: {
      // Los parametros que Express exige por firma (como `next` en el
      // manejador de errores) se marcan con _ y no deben dar error.
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' },
      ],
      // Los 36 `any` heredados ya se limpiaron: uno nuevo rompe el build.
      // En un `catch`, el error es `unknown`; usar mensajeDeError(err).
      '@typescript-eslint/no-explicit-any': 'error',
      'no-console': ['warn', { allow: ['warn', 'error'] }],
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'prefer-const': 'error',
      // Se desactiva porque marca como inutil el ultimo `idx++` de los
      // constructores de consultas SQL, donde el contador se incrementa a
      // proposito para que siga siendo correcto al agregar otro filtro.
      'no-useless-assignment': 'off',
    },
  },

  // En las pruebas conviene poder usar console para depurar.
  {
    files: ['backend/tests/**/*.ts'],
    rules: { 'no-console': 'off' },
  },
);
