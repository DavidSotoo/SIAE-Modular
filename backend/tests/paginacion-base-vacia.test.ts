// Base vacía: los modelos devuelven 0 filas, como si no hubiera ningún evento
// ni ficha publicados. No se toca la base compartida.
import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';
import { asegurarPaginaExiste } from '../src/services/paginacion.service.js';

vi.mock('../src/models/evento.model.js', async (original) => ({
  ...(await original<typeof import('../src/models/evento.model.js')>()),
  listarEventosPublicados: vi.fn(async () => ({ filas: [], total: 0 })),
}));
vi.mock('../src/models/fichaPublica.model.js', async (original) => ({
  ...(await original<typeof import('../src/models/fichaPublica.model.js')>()),
  buscarFichasPublicadas: vi.fn(async () => ({ filas: [], total: 0 })),
}));

const { default: app } = await import('../src/app.js');

describe('Paginación con la base vacía', () => {
  for (const [ruta, lista] of [
    ['/api/public/eventos', 'eventos'],
    ['/api/public/fichas', 'fichas'],
  ] as const) {
    it(`${ruta}: página 1 (y sin page) responde 200 vacía con total_paginas = 1`, async () => {
      for (const query of [{}, { page: '1' }]) {
        const res = await request(app).get(ruta).query(query);
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ [lista]: [], pagina: 1, total: 0, total_paginas: 1 });
      }
    });

    it(`${ruta}: sin resultados no hay 404 aunque la página sea grande`, async () => {
      const res = await request(app).get(ruta).query({ page: '99999' });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ [lista]: [], total: 0, total_paginas: 1 });
    });
  }
});

describe('asegurarPaginaExiste', () => {
  it('cuenta páginas y solo falla al rebasar la última habiendo resultados', () => {
    expect(asegurarPaginaExiste(1, 0, 12)).toBe(1);
    expect(asegurarPaginaExiste(3, 0, 12)).toBe(1);
    expect(asegurarPaginaExiste(1, 12, 12)).toBe(1);
    expect(asegurarPaginaExiste(2, 13, 12)).toBe(2);
    expect(() => asegurarPaginaExiste(2, 12, 12)).toThrow('La página 2 no existe; hay 1 página');
    expect(() => asegurarPaginaExiste(99999, 30, 12)).toThrow(
      'La página 99999 no existe; hay 3 páginas',
    );
  });
});
