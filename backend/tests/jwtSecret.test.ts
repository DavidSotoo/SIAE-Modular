// JWT_SECRET protegido al arrancar (issue #29).
import { describe, it, expect, vi } from 'vitest';
import {
  JWT_SECRETS_DE_EJEMPLO,
  problemaDeJwtSecret,
  validarJwtSecret,
} from '../src/config/jwtSecret.js';

const VALIDO = 'Kq3vZ8mR1pT6wY0aB4cD7eF2gH5jL9nX'; // 32 caracteres, no es de ejemplo
const CORTO = 'Kq3vZ8mR1pT6wY0aB4cD7eF2gH5jL9n'; // 31

function enProduccion(JWT_SECRET?: string) {
  return () => validarJwtSecret({ NODE_ENV: 'production', JWT_SECRET }, () => {});
}

describe('JWT_SECRET en produccion', () => {
  it('no arranca si falta o esta vacio', () => {
    expect(enProduccion(undefined)).toThrow(/^JWT_SECRET falta\./);
    expect(enProduccion('')).toThrow(/^JWT_SECRET falta\./);
    expect(enProduccion('   ')).toThrow(/^JWT_SECRET falta\./);
  });

  it.each(JWT_SECRETS_DE_EJEMPLO)('no arranca con el valor de ejemplo %#', (ejemplo) => {
    expect(enProduccion(ejemplo)).toThrow(/valor de ejemplo conocido/);
  });

  it('reconoce el valor de ejemplo aunque cambien mayusculas o espacios', () => {
    expect(enProduccion('  Change_This_In_Production ')).toThrow(/valor de ejemplo conocido/);
    expect(enProduccion('SECRET')).toThrow(/valor de ejemplo conocido/);
  });

  it('no arranca con menos de 32 caracteres', () => {
    expect(enProduccion(CORTO)).toThrow(/mide 31 caracteres; el minimo es 32/);
    expect(enProduccion('x')).toThrow(/mide 1 caracteres/);
  });

  it('arranca con un secreto propio de 32+ caracteres', () => {
    expect(enProduccion(VALIDO)).not.toThrow();
    expect(enProduccion(VALIDO + VALIDO)).not.toThrow();
    expect(problemaDeJwtSecret(VALIDO)).toBeNull();
  });

  it('el mensaje de error nunca contiene el valor', () => {
    for (const valor of [CORTO, 'abc123', ...JWT_SECRETS_DE_EJEMPLO]) {
      let mensaje = '';
      try {
        enProduccion(valor)();
      } catch (e) {
        mensaje = (e as Error).message;
      }
      expect(mensaje).toMatch(/^JWT_SECRET /);
      // Sin el nombre de la variable: "secret" esta dentro de "JWT_SECRET".
      const sinNombre = mensaje.replaceAll('JWT_SECRET', '').toLowerCase();
      expect(sinNombre).not.toContain(valor.toLowerCase());
    }
  });
});

describe('JWT_SECRET fuera de produccion', () => {
  it.each(['development', 'test', undefined])(
    'con NODE_ENV=%s solo avisa, sin el valor',
    (NODE_ENV) => {
      const avisar = vi.fn();
      expect(() => validarJwtSecret({ NODE_ENV, JWT_SECRET: CORTO }, avisar)).not.toThrow();
      expect(avisar).toHaveBeenCalledTimes(1);
      const aviso = avisar.mock.calls[0][0] as string;
      expect(aviso).toMatch(/JWT_SECRET mide 31 caracteres/);
      expect(aviso).not.toContain(CORTO);
    },
  );

  it('avisa si falta o es de ejemplo', () => {
    const avisar = vi.fn();
    validarJwtSecret({ NODE_ENV: 'development' }, avisar);
    validarJwtSecret({ NODE_ENV: 'development', JWT_SECRET: 'secreto_solo_para_e2e' }, avisar);
    expect(avisar.mock.calls.map((c) => c[0])).toEqual([
      expect.stringMatching(/JWT_SECRET falta/),
      expect.stringMatching(/JWT_SECRET es un valor de ejemplo conocido/),
    ]);
    expect(avisar.mock.calls[1][0]).not.toContain('secreto_solo_para_e2e');
  });

  it('no avisa con un secreto valido', () => {
    const avisar = vi.fn();
    validarJwtSecret({ NODE_ENV: 'development', JWT_SECRET: VALIDO }, avisar);
    expect(avisar).not.toHaveBeenCalled();
  });
});
