// Issue #36: el consentimiento vale solo para el contenido que la persona
// aceptó. Huella del contenido, fotos del equipo, referencia de lo que se vio
// (409), concurrencia con dos clientes reales, envío y aprobación, y la
// migración 012 con su reversa.
import { readFileSync } from 'node:fs';
import { describe, it, expect, beforeEach, afterEach, afterAll } from 'vitest';
import pool from '../src/config/db.js';
import {
  aprobarFicha,
  darConsentimiento,
  enviarMiFicha,
  fijarVersionAvisoParaPruebas,
  guardarMiFicha,
  obtenerMiFicha,
  type EntradaFicha,
} from '../src/services/ficha.service.js';
import {
  huellaDeContenido,
  type ContenidoPublicable,
} from '../src/services/huellaFicha.service.js';
import { emitirFirma, moderarFoto, registrarFoto } from '../src/services/media.service.js';
import { insertarMedia } from '../src/models/media.model.js';
import type { Rol } from '../src/models/user.model.js';
import { obtenerStorage } from '../src/storage/index.js';
import type { FakeStorageProvider } from '../src/storage/fake.provider.js';
import {
  CODES,
  PNG_1X1,
  aceptar,
  cerrarPool,
  crearProyecto,
  fichaCompleta,
  idDeSkill,
  limpiarDatosDePrueba,
  sembrarUsuarios,
} from './helpers.js';

const fake = obtenerStorage() as FakeStorageProvider;

let ids: Record<string, number>;
const id = (codigo: string) => ids[codigo];
const mentor = () => ({ id: id(CODES.M1), rol: 'mentor' as const });

const AREA_ALTERNA = 'TEST-Área alterna de consentimiento';

beforeEach(async () => {
  ({ ids } = await sembrarUsuarios());
});

afterEach(() => fijarVersionAvisoParaPruebas(null));

afterAll(async () => {
  await limpiarDatosDePrueba();
  await pool.query(`DELETE FROM areas_interes WHERE nombre = $1`, [AREA_ALTERNA]);
  await cerrarPool();
});

// ─── Utilidades ────────────────────────────────────────────────────────────

/** Equipo A1 (líder) + A2 con mentor M1 y la ficha completa guardada por A1. */
async function fichaDeEquipo(entrada?: EntradaFicha): Promise<number> {
  await crearProyecto('TEST-Equipo consentimiento', [CODES.A1, CODES.A2], id(CODES.M1));
  const mia = await guardarMiFicha(id(CODES.A1), entrada ?? (await fichaCompleta()));
  return mia.ficha!.id_ficha;
}

/** Estado de cada integrante (por código) tal como lo ve A1. */
async function estados(): Promise<Record<string, string>> {
  const vista = await obtenerMiFicha(id(CODES.A1));
  const porNombre = Object.fromEntries(vista.integrantes.map((i) => [i.nombre, i.estado]));
  return { A1: porNombre['TEST-Alumno A1'], A2: porNombre['TEST-Alumno A2'] };
}

async function motivosDe(codigo: string): Promise<string[]> {
  const vista = await obtenerMiFicha(id(codigo));
  return vista.integrantes.find((i) => i.es_yo)!.motivos;
}

async function contarEventos(idFicha: number): Promise<number> {
  const r = await pool.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM consentimiento_eventos WHERE id_ficha = $1`,
    [idFicha],
  );
  return r.rows[0].n;
}

async function areaAlterna(): Promise<number> {
  const r = await pool.query<{ id_area: number }>(
    `INSERT INTO areas_interes (nombre) VALUES ($1)
     ON CONFLICT (nombre) DO UPDATE SET nombre = EXCLUDED.nombre RETURNING id_area`,
    [AREA_ALTERNA],
  );
  return r.rows[0].id_area;
}

async function subirFoto(idFicha: number, idUsuario: number, rol: Rol = 'alumno') {
  const firma = await emitirFirma(
    { id_ficha: idFicha, tipo_mime: 'image/png', bytes: PNG_1X1.length, tipo: 'foto' },
    idUsuario,
    rol,
  );
  fake.recibirSubida(firma.campos, PNG_1X1);
  return registrarFoto({ public_id: firma.public_id, texto_alt: 'Prototipo' }, idUsuario, rol);
}

/** Espera a que alguna sesión de esta base quede esperando un bloqueo de fila. */
async function esperarBloqueo(): Promise<void> {
  for (let i = 0; i < 100; i++) {
    const r = await pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM pg_stat_activity
       WHERE datname = current_database() AND wait_event_type = 'Lock'`,
    );
    if (r.rows[0].n > 0) return;
    await new Promise((ok) => setTimeout(ok, 20));
  }
  throw new Error('Nadie quedó esperando el bloqueo de la ficha');
}

const esperar = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

// ─── Huella ────────────────────────────────────────────────────────────────

describe('Huella del contenido', () => {
  const base: ContenidoPublicable = {
    nombre: 'TEST-Ficha',
    resumen: 'Resumen',
    problema: 'Problema',
    solucion: 'Solución',
    id_area: 3,
    ciclo: '2026B',
    demo_url: null,
    repo_url: 'https://github.com/ejemplo/x',
    video_url: null,
  };

  it('es SHA-256 en hexadecimal, estable y sin depender del orden de las tecnologías', () => {
    const h = huellaDeContenido(base, [5, 2, 9]);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(huellaDeContenido({ ...base }, [9, 5, 2, 2])).toBe(h);
  });

  it('cambia con cada campo publicable y con las tecnologías', () => {
    const h = huellaDeContenido(base, [1]);
    const cambios: Partial<ContenidoPublicable>[] = [
      { nombre: 'TEST-Otra' },
      { resumen: 'Otro' },
      { problema: 'Otro' },
      { solucion: 'Otra' },
      { id_area: 4 },
      { ciclo: '2027A' },
      { demo_url: 'https://demo.ejemplo.mx' },
      { repo_url: null },
      { video_url: 'https://video.ejemplo.mx' },
      { resumen: null },
    ];
    for (const c of cambios) expect(huellaDeContenido({ ...base, ...c }, [1])).not.toBe(h);
    expect(huellaDeContenido(base, [1, 2])).not.toBe(h);
    expect(huellaDeContenido(base, [])).not.toBe(h);
  });
});

// ─── Editar invalida ───────────────────────────────────────────────────────

describe('Editar la ficha', () => {
  it('cada campo publicable, incluidas las tecnologías, invalida a todos (también a quien edita)', async () => {
    const original = await fichaCompleta();
    await fichaDeEquipo(original);
    const ts = await idDeSkill('TypeScript');
    const pg = await idDeSkill('PostgreSQL');
    const cambios: Partial<EntradaFicha>[] = [
      { nombre: 'TEST-Sistema de inventarios renombrado' },
      { resumen: 'Otro resumen.' },
      { problema: 'Otro problema.' },
      { solucion: 'Otra solución.' },
      { id_area: await areaAlterna() },
      { ciclo: '2027A' },
      { demo_url: 'https://demo.ejemplo.mx' },
      { repo_url: 'https://github.com/ejemplo/otro' },
      { video_url: 'https://video.ejemplo.mx/1' },
      { tecnologias: [ts, pg] },
    ];
    let actual = original;
    for (const cambio of cambios) {
      await aceptar(id(CODES.A1));
      await aceptar(id(CODES.A2));
      expect(await estados()).toEqual({ A1: 'aceptado', A2: 'aceptado' });
      actual = { ...actual, ...cambio };
      await guardarMiFicha(id(CODES.A1), actual);
      expect(await estados(), JSON.stringify(cambio)).toEqual({
        A1: 'desactualizado',
        A2: 'desactualizado',
      });
      expect(await motivosDe(CODES.A2)).toEqual(['contenido']);
    }
  });

  it('guardar sin cambios, con espacios de más o con las tecnologías en otro orden no invalida', async () => {
    const ts = await idDeSkill('TypeScript');
    const pg = await idDeSkill('PostgreSQL');
    const entrada = await fichaCompleta({ tecnologias: [ts, pg] });
    await fichaDeEquipo(entrada);
    await aceptar(id(CODES.A1));
    await aceptar(id(CODES.A2));

    await guardarMiFicha(id(CODES.A1), entrada);
    await guardarMiFicha(id(CODES.A1), { ...entrada, tecnologias: [pg, ts] });
    await guardarMiFicha(id(CODES.A1), { ...entrada, resumen: `  ${entrada.resumen}  ` });
    expect(await estados()).toEqual({ A1: 'aceptado', A2: 'aceptado' });
  });
});

// ─── Fotos ─────────────────────────────────────────────────────────────────

describe('Fotos de la ficha', () => {
  it('una foto nueva del equipo invalida a todos; rechazarla hace que vuelvan a contar', async () => {
    const idFicha = await fichaDeEquipo();
    await aceptar(id(CODES.A1));
    await aceptar(id(CODES.A2));
    const foto = await subirFoto(idFicha, id(CODES.A2));
    expect(foto.subida_por_coordinacion).toBe(false);
    expect(await estados()).toEqual({ A1: 'desactualizado', A2: 'desactualizado' });
    expect(await motivosDe(CODES.A1)).toEqual(['foto']);

    // Caso aceptado (#36): lo que se publicaría vuelve a ser lo que aceptaron.
    await moderarFoto(foto.id_media, 'rechazar', id(CODES.AD), 'Fuera de foco');
    expect(await estados()).toEqual({ A1: 'aceptado', A2: 'aceptado' });
    await enviarMiFicha(id(CODES.A1));
  });

  it('retirar una foto del equipo tampoco invalida; aprobarla no cambia nada', async () => {
    const idFicha = await fichaDeEquipo();
    const foto = await subirFoto(idFicha, id(CODES.A2));
    await aceptar(id(CODES.A1));
    await aceptar(id(CODES.A2));
    await moderarFoto(foto.id_media, 'aprobar', id(CODES.AD));
    expect(await estados()).toEqual({ A1: 'aceptado', A2: 'aceptado' });
    await moderarFoto(foto.id_media, 'retirar', id(CODES.AD));
    expect(await estados()).toEqual({ A1: 'aceptado', A2: 'aceptado' });
  });

  it('la foto que sube la coordinación no invalida', async () => {
    const idFicha = await fichaDeEquipo();
    await aceptar(id(CODES.A1));
    await aceptar(id(CODES.A2));
    const foto = await subirFoto(idFicha, id(CODES.AD), 'admin');
    expect(foto).toMatchObject({ estado: 'aprobada', subida_por_coordinacion: true });
    expect(await estados()).toEqual({ A1: 'aceptado', A2: 'aceptado' });
  });

  it('cambiar el rol de quien subió una foto no cambia ningún consentimiento', async () => {
    const idFicha = await fichaDeEquipo();
    await aceptar(id(CODES.A1));
    await aceptar(id(CODES.A2));
    await subirFoto(idFicha, id(CODES.AD), 'admin');
    await subirFoto(idFicha, id(CODES.A2));
    const antes = await estados();
    expect(antes).toEqual({ A1: 'desactualizado', A2: 'desactualizado' });

    await pool.query(`UPDATE users SET rol = 'mentor' WHERE id = $1`, [id(CODES.AD)]);
    await pool.query(`UPDATE users SET rol = 'admin' WHERE id = $1`, [id(CODES.A2)]);
    try {
      expect(await estados()).toEqual(antes);
      // Y con los dos ya de acuerdo otra vez, tampoco: solo cuenta lo registrado.
      await aceptar(id(CODES.A1));
      await pool.query(`UPDATE users SET rol = 'alumno' WHERE id = $1`, [id(CODES.A2)]);
      await aceptar(id(CODES.A2));
      await pool.query(`UPDATE users SET rol = 'admin' WHERE id = $1`, [id(CODES.A2)]);
      expect(await estados()).toEqual({ A1: 'aceptado', A2: 'aceptado' });
      await pool.query(`UPDATE users SET rol = 'alumno' WHERE id = $1`, [id(CODES.AD)]);
      expect(await estados()).toEqual({ A1: 'aceptado', A2: 'aceptado' });
    } finally {
      await pool.query(`UPDATE users SET rol = 'admin' WHERE id = $1`, [id(CODES.AD)]);
      await pool.query(`UPDATE users SET rol = 'alumno' WHERE id = $1`, [id(CODES.A2)]);
    }
  });

  it('una foto cuya transacción empieza antes y se guarda después de aceptar invalida (dos clientes reales)', async () => {
    const idFicha = await fichaDeEquipo();
    await aceptar(id(CODES.A2));
    const subida = await pool.connect();
    try {
      // La subida empieza: now() de su transacción queda fijo aquí.
      await subida.query('BEGIN');
      const inicio = (await subida.query<{ t: Date }>(`SELECT now() AS t`)).rows[0].t;
      await esperar(30);

      // Mientras tanto A1 lee y acepta (otra conexión, ya confirmada).
      await aceptar(id(CODES.A1));
      const otorgado = (
        await pool.query<{ otorgado_en: Date }>(
          `SELECT otorgado_en FROM consentimientos WHERE id_usuario = $1 AND id_ficha = $2`,
          [id(CODES.A1), idFicha],
        )
      ).rows[0].otorgado_en;
      expect(otorgado.getTime()).toBeGreaterThan(inicio.getTime());

      // La subida bloquea la ficha e inserta como lo hace registrarFoto.
      await subida.query(`SELECT 1 FROM vitrina_fichas WHERE id_ficha = $1 FOR UPDATE`, [idFicha]);
      const foto = await insertarMedia(
        {
          url: 'https://res.cloudinary.com/test/image/upload/test-tardia.png',
          proveedorId: `TEST-foto-tardia-${idFicha}`,
          tipo: 'foto',
          ancho: 1,
          alto: 1,
          bytes: PNG_1X1.length,
          textoAlt: 'Foto tardía',
          credito: null,
          idEvento: null,
          idFicha,
          estado: 'pendiente',
          subidoPor: id(CODES.A2),
          subidaPorCoordinacion: false,
        },
        subida,
      );
      await subida.query('COMMIT');
      // Con now() la foto quedaría "antes" de la aceptación y no invalidaría.
      expect(inicio.getTime()).toBeLessThan(otorgado.getTime());
      expect(foto.created_at.getTime()).toBeGreaterThanOrEqual(otorgado.getTime());
    } catch (err) {
      await subida.query('ROLLBACK');
      throw err;
    } finally {
      subida.release();
    }
    expect((await estados()).A1).toBe('desactualizado');
    expect(await motivosDe(CODES.A1)).toEqual(['foto']);
  });
});

// ─── Aceptar lo que se vio ─────────────────────────────────────────────────

describe('Aceptar lo que se vio (referencia)', () => {
  it('sin referencia: 400 y sin evento', async () => {
    const idFicha = await fichaDeEquipo();
    await expect(darConsentimiento(id(CODES.A1), undefined)).rejects.toMatchObject({
      statusCode: 400,
      code: 'REFERENCIA_REQUERIDA',
    });
    expect(await contarEventos(idFicha)).toBe(0);
  });

  it('con una referencia vieja (la ficha cambió) da 409 y no deja evento ni consentimiento', async () => {
    const idFicha = await fichaDeEquipo();
    const vista = await obtenerMiFicha(id(CODES.A2));
    await guardarMiFicha(id(CODES.A1), await fichaCompleta({ resumen: 'Cambió mientras leía.' }));
    await expect(darConsentimiento(id(CODES.A2), vista.referencia_contenido)).rejects.toMatchObject(
      {
        statusCode: 409,
        code: 'FICHA_CAMBIO_AL_ACEPTAR',
        message:
          'La ficha o el aviso cambió mientras lo revisabas. Revísalo de nuevo antes de aprobar.',
      },
    );
    expect(await contarEventos(idFicha)).toBe(0);
    expect((await estados()).A2).toBe('pendiente');
  });

  it('una foto subida mientras leía también da 409', async () => {
    const idFicha = await fichaDeEquipo();
    const vista = await obtenerMiFicha(id(CODES.A1));
    await subirFoto(idFicha, id(CODES.A2));
    await expect(darConsentimiento(id(CODES.A1), vista.referencia_contenido)).rejects.toMatchObject(
      { statusCode: 409, code: 'FICHA_CAMBIO_AL_ACEPTAR' },
    );
    expect(await contarEventos(idFicha)).toBe(0);
  });

  it('una referencia con la versión anterior del aviso da 409 y no deja evento', async () => {
    const idFicha = await fichaDeEquipo();
    const vista = await obtenerMiFicha(id(CODES.A1));
    expect(vista.aviso.version).toBe('2026-12-v3');
    fijarVersionAvisoParaPruebas('2027-01-v4'); // "despliegue" con la página abierta
    await expect(darConsentimiento(id(CODES.A1), vista.referencia_contenido)).rejects.toMatchObject(
      { statusCode: 409, code: 'FICHA_CAMBIO_AL_ACEPTAR' },
    );
    expect(await contarEventos(idFicha)).toBe(0);
  });

  it('aceptar guarda la huella en el consentimiento y en el evento', async () => {
    const idFicha = await fichaDeEquipo();
    await aceptar(id(CODES.A1));
    const c = await pool.query<{ h1: string; h2: string }>(
      `SELECT c.huella_contenido AS h1, e.huella_contenido AS h2
       FROM consentimientos c
       JOIN consentimiento_eventos e ON e.id_usuario = c.id_usuario AND e.id_ficha = c.id_ficha
       WHERE c.id_ficha = $1 AND c.id_usuario = $2`,
      [idFicha, id(CODES.A1)],
    );
    expect(c.rows[0].h1).toMatch(/^[0-9a-f]{64}$/);
    expect(c.rows[0].h2).toBe(c.rows[0].h1);
  });
});

// ─── Concurrencia ──────────────────────────────────────────────────────────

describe('Concurrencia: editar y aceptar a la vez', () => {
  it('con la ficha bloqueada por un guardado en curso, aceptar espera y responde 409', async () => {
    const idFicha = await fichaDeEquipo();
    const vista = await obtenerMiFicha(id(CODES.A2));
    const guardado = await pool.connect();
    try {
      await guardado.query('BEGIN');
      await guardado.query(`SELECT 1 FROM vitrina_fichas WHERE id_ficha = $1 FOR UPDATE`, [
        idFicha,
      ]);
      await guardado.query(
        `UPDATE vitrina_fichas SET resumen = 'Editado a la vez' WHERE id_ficha = $1`,
        [idFicha],
      );
      const aceptando = darConsentimiento(id(CODES.A2), vista.referencia_contenido).then(
        () => 'aceptado',
        (e: { code?: string }) => e.code,
      );
      await esperarBloqueo();
      await guardado.query('COMMIT');
      expect(await aceptando).toBe('FICHA_CAMBIO_AL_ACEPTAR');
    } finally {
      guardado.release();
    }
    expect(await contarEventos(idFicha)).toBe(0);
  });

  it('en carrera real nunca queda un consentimiento vigente sobre contenido no visto', async () => {
    await fichaDeEquipo();
    for (let vuelta = 0; vuelta < 8; vuelta++) {
      const vista = await obtenerMiFicha(id(CODES.A2));
      const [, resultado] = await Promise.all([
        guardarMiFicha(id(CODES.A1), await fichaCompleta({ resumen: `Versión ${vuelta}` })),
        darConsentimiento(id(CODES.A2), vista.referencia_contenido).then(
          () => 'aceptado',
          (e: { code?: string }) => e.code,
        ),
      ]);
      expect(['aceptado', 'FICHA_CAMBIO_AL_ACEPTAR']).toContain(resultado);
      // Si aceptó, fue sobre lo que vio (antes del cambio): ya no es vigente.
      expect((await estados()).A2).not.toBe('aceptado');
    }
  });
});

// ─── Enviar, aprobar y fichas publicadas ───────────────────────────────────

describe('Enviar y aprobar con la regla nueva', () => {
  it('enviar con un consentimiento desactualizado da 409: ya no cuenta para la mayoría', async () => {
    await fichaDeEquipo();
    await aceptar(id(CODES.A1));
    await aceptar(id(CODES.A2));
    await guardarMiFicha(id(CODES.A1), await fichaCompleta({ problema: 'Problema corregido.' }));
    await expect(enviarMiFicha(id(CODES.A1))).rejects.toMatchObject({
      statusCode: 409,
      code: 'CONSENTIMIENTO_INCOMPLETO',
      datos: { aprobacion: { aprobadas: 0, integrantes: 2, necesarias: 2, suficiente: false } },
    });
  });

  it('aprobar con un consentimiento desactualizado da 409; aceptar en revisión permite aprobar', async () => {
    const idFicha = await fichaDeEquipo();
    await aceptar(id(CODES.A1));
    await aceptar(id(CODES.A2));
    await enviarMiFicha(id(CODES.A1));
    fijarVersionAvisoParaPruebas('2027-01-v4');
    await expect(aprobarFicha(idFicha, mentor())).rejects.toMatchObject({
      statusCode: 409,
      code: 'CONSENTIMIENTO_INCOMPLETO',
      datos: { aprobacion: { aprobadas: 0, integrantes: 2, necesarias: 2, suficiente: false } },
    });
    // Con la ficha en revisión no se puede editar, pero sí volver a aceptar.
    const vista = await obtenerMiFicha(id(CODES.A1));
    expect(vista.ficha!.estado_publicacion).toBe('en_revision');
    expect(vista.integrantes.find((i) => i.es_yo)!.motivos).toEqual(['aviso']);
    await aceptar(id(CODES.A1));
    await aceptar(id(CODES.A2));
    await expect(aprobarFicha(idFicha, mentor())).resolves.toMatchObject({ estado: 'publicada' });
  });

  it('una ficha publicada sigue publicada aunque los consentimientos sean de otra versión', async () => {
    const idFicha = await fichaDeEquipo();
    await aceptar(id(CODES.A1));
    await aceptar(id(CODES.A2));
    await enviarMiFicha(id(CODES.A1));
    await aprobarFicha(idFicha, mentor());
    fijarVersionAvisoParaPruebas('2027-01-v4');
    const vista = await obtenerMiFicha(id(CODES.A1));
    expect(vista.ficha!.estado_publicacion).toBe('publicada');
    expect(vista.integrantes.map((i) => i.estado)).toEqual(['desactualizado', 'desactualizado']);
  });

  it('un consentimiento con huella NULL (backend anterior) no es vigente', async () => {
    const idFicha = await fichaDeEquipo();
    await aceptar(id(CODES.A1));
    await aceptar(id(CODES.A2));
    await pool.query(
      `UPDATE consentimientos SET huella_contenido = NULL WHERE id_ficha = $1 AND id_usuario = $2`,
      [idFicha, id(CODES.A2)],
    );
    expect(await estados()).toEqual({ A1: 'aceptado', A2: 'desactualizado' });
  });
});

// ─── Migración 012 ─────────────────────────────────────────────────────────

const MIGRACION = new URL(
  '../../database/migrations/012_consentimiento_por_contenido.sql',
  import.meta.url,
);
const REVERSA = new URL(
  '../../database/rollbacks/012_consentimiento_por_contenido_down.sql',
  import.meta.url,
);

/** El archivo sin su BEGIN/COMMIT, para correrlo dentro de una transacción que se deshace. */
function sinTransaccion(sql: string): string {
  return sql.replace(/^BEGIN;$/m, '').replace(/^COMMIT;$/m, '');
}

describe('Migración 012 y su reversa', () => {
  it('las columnas aceptan NULL / tienen el valor por defecto seguro', async () => {
    const r = await pool.query<{ table_name: string; is_nullable: string; column_default: string }>(
      `SELECT table_name, is_nullable, column_default FROM information_schema.columns
       WHERE (table_name IN ('consentimientos', 'consentimiento_eventos') AND column_name = 'huella_contenido')
          OR (table_name = 'media' AND column_name = 'subida_por_coordinacion')
       ORDER BY table_name`,
    );
    expect(r.rows).toEqual([
      { table_name: 'consentimiento_eventos', is_nullable: 'YES', column_default: null },
      { table_name: 'consentimientos', is_nullable: 'YES', column_default: null },
      { table_name: 'media', is_nullable: 'NO', column_default: 'false' },
    ]);
  });

  it('el backend anterior (INSERT sin las columnas nuevas) sigue funcionando con la 012', async () => {
    const idFicha = await fichaDeEquipo();
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      // Las sentencias tal como las tenía el backend anterior.
      await c.query(
        `INSERT INTO consentimientos (id_usuario, id_ficha, version_texto)
         VALUES ($1, $2, $3)
         ON CONFLICT (id_usuario, id_ficha)
         DO UPDATE SET otorgado_en = now(), revocado_en = NULL, version_texto = EXCLUDED.version_texto`,
        [id(CODES.A1), idFicha, '2026-12-v1'],
      );
      await c.query(
        `INSERT INTO consentimiento_eventos (id_usuario, id_ficha, accion, version_texto)
         VALUES ($1, $2, $3, $4)`,
        [id(CODES.A1), idFicha, 'otorgado', '2026-12-v1'],
      );
      const m = await c.query<{ subida_por_coordinacion: boolean }>(
        `INSERT INTO media
           (url, proveedor_id, tipo, ancho, alto, bytes, texto_alt, credito, id_evento, id_ficha,
            estado, subido_por)
         VALUES ('https://res.cloudinary.com/test/a.png', 'TEST-anterior', 'foto', 1, 1, 1, 'Foto',
                 NULL, NULL, $1, 'pendiente', $2)
         RETURNING subida_por_coordinacion`,
        [idFicha, id(CODES.AD)],
      );
      // Sin la columna cuenta como foto del equipo: el lado seguro.
      expect(m.rows[0].subida_por_coordinacion).toBe(false);
      const h = await c.query<{ huella_contenido: string | null }>(
        `SELECT huella_contenido FROM consentimientos WHERE id_usuario = $1 AND id_ficha = $2`,
        [id(CODES.A1), idFicha],
      );
      expect(h.rows[0].huella_contenido).toBeNull();
    } finally {
      await c.query('ROLLBACK');
      c.release();
    }
  });

  it('la reversa aborta si ya hay huellas guardadas', async () => {
    await fichaDeEquipo();
    await aceptar(id(CODES.A1));
    const guardia = /DO \$\$[\s\S]*?\n\$\$;/.exec(readFileSync(REVERSA, 'utf8'))?.[0];
    expect(guardia).toContain('huella_contenido');
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await expect(c.query(guardia!)).rejects.toThrow(/Hay huellas de contenido/);
    } finally {
      await c.query('ROLLBACK');
      c.release();
    }
  });

  it('la reversa quita las tres columnas y la migración las vuelve a poner (en una transacción que se deshace)', async () => {
    const reversa = sinTransaccion(readFileSync(REVERSA, 'utf8'));
    // Solo los DROP: la guardia ya se probó y aquí podría haber huellas de
    // otras pruebas.
    const drops = reversa.slice(reversa.indexOf('$$;') + 3);
    const columnas = `SELECT count(*)::int AS n FROM information_schema.columns
      WHERE column_name IN ('huella_contenido', 'subida_por_coordinacion')`;
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await c.query(drops);
      expect((await c.query<{ n: number }>(columnas)).rows[0].n).toBe(0);
      await c.query(sinTransaccion(readFileSync(MIGRACION, 'utf8')));
      expect((await c.query<{ n: number }>(columnas)).rows[0].n).toBe(3);
      // Los triggers del historial siguen ahí.
      const t = await c.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM pg_trigger
         WHERE tgrelid = 'consentimiento_eventos'::regclass AND NOT tgisinternal`,
      );
      expect(t.rows[0].n).toBe(2);
    } finally {
      await c.query('ROLLBACK');
      c.release();
    }
  });
});
