// La ficha se publica con la aprobación de la MAYORÍA del equipo: límites con
// 1 a 5 integrantes, retiros que la conservan o la pierden, integrantes nuevos,
// concurrencia (nunca queda publicada sin mayoría) y arranque sin la sal de IPs.
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import request from 'supertest';
import app from '../src/app.js';
import pool from '../src/config/db.js';
import { mayoriaNecesaria, resumirAprobacion } from '../src/services/aprobacionEquipo.service.js';
import {
  accionCoordinacion,
  aprobarFicha,
  enviarMiFicha,
  fijarVersionAvisoParaPruebas,
  guardarMiFicha,
  obtenerMiFicha,
  quitarConsentimiento,
} from '../src/services/ficha.service.js';
import { obtenerFichaPublica } from '../src/services/fichaPublica.service.js';
import { acceptTeamRequest } from '../src/services/teamRequest.service.js';
import { historialDe } from '../src/models/vitrinaAuditoria.model.js';
import {
  CODES,
  aceptar,
  auth,
  cerrarPool,
  crearProyecto,
  fichaCompleta,
  limpiarDatosDePrueba,
  sembrarUsuarios,
  tokenFor,
} from './helpers.js';

const ALUMNOS = [CODES.A1, CODES.A2, CODES.A3, CODES.A4, CODES.A5];

let ids: Record<string, number>;
const id = (codigo: string) => ids[codigo];
const mentor = () => ({ id: id(CODES.M1), rol: 'mentor' as const });
const admin = () => ({ id: id(CODES.AD), rol: 'admin' as const });
const token = (codigo: string) => tokenFor(id(codigo), codigo, 'alumno');

beforeEach(async () => {
  ({ ids } = await sembrarUsuarios());
});

afterEach(() => {
  fijarVersionAvisoParaPruebas(null);
  vi.unstubAllEnvs();
});

afterAll(async () => {
  await limpiarDatosDePrueba();
  await cerrarPool();
});

// ─── Utilidades ────────────────────────────────────────────────────────────

/** Equipo de n con ficha completa y las primeras `aprueban` aprobaciones. */
async function borradorCon(n: number, aprueban: number): Promise<number> {
  await crearProyecto('TEST-Equipo mayoría', ALUMNOS.slice(0, n), id(CODES.M1));
  const mia = await guardarMiFicha(id(CODES.A1), await fichaCompleta());
  for (const c of ALUMNOS.slice(0, aprueban)) await aceptar(id(c));
  return mia.ficha!.id_ficha;
}

async function enRevisionCon(n: number, aprueban: number): Promise<number> {
  const idFicha = await borradorCon(n, aprueban);
  await enviarMiFicha(id(CODES.A1));
  return idFicha;
}

async function publicadaCon(n: number, aprueban: number): Promise<number> {
  const idFicha = await enRevisionCon(n, aprueban);
  await aprobarFicha(idFicha, mentor());
  return idFicha;
}

async function estadoDe(idFicha: number): Promise<string> {
  const r = await pool.query<{ estado_publicacion: string }>(
    `SELECT estado_publicacion FROM vitrina_fichas WHERE id_ficha = $1`,
    [idFicha],
  );
  return r.rows[0].estado_publicacion;
}

const aprobacion = async () => (await obtenerMiFicha(id(CODES.A1))).aprobacion;

/** La regla que nunca se rompe: publicada o en revisión implica mayoría. */
async function asegurarInvariante(idFicha: number): Promise<string> {
  const estado = await estadoDe(idFicha);
  if (estado === 'publicada' || estado === 'en_revision') {
    expect((await aprobacion()).suficiente).toBe(true);
  }
  return estado;
}

/** Cuerpos del aviso de un tipo para una persona. */
async function avisosDe(
  tipo: string,
  codigo: string,
): Promise<{ titulo: string; cuerpo: string }[]> {
  const r = await pool.query<{ titulo: string; cuerpo: string }>(
    `SELECT titulo, cuerpo FROM notificaciones WHERE tipo = $1 AND id_usuario = $2 ORDER BY id`,
    [tipo, id(codigo)],
  );
  return r.rows;
}

/** Invitación o solicitud pendiente, insertada directo. Devuelve su id. */
async function peticion(tipo: 'invitacion' | 'solicitud', nuevo: string): Promise<number> {
  const [emisor, receptor] = tipo === 'invitacion' ? [CODES.A1, nuevo] : [nuevo, CODES.A1];
  const r = await pool.query<{ id_solicitud: number }>(
    `INSERT INTO team_requests (id_proyecto, codigo_alumno_emisor, codigo_alumno_receptor, tipo)
     SELECT id_proyecto, $1, $2, $3 FROM project_members WHERE codigo_alumno = $4
     RETURNING id_solicitud`,
    [emisor, receptor, tipo, CODES.A1],
  );
  return r.rows[0].id_solicitud;
}

// ─── La regla ──────────────────────────────────────────────────────────────

describe('Mayoría: más de la mitad del equipo', () => {
  it.each([
    [1, 1],
    [2, 2],
    [3, 2],
    [4, 3],
    [5, 3],
  ])('con %i integrantes se necesitan %i', async (n, necesarias) => {
    expect(mayoriaNecesaria(n)).toBe(necesarias);
    const con = (k: number) =>
      resumirAprobacion(Array.from({ length: n }, (_, i) => ({ vigente: i < k })));
    expect(con(necesarias).suficiente).toBe(true);
    expect(con(necesarias - 1).suficiente).toBe(false);

    // Una menos del límite: no se envía. Justo en el límite: se envía y se publica.
    const idFicha = await borradorCon(n, necesarias - 1);
    await expect(enviarMiFicha(id(CODES.A1))).rejects.toMatchObject({
      statusCode: 409,
      code: 'CONSENTIMIENTO_INCOMPLETO',
      datos: {
        aprobacion: { aprobadas: necesarias - 1, integrantes: n, necesarias, suficiente: false },
      },
    });
    expect(await estadoDe(idFicha)).toBe('borrador');
    await aceptar(id(ALUMNOS[necesarias - 1]));
    await enviarMiFicha(id(CODES.A1));
    await aprobarFicha(idFicha, mentor());
    expect(await estadoDe(idFicha)).toBe('publicada');
  });

  it('un equipo sin integrantes nunca tiene mayoría', () => {
    expect(resumirAprobacion([]).suficiente).toBe(false);
  });

  it('la página pública muestra a todos, también a quien no aprobó', async () => {
    const idFicha = await publicadaCon(3, 2);
    const slug = (await obtenerMiFicha(id(CODES.A1))).ficha!.slug;
    expect((await obtenerFichaPublica(slug)).integrantes).toEqual([
      'TEST-Alumno A1',
      'TEST-Alumno A2',
      'TEST-Alumno A3',
    ]);
    expect(await estadoDe(idFicha)).toBe('publicada');
  });

  it('editar deja el conteo en cero: hay que aprobar la versión nueva', async () => {
    await borradorCon(3, 3);
    expect(await aprobacion()).toMatchObject({ aprobadas: 3, suficiente: true });
    await guardarMiFicha(id(CODES.A1), await fichaCompleta({ resumen: 'Resumen nuevo.' }));
    expect(await aprobacion()).toMatchObject({ aprobadas: 0, suficiente: false });
    await expect(enviarMiFicha(id(CODES.A1))).rejects.toMatchObject({
      code: 'CONSENTIMIENTO_INCOMPLETO',
    });
  });

  it('las aprobaciones con el aviso 2026-12-v2 no cuentan, ni para enviar ni para publicar', async () => {
    fijarVersionAvisoParaPruebas('2026-12-v2');
    const idFicha = await enRevisionCon(3, 3);
    fijarVersionAvisoParaPruebas(null);
    expect((await obtenerMiFicha(id(CODES.A1))).aviso.version).toBe('2026-12-v3');
    expect(await aprobacion()).toMatchObject({ aprobadas: 0, suficiente: false });
    await expect(aprobarFicha(idFicha, mentor())).rejects.toMatchObject({
      code: 'CONSENTIMIENTO_INCOMPLETO',
    });
    await aceptar(id(CODES.A1));
    await aceptar(id(CODES.A2));
    await aprobarFicha(idFicha, mentor());
    expect(await estadoDe(idFicha)).toBe('publicada');
  });

  it('una publicada con aprobaciones v2 sigue publicada, pero un solo retiro la baja', async () => {
    fijarVersionAvisoParaPruebas('2026-12-v2');
    const idFicha = await publicadaCon(3, 3);
    fijarVersionAvisoParaPruebas(null);
    const vista = await obtenerMiFicha(id(CODES.A1));
    expect(vista.ficha!.estado_publicacion).toBe('publicada');
    expect(vista.retirar_regresa_a_borrador).toBe(true);
    await quitarConsentimiento(id(CODES.A1));
    expect(await estadoDe(idFicha)).toBe('borrador');
  });
});

describe('El aviso v3', () => {
  it('dice que basta la mayoría, que aparecen todos los nombres y a quién acudir', async () => {
    await borradorCon(1, 0);
    const { aviso } = await obtenerMiFicha(id(CODES.A1));
    expect(aviso.version).toBe('2026-12-v3');
    expect(aviso.texto).toMatch(/mayoría/);
    expect(
      aviso.texto
        .trim()
        .endsWith(
          'Para pedir que se quite una foto, o si tienes dudas sobre tu nombre, acude a la coordinación de proyectos modulares.',
        ),
    ).toBe(true);
  });
});

// ─── Retirar la aprobación ─────────────────────────────────────────────────

describe('Retirar la aprobación', () => {
  it('conserva la mayoría: sigue publicada, sin auditoría ni avisos; al perderla vuelve a borrador', async () => {
    const idFicha = await publicadaCon(3, 3);
    const antes = await historialDe('ficha', idFicha);
    expect((await obtenerMiFicha(id(CODES.A1))).retirar_regresa_a_borrador).toBe(false);

    await quitarConsentimiento(id(CODES.A1));
    expect(await estadoDe(idFicha)).toBe('publicada');
    expect(await historialDe('ficha', idFicha)).toEqual(antes);
    expect(await avisosDe('ficha_revocada', CODES.A2)).toEqual([]);

    // Quien ya retiró no la baja de nuevo; el siguiente que aprueba, sí.
    expect((await obtenerMiFicha(id(CODES.A1))).retirar_regresa_a_borrador).toBe(false);
    expect((await obtenerMiFicha(id(CODES.A2))).retirar_regresa_a_borrador).toBe(true);
    await quitarConsentimiento(id(CODES.A2));
    expect(await estadoDe(idFicha)).toBe('borrador');
    const [aviso] = await avisosDe('ficha_revocada', CODES.A1);
    expect(aviso.cuerpo).toContain('se necesitan 2 de 3 aprobaciones');
  });

  it('en borrador, retirar nunca avisa que la baja', async () => {
    await borradorCon(2, 2);
    expect((await obtenerMiFicha(id(CODES.A1))).retirar_regresa_a_borrador).toBe(false);
  });

  it('dos personas retiran a la vez: una sola transición y nunca queda publicada sin mayoría', async () => {
    for (let ronda = 0; ronda < 4; ronda++) {
      ({ ids } = await sembrarUsuarios());
      const idFicha = await publicadaCon(3, 3);
      await Promise.all([quitarConsentimiento(id(CODES.A1)), quitarConsentimiento(id(CODES.A2))]);
      expect(await estadoDe(idFicha)).toBe('borrador');
      const aBorrador = (await historialDe('ficha', idFicha)).filter(
        (h) => h.estado_anterior === 'publicada' && h.estado_nuevo === 'borrador',
      );
      expect(aBorrador).toHaveLength(1);
    }
  });

  it('retirar mientras el mentor aprueba: sin mayoría nunca queda publicada', async () => {
    for (let ronda = 0; ronda < 5; ronda++) {
      ({ ids } = await sembrarUsuarios());
      const idFicha = await enRevisionCon(3, 2);
      const [ap, re] = await Promise.allSettled([
        aprobarFicha(idFicha, mentor()),
        quitarConsentimiento(id(CODES.A2)),
      ]);
      expect(re.status).toBe('fulfilled');
      if (ap.status === 'rejected') expect(ap.reason).toMatchObject({ statusCode: 409 });
      expect(await estadoDe(idFicha)).toBe('borrador');
    }
  });

  it('retirar mientras el mentor aprueba, si queda la mayoría: se publica', async () => {
    const idFicha = await enRevisionCon(3, 3);
    await Promise.all([aprobarFicha(idFicha, mentor()), quitarConsentimiento(id(CODES.A3))]);
    expect(await estadoDe(idFicha)).toBe('publicada');
    expect((await aprobacion()).aprobadas).toBe(2);
  });
});

// ─── Integrantes nuevos ────────────────────────────────────────────────────

describe('Alguien se une al equipo', () => {
  it('con la ficha publicada, aceptar la invitación pide confirmar y no cambia nada sin ella', async () => {
    const idFicha = await publicadaCon(2, 2);
    const inv = await peticion('invitacion', CODES.A3);
    const aceptarHttp = (cuerpo: object) =>
      request(app)
        .post(`/api/team-requests/${inv}/accept`)
        .set(...auth(token(CODES.A3)))
        .send(cuerpo);

    const sin = await aceptarHttp({});
    expect(sin.status).toBe(409);
    expect(sin.body.code).toBe('CONFIRMAR_NOMBRE_EN_FICHA');
    expect(sin.body.error).toContain('ya tiene una ficha pública');
    expect(sin.body.error).toContain('tu nombre completo aparecerá en ella');
    expect((await aprobacion()).integrantes).toBe(2);

    expect((await aceptarHttp({ confirma_nombre_en_ficha: true })).status).toBe(200);
    // 2 de 3 sigue siendo mayoría: continúa publicada, con el nombre nuevo.
    expect(await estadoDe(idFicha)).toBe('publicada');
    const slug = (await obtenerMiFicha(id(CODES.A1))).ficha!.slug;
    expect((await obtenerFichaPublica(slug)).integrantes).toContain('TEST-Alumno A3');
    const [aviso] = await avisosDe('ficha_consentimiento_pendiente', CODES.A3);
    expect(aviso.titulo).toBe('Tu nombre aparece en la ficha de tu equipo');
    // Ya está publicada: el cierre va en presente, no "Será pública".
    expect(aviso.cuerpo).toContain('ya es pública');
    expect(aviso.cuerpo).toContain(
      'La ficha muestra los nombres completos de todos los integrantes, aunque alguien no la ' +
        'apruebe; basta con la mayoría del equipo. No se publica tu correo ni tu código de ' +
        'alumno. Si el contenido cambia, se aprueba otra vez.',
    );
    expect(aviso.cuerpo).not.toContain('Será pública');
    expect(await avisosDe('ficha_revocada', CODES.A1)).toEqual([]);
  });

  it('si con el equipo nuevo se pierde la mayoría, vuelve a borrador y avisa (menos a quien entra)', async () => {
    const idFicha = await publicadaCon(3, 2);
    await acceptTeamRequest(await peticion('invitacion', CODES.A4), CODES.A4, true);
    expect(await estadoDe(idFicha)).toBe('borrador');
    expect(await aprobacion()).toEqual({
      aprobadas: 2,
      integrantes: 4,
      necesarias: 3,
      suficiente: false,
    });
    for (const c of [CODES.A1, CODES.A2, CODES.A3]) {
      const [a] = await avisosDe('ficha_revocada', c);
      expect(a.cuerpo).toContain('Cambió el número de integrantes');
      expect(a.cuerpo).toContain('se necesitan 3 de 4');
    }
    expect(await avisosDe('ficha_revocada', CODES.A4)).toEqual([]);
    const [aviso] = await avisosDe('ficha_consentimiento_pendiente', CODES.A4);
    expect(aviso.titulo).toBe('Tu equipo espera tu respuesta sobre su ficha');
    expect(aviso.cuerpo).toContain('Será pública y mostrará');
  });

  it('quien pide unirse también confirma antes, con la ficha en revisión', async () => {
    const idFicha = await enRevisionCon(2, 2);
    const { id_proyecto } = (
      await pool.query<{ id_proyecto: number }>(
        `SELECT id_proyecto FROM vitrina_fichas WHERE id_ficha = $1`,
        [idFicha],
      )
    ).rows[0];
    const pedir = (extra: object) =>
      request(app)
        .post(`/api/projects/${id_proyecto}/team-requests`)
        .set(...auth(token(CODES.A3)))
        .send({ tipo: 'solicitud', ...extra });

    const sin = await pedir({});
    expect(sin.status).toBe(409);
    expect(sin.body.code).toBe('CONFIRMAR_NOMBRE_EN_FICHA');
    expect(sin.body.error).toContain('en revisión');
    const con = await pedir({ confirma_nombre_en_ficha: true });
    expect(con.status).toBe(201);
    // Quien acepta la solicitud es del equipo: no tiene nada que confirmar.
    await acceptTeamRequest(con.body.id_solicitud, CODES.A1);
    expect(await estadoDe(idFicha)).toBe('en_revision'); // 2 de 3
  });

  it('con la ficha en borrador o retirada no pide confirmar', async () => {
    const idFicha = await borradorCon(1, 0);
    await acceptTeamRequest(await peticion('invitacion', CODES.A2), CODES.A2);
    await accionCoordinacion(idFicha, 'retirar', null, admin());
    await acceptTeamRequest(await peticion('invitacion', CODES.A3), CODES.A3);
    expect((await aprobacion()).integrantes).toBe(3);
  });

  // 2 de 3 y entra el cuarto: pasa a 2 de 4 y pierde la mayoría.
  it('aceptar a un integrante mientras el mentor aprueba: sin interbloqueo ni publicada sin mayoría', async () => {
    for (let ronda = 0; ronda < 6; ronda++) {
      ({ ids } = await sembrarUsuarios());
      const idFicha = await enRevisionCon(3, 2);
      const inv = await peticion('invitacion', CODES.A4);
      const tareas = [
        () => acceptTeamRequest(inv, CODES.A4, true),
        () => aprobarFicha(idFicha, mentor()),
      ];
      // Alterna quién sale primero para cubrir los dos órdenes.
      const pares = ronda % 2 ? tareas : [...tareas].reverse();
      const r = await Promise.allSettled(pares.map((t) => t()));
      const [union, ap] = ronda % 2 ? r : [...r].reverse();
      expect(union).toMatchObject({ status: 'fulfilled' });
      if (ap.status === 'rejected') {
        expect(ap.reason).toMatchObject({ statusCode: 409 }); // no 40P01
      }
      expect(await asegurarInvariante(idFicha)).toBe('borrador');
    }
  });

  it('aceptar a un integrante mientras alguien retira su aprobación: sin interbloqueo y sin mayoría vuelve a borrador', async () => {
    for (let ronda = 0; ronda < 6; ronda++) {
      ({ ids } = await sembrarUsuarios());
      const idFicha = await publicadaCon(3, 3); // 3/3 → 2/4: solo juntos la pierden
      const inv = await peticion('invitacion', CODES.A4);
      const tareas = [
        () => acceptTeamRequest(inv, CODES.A4, true),
        () => quitarConsentimiento(id(CODES.A2)).then(() => undefined),
      ];
      const r = await Promise.allSettled(
        (ronda % 2 ? tareas : [...tareas].reverse()).map((t) => t()),
      );
      expect(r.map((x) => x.status)).toEqual(['fulfilled', 'fulfilled']);
      expect(await asegurarInvariante(idFicha)).toBe('borrador');
      expect(await aprobacion()).toMatchObject({ aprobadas: 2, integrantes: 4 });
      const aBorrador = (await historialDe('ficha', idFicha)).filter(
        (h) => h.estado_anterior === 'publicada',
      );
      expect(aBorrador).toHaveLength(1);
    }
  });
});

// ─── Arranque ──────────────────────────────────────────────────────────────

describe('Arranque en producción', () => {
  it('no necesita RETIRO_IP_SALT', async () => {
    // Vacía y no ausente: así dotenv no la repone desde un .env local viejo.
    vi.stubEnv('RETIRO_IP_SALT', '');
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('JWT_SECRET', 'Kq3vZ8mR1pT6wY0aB4cD7eF2gH5jL9nX');
    vi.stubEnv('CORS_ORIGINS', 'https://siae.ejemplo.invalid');
    vi.stubEnv('STORAGE_PROVIDER', 'cloudinary');
    vi.stubEnv('CLOUDINARY_CLOUD_NAME', 'prueba');
    vi.stubEnv('CLOUDINARY_API_KEY', 'prueba');
    vi.stubEnv('CLOUDINARY_API_SECRET', 'prueba');
    vi.resetModules();
    const { default: appProduccion } = await import('../src/app.js');
    const res = await request(appProduccion).get('/health');
    expect(res.status).toBe(200);
    const { default: otroPool } = await import('../src/config/db.js');
    await otroPool.end();
  });
});
