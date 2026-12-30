import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import pool, { withTransaction } from '../src/config/db.js';
import { MAX_CUERPO, diaLocal } from '../src/config/notificaciones.js';
import { armarCorreo } from '../src/email/plantillas.js';
import {
  accionCoordinacion,
  aprobarFicha,
  crearHistorico,
  enviarMiFicha,
  fijarVersionAvisoParaPruebas,
  guardarMiFicha,
  quitarConsentimiento,
  rechazarFicha,
} from '../src/services/ficha.service.js';
import { emitirFirma, registrarFoto } from '../src/services/media.service.js';
import {
  acceptAdvisorRequest,
  createAdvisorRequestService,
} from '../src/services/advisorRequest.service.js';
import {
  avisarFichaPublicada,
  escaparLike,
  omitirCorreosDeFichaSuperados,
} from '../src/services/notificacion.service.js';
import { obtenerStorage } from '../src/storage/index.js';
import type { FakeStorageProvider } from '../src/storage/fake.provider.js';
import {
  CODES,
  PNG_1X1,
  aceptar,
  cerrarPool,
  crearProyecto,
  fichaCompleta,
  limpiarDatosDePrueba,
  sembrarUsuarios,
} from './helpers.js';

/**
 * Fase 2: avisos de la vitrina (#7 a #13) y de solicitudes canceladas, y la
 * regla de correos "superados". El envío inmediato se sustituye por un
 * registro para revisar las filas mientras siguen 'pendiente' y comprobar
 * que se programan DESPUÉS del commit; una prueba usa el envío real.
 */

const programados: number[][] = [];
let envioReal = false;
vi.mock('../src/services/correo.service.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/services/correo.service.js')>();
  return {
    ...real,
    programarEnvio: (ids: number[]) => {
      if (envioReal) return real.programarEnvio(ids);
      if (ids.length > 0) programados.push(ids);
    },
  };
});

const fakeStorage = obtenerStorage() as FakeStorageProvider;

let ids: Record<string, number>;
const id = (codigo: string) => ids[codigo];
const admin = () => ({ id: id(CODES.AD), rol: 'admin' as const });
const mentor = () => ({ id: id(CODES.M1), rol: 'mentor' as const });
let adminEmailsOriginal: string | undefined;

interface AvisoFila {
  id: number;
  id_usuario: number;
  tipo: string;
  titulo: string;
  cuerpo: string;
  enlace: string;
  llave: string;
  correo_id: number | null;
  correo_estado: string | null;
  correo_motivo: string | null;
}

/** Avisos de un tipo para usuarios de prueba, con su correo (si tiene). */
async function avisos(tipo: string): Promise<AvisoFila[]> {
  const res = await pool.query<AvisoFila>(
    `SELECT n.id, n.id_usuario, n.tipo, n.titulo, n.cuerpo, n.enlace, n.llave,
            c.id AS correo_id, c.estado AS correo_estado, c.ultimo_error AS correo_motivo
     FROM notificaciones n
     JOIN users u ON u.id = n.id_usuario
     LEFT JOIN correos_salida c ON c.id_notificacion = n.id
     WHERE n.tipo = $1 AND u.codigo_cucei LIKE '99%'
     ORDER BY n.id`,
    [tipo],
  );
  return res.rows;
}

/** Códigos (no ids) de quienes recibieron, ordenados. */
function quienes(filas: AvisoFila[]): string[] {
  const porId = new Map(Object.entries(ids).map(([codigo, i]) => [i, codigo]));
  return filas.map((f) => porId.get(f.id_usuario) ?? `?${f.id_usuario}`).sort();
}

/** Equipo A1 (líder), A2 y A3 con mentor M1 (o sin mentor). */
async function equipo(conMentor = true): Promise<number> {
  return crearProyecto(
    'TEST-Equipo avisos vitrina',
    [CODES.A1, CODES.A2, CODES.A3],
    conMentor ? id(CODES.M1) : null,
  );
}

async function consentimientoDeTodos(): Promise<void> {
  for (const c of [CODES.A1, CODES.A2, CODES.A3]) await aceptar(id(c));
}

/** Ficha completa, con el consentimiento de todos y enviada a revisión. */
async function fichaEnRevision(conMentor = true): Promise<{ idFicha: number; slug: string }> {
  await equipo(conMentor);
  const mia = await guardarMiFicha(id(CODES.A1), await fichaCompleta());
  await consentimientoDeTodos();
  await enviarMiFicha(id(CODES.A1));
  return { idFicha: mia.ficha!.id_ficha, slug: mia.ficha!.slug };
}

async function fichaPublicada(): Promise<{ idFicha: number; slug: string }> {
  const f = await fichaEnRevision();
  await aprobarFicha(f.idFicha, mentor());
  return f;
}

async function estadoDe(idFicha: number): Promise<string> {
  const r = await pool.query<{ estado_publicacion: string }>(
    `SELECT estado_publicacion FROM vitrina_fichas WHERE id_ficha = $1`,
    [idFicha],
  );
  return r.rows[0].estado_publicacion;
}

async function correo(idCorreo: number): Promise<{ estado: string; ultimo_error: string | null }> {
  const r = await pool.query<{ estado: string; ultimo_error: string | null }>(
    `SELECT estado, ultimo_error FROM correos_salida WHERE id = $1`,
    [idCorreo],
  );
  return r.rows[0];
}

/** Fija el reloj (solo Date) en una hora de Guadalajara (UTC-6 todo el año). */
function horaMx(fechaHora: string): void {
  vi.setSystemTime(new Date(`${fechaHora}-06:00`));
}

beforeEach(async () => {
  ({ ids } = await sembrarUsuarios());
  await pool.query(
    `UPDATE users SET email = codigo_cucei || '@prueba.invalid' WHERE codigo_cucei LIKE '99%'`,
  );
  adminEmailsOriginal = process.env.ADMIN_EMAILS;
  process.env.ADMIN_EMAILS = `otra-cuenta@ejemplo.invalid, ${CODES.AD}@prueba.invalid`;
  programados.length = 0;
  envioReal = false;
});

afterEach(() => {
  vi.useRealTimers();
  fijarVersionAvisoParaPruebas(null);
  process.env.ADMIN_EMAILS = adminEmailsOriginal;
});

afterAll(async () => {
  await limpiarDatosDePrueba();
  await cerrarPool();
});

// ─── Fecha de las llaves ───────────────────────────────────────────────────

describe('Día de las llaves con límite diario (America/Mexico_City)', () => {
  it('23:59 y 00:01 de Guadalajara caen en días distintos, aunque en UTC sea el mismo', () => {
    // 21-dic 23:59 en Guadalajara = 22-dic 05:59 UTC.
    expect(diaLocal(new Date('2026-12-22T05:59:00Z'))).toBe('2026-12-21');
    // 22-dic 00:01 en Guadalajara = 22-dic 06:01 UTC (mismo día UTC que el anterior).
    expect(diaLocal(new Date('2026-12-22T06:01:00Z'))).toBe('2026-12-22');
    // 22-dic 20:00 en Guadalajara = 23-dic 02:00 UTC: sigue siendo el 22 aquí.
    expect(diaLocal(new Date('2026-12-23T02:00:00Z'))).toBe('2026-12-22');
  });
});

// ─── #7 consentimiento pendiente ───────────────────────────────────────────

describe('#7 ficha_consentimiento_pendiente', () => {
  it('con la ficha incompleta no hay aviso; al completarla, sí (a quienes no han respondido, sin quien guarda)', async () => {
    await equipo();
    await guardarMiFicha(id(CODES.A1), await fichaCompleta({ resumen: null }));
    expect(await avisos('ficha_consentimiento_pendiente')).toEqual([]);

    await guardarMiFicha(id(CODES.A1), await fichaCompleta());
    const filas = await avisos('ficha_consentimiento_pendiente');
    expect(quienes(filas)).toEqual([CODES.A2, CODES.A3]);
    const [a] = filas;
    expect(a.enlace).toBe('#/mi-vitrina');
    expect(a.cuerpo).toContain('aviso versión 2026-12-v3');
    expect(a.cuerpo).toContain('nombres completos de todos los integrantes, aunque alguien no');
    expect(a.cuerpo).toContain('basta con la mayoría del equipo');
    expect(a.cuerpo.endsWith('…')).toBe(false); // cabe completo en 500
    expect(a.correo_estado).toBe('pendiente');
  });

  it('dos ediciones el mismo día dan un aviso; al día siguiente, otro', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    horaMx('2026-12-21T10:00:00');
    await equipo();
    await guardarMiFicha(id(CODES.A1), await fichaCompleta());
    await guardarMiFicha(id(CODES.A1), await fichaCompleta({ resumen: 'Otro resumen del día.' }));
    expect(await avisos('ficha_consentimiento_pendiente')).toHaveLength(2); // A2 y A3

    horaMx('2026-12-22T09:00:00');
    await guardarMiFicha(id(CODES.A1), await fichaCompleta());
    const filas = await avisos('ficha_consentimiento_pendiente');
    expect(filas).toHaveLength(4);
    expect(quienes(filas)).toEqual([CODES.A2, CODES.A2, CODES.A3, CODES.A3]);
  });

  it('el día cambia a las 00:00 de Guadalajara, no de UTC (23:59 y 00:01)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    horaMx('2026-12-21T23:59:00');
    await equipo();
    await guardarMiFicha(id(CODES.A1), await fichaCompleta());
    horaMx('2026-12-22T00:01:00');
    await guardarMiFicha(id(CODES.A1), await fichaCompleta());
    const llaves = (await avisos('ficha_consentimiento_pendiente'))
      .filter((f) => f.id_usuario === id(CODES.A2))
      .map((f) => f.llave);
    expect(llaves).toHaveLength(2);
    expect(llaves[0]).toContain(':d2026-12-21:');
    expect(llaves[1]).toContain(':d2026-12-22:');
  });

  it('quien revocó no lo recibe; quien aceptó otro contenido u otra versión del aviso, sí (con su texto)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    horaMx('2026-12-21T10:00:00');
    await crearProyecto(
      'TEST-Equipo avisos vitrina',
      [CODES.A1, CODES.A2, CODES.A3, CODES.A4],
      id(CODES.M1),
    );
    await guardarMiFicha(id(CODES.A1), await fichaCompleta({ resumen: null }));
    await aceptar(id(CODES.A2)); // acepta
    await aceptar(id(CODES.A3));
    await quitarConsentimiento(id(CODES.A3)); // revoca
    fijarVersionAvisoParaPruebas('2026-12-v0');
    await aceptar(id(CODES.A4)); // acepta una versión que luego cambia
    fijarVersionAvisoParaPruebas(null);

    await guardarMiFicha(id(CODES.A1), await fichaCompleta());
    // A2 aceptó la ficha sin resumen: completarla cambió el contenido (#36).
    // A3 revocó: no recibe nada. A4 aceptó otra versión del aviso.
    const filas = await avisos('ficha_consentimiento_pendiente');
    expect(quienes(filas)).toEqual([CODES.A2, CODES.A4]);
    const de = (c: string) => filas.find((f) => f.id_usuario === id(c))!;
    expect(de(CODES.A2).titulo).toBe('La ficha cambió desde que la aprobaste');
    expect(de(CODES.A4).titulo).toBe('Cambió el aviso para publicar tu ficha');
  });

  it('aceptar o revocar deja como "superado" su propio #7 pendiente, no el de los demás', async () => {
    await equipo();
    await guardarMiFicha(id(CODES.A1), await fichaCompleta());
    await aceptar(id(CODES.A2));
    await aceptar(id(CODES.A3));
    await quitarConsentimiento(id(CODES.A3));
    const filas = await avisos('ficha_consentimiento_pendiente');
    const de = (c: string) => filas.find((f) => f.id_usuario === id(c))!;
    expect(de(CODES.A2)).toMatchObject({ correo_estado: 'omitido', correo_motivo: 'superado' });
    expect(de(CODES.A3)).toMatchObject({ correo_estado: 'omitido', correo_motivo: 'superado' });
    // El aviso de la app sigue ahí.
    expect(filas).toHaveLength(2);
  });

  it('aceptar no toca el #7 de otra persona', async () => {
    await equipo();
    await guardarMiFicha(id(CODES.A1), await fichaCompleta());
    await aceptar(id(CODES.A2));
    const a3 = (await avisos('ficha_consentimiento_pendiente')).find(
      (f) => f.id_usuario === id(CODES.A3),
    )!;
    expect(a3.correo_estado).toBe('pendiente');
  });

  it('una ficha histórica no genera avisos a integrantes ni mentor', async () => {
    const h = await crearHistorico(
      {
        ...(await fichaCompleta({ nombre: 'TEST-Histórico sin avisos' })),
        historico_con_nombres: false,
      },
      admin(),
    );
    await accionCoordinacion(h.id_ficha, 'retirar', 'Motivo de prueba', admin());
    const r = await pool.query(
      `SELECT 1 FROM notificaciones n JOIN users u ON u.id = n.id_usuario
       WHERE u.codigo_cucei LIKE '99%'`,
    );
    expect(r.rowCount).toBe(0);
  });
});

// ─── #8 en revisión ────────────────────────────────────────────────────────

describe('#8 ficha_en_revision', () => {
  it('avisa solo al mentor asignado, con la llave del id_auditoria', async () => {
    const { idFicha } = await fichaEnRevision();
    const filas = await avisos('ficha_en_revision');
    expect(quienes(filas)).toEqual([CODES.M1]);
    expect(filas[0].enlace).toBe('#/revisiones-vitrina');
    expect(filas[0].llave).toMatch(new RegExp(`^ficha_en_revision:f${idFicha}:a\\d+:u\\d+$`));
    expect(filas[0].correo_estado).toBe('pendiente');
  });

  it('sin mentor no hay aviso y queda en el log (sin datos personales)', async () => {
    const log = vi.spyOn(console, 'log');
    const { idFicha } = await fichaEnRevision(false);
    expect(await avisos('ficha_en_revision')).toEqual([]);
    expect(log.mock.calls.flat().join('\n')).toContain(
      `[aviso] tipo=ficha_en_revision sin_mentor ficha=${idFicha}`,
    );
    log.mockRestore();
  });

  it('rechazada y reenviada genera un segundo #8 (otro evento)', async () => {
    const { idFicha } = await fichaEnRevision();
    await rechazarFicha(idFicha, mentor(), 'Falta el video de la demo.');
    await enviarMiFicha(id(CODES.A1));
    const filas = await avisos('ficha_en_revision');
    expect(quienes(filas)).toEqual([CODES.M1, CODES.M1]);
    expect(new Set(filas.map((f) => f.llave)).size).toBe(2);
  });
});

// ─── #9 publicada ──────────────────────────────────────────────────────────

describe('#9 ficha_publicada', () => {
  it('avisa a los integrantes (no al mentor que aprueba) con el enlace público y cómo quitarla', async () => {
    const { slug } = await fichaPublicada();
    const filas = await avisos('ficha_publicada');
    expect(quienes(filas)).toEqual([CODES.A1, CODES.A2, CODES.A3]);
    expect(filas[0].enlace).toBe(`/vitrina/proyectos/${slug}`);
    expect(filas[0].cuerpo).toContain('nombres completos de todos los integrantes');
    expect(filas[0].cuerpo).toContain('entren a Mi vitrina y retiren aprobaciones');
    expect(filas[0].cuerpo).toContain('cuando se pierde la mayoría');
  });

  it('también si aprueba la coordinación', async () => {
    const { idFicha } = await fichaEnRevision();
    await aprobarFicha(idFicha, admin());
    expect(quienes(await avisos('ficha_publicada'))).toEqual([CODES.A1, CODES.A2, CODES.A3]);
  });

  it('aprobar dos veces no duplica (la segunda es 409)', async () => {
    const { idFicha } = await fichaPublicada();
    await expect(aprobarFicha(idFicha, mentor())).rejects.toMatchObject({ statusCode: 409 });
    expect(await avisos('ficha_publicada')).toHaveLength(3);
  });

  it('los correos se programan después del commit, con los ids de esa transición', async () => {
    const { idFicha } = await fichaEnRevision();
    programados.length = 0;
    await aprobarFicha(idFicha, mentor());
    const correos = (await avisos('ficha_publicada')).map((f) => f.correo_id).sort();
    expect(programados.flat().sort()).toEqual(correos);
  });

  it('con el envío real, el correo sale (proveedor fake) y queda "enviado"', async () => {
    const { idFicha } = await fichaEnRevision();
    envioReal = true;
    await aprobarFicha(idFicha, mentor());
    const { esperarSegundoPlano } = await import('../src/utils/segundoPlano.js');
    await esperarSegundoPlano();
    const estados = (await avisos('ficha_publicada')).map((f) => f.correo_estado);
    expect(estados).toEqual(['enviado', 'enviado', 'enviado']);
  });

  it('un correo apagado queda omitido y el aviso de la app sí aparece', async () => {
    await pool.query(
      `INSERT INTO preferencias_notificacion (id_usuario, tipo, correo) VALUES ($1, 'ficha_publicada', false)`,
      [id(CODES.A2)],
    );
    await fichaPublicada();
    const a2 = (await avisos('ficha_publicada')).find((f) => f.id_usuario === id(CODES.A2))!;
    expect(a2).toMatchObject({ correo_estado: 'omitido', correo_motivo: 'preferencia_apagada' });
    const a1 = (await avisos('ficha_publicada')).find((f) => f.id_usuario === id(CODES.A1))!;
    expect(a1.correo_estado).toBe('pendiente');
  });
});

// ─── #10 cambios ───────────────────────────────────────────────────────────

describe('#10 ficha_cambios', () => {
  it('avisa a los integrantes con el motivo recortado; el HTML del correo lo escapa', async () => {
    const { idFicha } = await fichaEnRevision();
    const motivo = `Falta la demo <script>alert(1)</script>. ${'x'.repeat(900)}`;
    await rechazarFicha(idFicha, mentor(), motivo);
    const filas = await avisos('ficha_cambios');
    expect(quienes(filas)).toEqual([CODES.A1, CODES.A2, CODES.A3]);
    expect(filas[0].cuerpo.length).toBeLessThanOrEqual(500);
    expect(filas[0].cuerpo).toContain('Motivo:\nFalta la demo <script>');
    expect(filas[0].cuerpo.endsWith('…')).toBe(true);
    const { html } = armarCorreo(
      { ...filas[0], tipo: 'ficha_cambios', nombre: 'Ana' },
      'https://siae.ejemplo.invalid',
    );
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  });

  it('también si rechaza la coordinación', async () => {
    const { idFicha } = await fichaEnRevision();
    await rechazarFicha(idFicha, admin(), 'Cambia la foto de portada.');
    expect(quienes(await avisos('ficha_cambios'))).toEqual([CODES.A1, CODES.A2, CODES.A3]);
  });
});

// ─── #11 revocada ──────────────────────────────────────────────────────────

describe('#11 ficha_revocada (se perdió la mayoría)', () => {
  it('si queda la mayoría no hay aviso, ni auditoría, ni cambio de estado', async () => {
    const { idFicha } = await fichaPublicada();
    await quitarConsentimiento(id(CODES.A3));
    expect(await estadoDe(idFicha)).toBe('publicada');
    expect(await avisos('ficha_revocada')).toEqual([]);
    // El #9 pendiente sigue vigente.
    for (const f of await avisos('ficha_publicada')) expect(f.correo_estado).toBe('pendiente');
  });

  it('desde publicada: al resto del equipo y al mentor, solo en la app, sin decir quién', async () => {
    await fichaPublicada();
    await quitarConsentimiento(id(CODES.A3));
    await quitarConsentimiento(id(CODES.A2));
    const filas = await avisos('ficha_revocada');
    expect(quienes(filas)).toEqual([CODES.A1, CODES.A3, CODES.M1]);
    for (const f of filas) {
      expect(f.correo_id).toBeNull();
      expect(`${f.titulo} ${f.cuerpo}`).not.toContain('A2');
      expect(`${f.titulo} ${f.cuerpo}`).not.toContain('TEST-Alumno');
      expect(f.cuerpo).toContain(
        f.id_usuario === id(CODES.M1)
          ? 'ya no tiene la mayoría de aprobaciones'
          : 'Un integrante retiró su aprobación',
      );
      expect(f.cuerpo).toContain('ya no es pública');
    }
    const enlaces = Object.fromEntries(filas.map((f) => [f.id_usuario, f.enlace]));
    expect(enlaces[id(CODES.A1)]).toBe('#/mi-vitrina');
    expect(enlaces[id(CODES.M1)]).toBe('#/revisiones-vitrina');
    expect(filas.find((f) => f.id_usuario === id(CODES.M1))!.cuerpo).toContain(
      'no aparecerá en tus revisiones',
    );
  });

  it('desde en revisión también avisa', async () => {
    await fichaEnRevision();
    await quitarConsentimiento(id(CODES.A2));
    await quitarConsentimiento(id(CODES.A3));
    const filas = await avisos('ficha_revocada');
    expect(quienes(filas)).toEqual([CODES.A1, CODES.A2, CODES.M1]);
    expect(filas[0].cuerpo).toContain('ya no está en revisión');
  });

  it('desde borrador o rechazada no hay aviso (no regresa a borrador)', async () => {
    const { idFicha } = await fichaEnRevision();
    await rechazarFicha(idFicha, mentor(), 'Corrige el resumen.');
    await quitarConsentimiento(id(CODES.A2));
    await quitarConsentimiento(id(CODES.A3));
    expect(await estadoDe(idFicha)).toBe('rechazada');
    expect(await avisos('ficha_revocada')).toEqual([]);
  });
});

// ─── #12 retirada ──────────────────────────────────────────────────────────

describe('#12 ficha_retirada', () => {
  it('la coordinación retira con motivo: avisa a los integrantes con el motivo', async () => {
    const { idFicha } = await fichaPublicada();
    await accionCoordinacion(idFicha, 'retirar', 'Contenido duplicado.', admin());
    const filas = await avisos('ficha_retirada');
    expect(quienes(filas)).toEqual([CODES.A1, CODES.A2, CODES.A3]);
    expect(filas[0].cuerpo).toContain('Motivo:\nContenido duplicado.');
    expect(filas[0].enlace).toBe('#/mi-vitrina');
  });

  it('sin motivo, el cuerpo no menciona motivo', async () => {
    const { idFicha } = await fichaPublicada();
    await accionCoordinacion(idFicha, 'retirar', null, admin());
    const [f] = await avisos('ficha_retirada');
    expect(f.cuerpo).not.toContain('Motivo');
  });
});

// ─── #13 foto por moderar ──────────────────────────────────────────────────

describe('#13 foto_por_moderar', () => {
  async function subir(idFicha: number, idUsuario: number) {
    const firma = await emitirFirma(
      { id_ficha: idFicha, tipo_mime: 'image/png', bytes: PNG_1X1.length },
      idUsuario,
      'alumno',
    );
    fakeStorage.recibirSubida(firma.campos, PNG_1X1);
    return registrarFoto(
      { public_id: firma.public_id, texto_alt: 'Prototipo' },
      idUsuario,
      'alumno',
    );
  }

  it('varias fotos el mismo día: un aviso por administrador, solo en la app; otro día, otro', async () => {
    // La firma de subida vence según now() de Postgres: el reloj falso no
    // puede ir al pasado. "Ahora" y "ahora + 24 h" son días distintos en
    // Guadalajara.
    const ahora = Date.now();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(ahora);
    await equipo();
    const idFicha = (await guardarMiFicha(id(CODES.A1), await fichaCompleta())).ficha!.id_ficha;
    for (let i = 0; i < 3; i++) await subir(idFicha, id(CODES.A2));
    let filas = await avisos('foto_por_moderar');
    expect(quienes(filas)).toEqual([CODES.AD]);
    expect(filas[0]).toMatchObject({ enlace: '#/admin/moderacion', correo_id: null });
    expect(filas[0].llave).toContain(`:d${diaLocal(new Date(ahora))}:`);

    vi.setSystemTime(ahora + 24 * 60 * 60 * 1000);
    await subir(idFicha, id(CODES.A3));
    filas = await avisos('foto_por_moderar');
    expect(quienes(filas)).toEqual([CODES.AD, CODES.AD]);
  });
});

// ─── Solicitudes de asesoría canceladas ────────────────────────────────────

describe('Solicitudes de asesoría canceladas', () => {
  it('avisa (solo app) al otro mentor, omite su #5 pendiente y no duplica el #6 del alumno', async () => {
    const idProyecto = await crearProyecto('TEST-Equipo asesoría', [CODES.A5], null, 'borrador');
    const s1 = await createAdvisorRequestService(
      idProyecto,
      { id_mentor: id(CODES.M1) },
      CODES.A5,
      id(CODES.A5),
    );
    await createAdvisorRequestService(
      idProyecto,
      { id_mentor: id(CODES.M2) },
      CODES.A5,
      id(CODES.A5),
    );
    await acceptAdvisorRequest(s1.id_solicitud, id(CODES.M1));

    const solicitadas = await avisos('asesoria_solicitada');
    const cancelada = solicitadas.filter((f) => f.titulo === 'Solicitud de asesoría cancelada');
    expect(quienes(cancelada)).toEqual([CODES.M2]);
    expect(cancelada[0]).toMatchObject({ correo_id: null, enlace: '#/mentor' });
    expect(cancelada[0].cuerpo).toContain('No tienes que hacer nada');

    const original = solicitadas.filter(
      (f) => f.id_usuario === id(CODES.M2) && f.titulo === 'Nueva solicitud de asesoría',
    );
    expect(original[0]).toMatchObject({ correo_estado: 'omitido', correo_motivo: 'superado' });
    // El #5 del mentor que aceptó no se toca.
    const deM1 = solicitadas.find((f) => f.id_usuario === id(CODES.M1))!;
    expect(deM1.correo_estado).toBe('pendiente');
    // El alumno recibe solo el #6.
    expect(quienes(await avisos('asesoria_respondida'))).toEqual([CODES.A5]);
  });
});

// ─── Correos superados ─────────────────────────────────────────────────────

describe('Correos "superados" (omitido, motivo superado)', () => {
  const unico = async (tipo: string) => {
    const filas = await avisos(tipo);
    return filas;
  };

  it('aprobar: el #8 pendiente del mentor queda superado; el #9 recién creado, pendiente', async () => {
    const { idFicha } = await fichaEnRevision();
    await aprobarFicha(idFicha, mentor());
    expect((await unico('ficha_en_revision'))[0]).toMatchObject({
      correo_estado: 'omitido',
      correo_motivo: 'superado',
    });
    for (const f of await unico('ficha_publicada')) expect(f.correo_estado).toBe('pendiente');
  });

  it('rechazar: el #8 queda superado; el #10 nuevo, pendiente', async () => {
    const { idFicha } = await fichaEnRevision();
    await rechazarFicha(idFicha, mentor(), 'Agrega el repositorio.');
    expect((await unico('ficha_en_revision'))[0].correo_motivo).toBe('superado');
    for (const f of await unico('ficha_cambios')) expect(f.correo_estado).toBe('pendiente');
  });

  it('rechazar, reenviar y aprobar: el #10 anterior queda superado', async () => {
    const { idFicha } = await fichaEnRevision();
    await rechazarFicha(idFicha, mentor(), 'Agrega el repositorio.');
    await enviarMiFicha(id(CODES.A1));
    await aprobarFicha(idFicha, mentor());
    for (const f of await unico('ficha_cambios')) expect(f.correo_motivo).toBe('superado');
  });

  it('perder la mayoría desde publicada: el #9 queda superado', async () => {
    await fichaPublicada();
    await quitarConsentimiento(id(CODES.A3));
    await quitarConsentimiento(id(CODES.A2));
    for (const f of await unico('ficha_publicada')) {
      expect(f).toMatchObject({ correo_estado: 'omitido', correo_motivo: 'superado' });
    }
  });

  it('retirar por la coordinación: el #9 queda superado y el #12 nuevo, pendiente', async () => {
    const { idFicha } = await fichaPublicada();
    await accionCoordinacion(idFicha, 'retirar', null, admin());
    for (const f of await unico('ficha_publicada')) expect(f.correo_motivo).toBe('superado');
    for (const f of await unico('ficha_retirada')) expect(f.correo_estado).toBe('pendiente');
  });

  it('un correo ya en "enviando" no cambia; los avisos de la app no se tocan', async () => {
    const { idFicha } = await fichaEnRevision();
    const [r] = await unico('ficha_en_revision');
    await pool.query(
      `UPDATE correos_salida SET estado = 'enviando', tomado_en = now() WHERE id = $1`,
      [r.correo_id],
    );
    await aprobarFicha(idFicha, mentor());
    expect(await correo(r.correo_id!)).toMatchObject({ estado: 'enviando' });
    expect(await unico('ficha_en_revision')).toHaveLength(1);
  });

  it('la ficha 1 no afecta a la 12, y "_" no actúa como comodín', async () => {
    const u = id(CODES.A1);
    const crear = async (llave: string) => {
      const n = await pool.query<{ id: number }>(
        `INSERT INTO notificaciones (id_usuario, tipo, titulo, cuerpo, enlace, llave)
         VALUES ($1, 'ficha_publicada', 'TEST', 'TEST', '#/mi-vitrina', $2) RETURNING id`,
        [u, llave],
      );
      const c = await pool.query<{ id: number }>(
        `INSERT INTO correos_salida (id_notificacion, id_usuario) VALUES ($1, $2) RETURNING id`,
        [n.rows[0].id, u],
      );
      return c.rows[0].id;
    };
    const f1 = await crear(`ficha_publicada:f1:a900000001:u${u}`);
    const f12 = await crear(`ficha_publicada:f12:a900000002:u${u}`);
    const f1Otro = await crear(`fichaXpublicada:f1:a900000003:u${u}`);
    const f1Enviando = await crear(`ficha_en_revision:f1:a900000004:u${u}`);
    await pool.query(
      `UPDATE correos_salida SET estado = 'enviando', tomado_en = now() WHERE id = $1`,
      [f1Enviando],
    );

    const n = await withTransaction((client) => omitirCorreosDeFichaSuperados(client, 1));
    expect(n).toBe(1);
    expect(await correo(f1)).toMatchObject({ estado: 'omitido', ultimo_error: 'superado' });
    expect(await correo(f12)).toMatchObject({ estado: 'pendiente' });
    expect(await correo(f1Otro)).toMatchObject({ estado: 'pendiente' });
    expect(await correo(f1Enviando)).toMatchObject({ estado: 'enviando' });
    expect(escaparLike('a_b%c\\d')).toBe('a\\_b\\%c\\\\d');
  });
});

// ─── Transacciones y concurrencia ──────────────────────────────────────────

describe('Transacciones', () => {
  it('un ROLLBACK no deja aviso ni correo (ni marca superados)', async () => {
    const { idFicha, slug } = await fichaEnRevision();
    const [r] = await avisos('ficha_en_revision');
    await expect(
      withTransaction(async (client) => {
        const creados = await avisarFichaPublicada(client, {
          ficha: { id_ficha: idFicha, id_proyecto: null, nombre: 'x', slug },
          id_auditoria: 999999999,
          actor: id(CODES.M1),
        });
        expect(creados).toEqual([]); // histórica: nadie
        const ficha = await pool.query(
          `SELECT id_proyecto FROM vitrina_fichas WHERE id_ficha = $1`,
          [idFicha],
        );
        await avisarFichaPublicada(client, {
          ficha: { id_ficha: idFicha, id_proyecto: ficha.rows[0].id_proyecto, nombre: 'x', slug },
          id_auditoria: 999999999,
          actor: id(CODES.M1),
        });
        throw new Error('TEST rollback');
      }),
    ).rejects.toThrow('TEST rollback');
    expect(await avisos('ficha_publicada')).toEqual([]);
    expect(await correo(r.correo_id!)).toMatchObject({ estado: 'pendiente' });
  });

  it('una transición inválida (409) no deja aviso', async () => {
    await equipo();
    await guardarMiFicha(id(CODES.A1), await fichaCompleta());
    await expect(enviarMiFicha(id(CODES.A1))).rejects.toMatchObject({ statusCode: 409 });
    expect(await avisos('ficha_en_revision')).toEqual([]);
  });

  it('aprobar y perder la mayoría al mismo tiempo: los avisos no contradicen el estado final', async () => {
    for (let vuelta = 0; vuelta < 4; vuelta++) {
      ({ ids } = await sembrarUsuarios());
      await pool.query(
        `UPDATE users SET email = codigo_cucei || '@prueba.invalid' WHERE codigo_cucei LIKE '99%'`,
      );
      const { idFicha } = await fichaEnRevision();
      await quitarConsentimiento(id(CODES.A3)); // quedan 2 de 3: justo la mayoría
      const [ap, rv] = await Promise.allSettled([
        aprobarFicha(idFicha, mentor()),
        quitarConsentimiento(id(CODES.A2)),
      ]);
      expect(rv.status).toBe('fulfilled');
      const final = await estadoDe(idFicha);
      expect(final).toBe('borrador'); // la revocación siempre gana al final
      const publicada = await avisos('ficha_publicada');
      const revocada = await avisos('ficha_revocada');
      expect(revocada.length).toBeGreaterThan(0);
      if (ap.status === 'fulfilled') {
        // Aprobó primero: el #11 es posterior y los correos del #9 ya no salen.
        expect(publicada).toHaveLength(3);
        expect(Math.min(...revocada.map((r) => r.id))).toBeGreaterThan(
          Math.max(...publicada.map((p) => p.id)),
        );
        for (const p of publicada) expect(p.correo_estado).toBe('omitido');
      } else {
        // Revocó primero: aprobar falla (sin mayoría) y no hay #9.
        expect(publicada).toEqual([]);
      }
    }
  });
});

// ─── Plantillas de los 5 correos nuevos ────────────────────────────────────

describe('Plantillas de los correos de la vitrina', () => {
  it('asunto, HTML y texto de #7, #8, #9, #10 y #12 (captura)', async () => {
    const { idFicha } = await fichaEnRevision();
    await rechazarFicha(idFicha, mentor(), 'Agrega capturas de la aplicación funcionando.');
    await enviarMiFicha(id(CODES.A1));
    await aprobarFicha(idFicha, mentor());
    await accionCoordinacion(idFicha, 'retirar', 'Se publicará después del evento.', admin());

    for (const tipo of [
      'ficha_consentimiento_pendiente',
      'ficha_en_revision',
      'ficha_publicada',
      'ficha_cambios',
      'ficha_retirada',
    ] as const) {
      const [f] = await avisos(tipo);
      const armado = armarCorreo(
        { tipo, titulo: f.titulo, cuerpo: f.cuerpo, enlace: f.enlace, nombre: 'Ana López' },
        'https://siae.ejemplo.invalid',
      );
      expect(armado.asunto).toMatchSnapshot(`${tipo} asunto`);
      expect(armado.texto).toMatchSnapshot(`${tipo} texto`);
      expect(armado.html).toMatchSnapshot(`${tipo} html`);
      // Sin correos ni códigos de alumno en lo que ve el destinatario.
      for (const texto of [armado.asunto, armado.texto]) {
        expect(texto).not.toMatch(/@prueba\.invalid|99000\d{4}/);
      }
    }
  });
});

// ─── #36: consentimiento por contenido ─────────────────────────────────────

describe('#7 con el consentimiento por contenido (#36)', () => {
  const de = (filas: AvisoFila[], c: string) => filas.filter((f) => f.id_usuario === id(c));

  it('9:00 aviso, 10:00 acepta, 11:00 otro cambio: vuelve a avisarle el mismo día', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    horaMx('2026-12-21T09:00:00');
    await equipo();
    await guardarMiFicha(id(CODES.A1), await fichaCompleta());
    expect(de(await avisos('ficha_consentimiento_pendiente'), CODES.A2)).toHaveLength(1);

    horaMx('2026-12-21T10:00:00');
    await aceptar(id(CODES.A2));

    horaMx('2026-12-21T11:00:00');
    await guardarMiFicha(id(CODES.A1), await fichaCompleta({ resumen: 'Cambio de las 11.' }));
    let filas = de(await avisos('ficha_consentimiento_pendiente'), CODES.A2);
    expect(filas).toHaveLength(2);
    expect(filas[1].titulo).toBe('La ficha cambió desde que la aprobaste');
    expect(filas[1].llave).toMatch(/:d2026-12-21:c\d+:u\d+$/);
    // El de las 9:00 quedó superado al aceptar; el nuevo sale.
    expect(filas[0].correo_motivo).toBe('superado');
    expect(filas[1].correo_estado).toBe('pendiente');

    // Otra edición sin que responda: no hay un tercero ese día.
    horaMx('2026-12-21T12:00:00');
    await guardarMiFicha(id(CODES.A1), await fichaCompleta({ resumen: 'Cambio de las 12.' }));
    filas = de(await avisos('ficha_consentimiento_pendiente'), CODES.A2);
    expect(filas).toHaveLength(2);
  });

  it('dos ediciones seguidas sin respuesta dan un solo aviso', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    horaMx('2026-12-21T09:00:00');
    await equipo();
    await guardarMiFicha(id(CODES.A1), await fichaCompleta());
    await aceptar(id(CODES.A2));
    await guardarMiFicha(id(CODES.A1), await fichaCompleta({ problema: 'Primera edición.' }));
    await guardarMiFicha(id(CODES.A1), await fichaCompleta({ problema: 'Segunda edición.' }));
    const filas = await avisos('ficha_consentimiento_pendiente');
    expect(de(filas, CODES.A3)).toHaveLength(1); // nunca respondió
    expect(de(filas, CODES.A2)).toHaveLength(2); // 1 antes de aceptar + 1 por el cambio
  });

  it('una foto nueva del equipo lo dispara (no a quien la sube); con la ficha incompleta, no', async () => {
    const subir = async (idFicha: number, idUsuario: number) => {
      const firma = await emitirFirma(
        { id_ficha: idFicha, tipo_mime: 'image/png', bytes: PNG_1X1.length },
        idUsuario,
        'alumno',
      );
      fakeStorage.recibirSubida(firma.campos, PNG_1X1);
      return registrarFoto(
        { public_id: firma.public_id, texto_alt: 'Prototipo' },
        idUsuario,
        'alumno',
      );
    };
    await equipo();
    const incompleta = await guardarMiFicha(id(CODES.A1), await fichaCompleta({ ciclo: null }));
    await aceptar(id(CODES.A1));
    await subir(incompleta.ficha!.id_ficha, id(CODES.A2));
    expect(await avisos('ficha_consentimiento_pendiente')).toHaveLength(0);

    const completa = await guardarMiFicha(id(CODES.A1), await fichaCompleta());
    await consentimientoDeTodos();
    const antes = (await avisos('ficha_consentimiento_pendiente')).length;
    await subir(completa.ficha!.id_ficha, id(CODES.A2));
    const nuevos = (await avisos('ficha_consentimiento_pendiente')).slice(antes);
    expect(quienes(nuevos)).toEqual([CODES.A1, CODES.A3]);
    for (const f of nuevos) expect(f.titulo).toBe('La ficha cambió desde que la aprobaste');
    // Sus correos se programan después del commit de la foto.
    expect(programados.flat()).toEqual(expect.arrayContaining(nuevos.map((f) => f.correo_id)));
  });

  it('con un nombre de 200 caracteres, los tres textos caben en 500 y nunca se corta qué se publica', async () => {
    const nombre = `TEST-${'Sistema integral de monitoreo '.repeat(7)}`.slice(0, 200);
    expect(nombre).toHaveLength(200);
    await equipo();
    await guardarMiFicha(id(CODES.A1), await fichaCompleta({ nombre }));
    await aceptar(id(CODES.A2));
    fijarVersionAvisoParaPruebas('2026-12-v0');
    await aceptar(id(CODES.A3)); // aceptó otra versión del aviso
    fijarVersionAvisoParaPruebas(null);
    await guardarMiFicha(id(CODES.A1), await fichaCompleta({ nombre, resumen: 'Otro resumen.' }));

    const filas = await avisos('ficha_consentimiento_pendiente');
    const titulos = new Set(filas.map((f) => f.titulo));
    expect(titulos).toEqual(
      new Set([
        'Tu equipo espera tu respuesta sobre su ficha',
        'La ficha cambió desde que la aprobaste',
        'Cambió el aviso para publicar tu ficha',
      ]),
    );
    const frase =
      'mostrará los nombres completos de todos los integrantes, aunque alguien no la apruebe; ' +
      'basta con la mayoría del equipo. No se publica tu correo ni tu código de alumno. Si el ' +
      'contenido cambia, se aprueba otra vez.';
    for (const f of filas) {
      expect(f.cuerpo.length).toBeLessThanOrEqual(MAX_CUERPO);
      expect(f.cuerpo).toContain(frase);
      expect(f.cuerpo).toContain('2026-12-v3');
      expect(f.cuerpo).toContain('…»'); // el nombre sí se recortó
    }
  });

  it('enviar a revisión deja superados los #10 pendientes de esa ficha', async () => {
    const { idFicha } = await fichaEnRevision();
    await rechazarFicha(idFicha, mentor(), 'Agrega el repositorio.');
    for (const f of await avisos('ficha_cambios')) expect(f.correo_estado).toBe('pendiente');
    await enviarMiFicha(id(CODES.A1));
    const cambios = await avisos('ficha_cambios');
    expect(cambios.length).toBeGreaterThan(0);
    for (const f of cambios) expect(f.correo_motivo).toBe('superado');
    // El #8 nuevo del mentor sí sale.
    const enRevision = await avisos('ficha_en_revision');
    expect(enRevision[enRevision.length - 1].correo_estado).toBe('pendiente');
  });

  it('retirar la ficha (coordinación) deja superados los #7 pendientes, también al retomarla', async () => {
    await equipo();
    const mia = await guardarMiFicha(id(CODES.A1), await fichaCompleta());
    for (const f of await avisos('ficha_consentimiento_pendiente')) {
      expect(f.correo_estado).toBe('pendiente');
    }
    await accionCoordinacion(mia.ficha!.id_ficha, 'retirar', null, admin());
    for (const f of await avisos('ficha_consentimiento_pendiente')) {
      expect(f.correo_motivo).toBe('superado');
    }

    // Retomada (vuelve a borrador) con otro resumen: #7 nuevos; se retira otra vez.
    // Mañana, no una fecha fija: el primer guardado usa el reloj real y el #7
    // tiene límite diario, así que debe ser otro día se corra cuando se corra.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 24 * 60 * 60 * 1000);
    await guardarMiFicha(id(CODES.A1), await fichaCompleta({ resumen: 'Retomada.' }));
    const pendientes = (await avisos('ficha_consentimiento_pendiente')).filter(
      (f) => f.correo_estado === 'pendiente',
    );
    expect(pendientes.length).toBeGreaterThan(0);
    vi.useRealTimers();
    await accionCoordinacion(mia.ficha!.id_ficha, 'retirar', null, admin());
    for (const f of await avisos('ficha_consentimiento_pendiente')) {
      expect(f.correo_motivo).toBe('superado');
    }
  });
});
