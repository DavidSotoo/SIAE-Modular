import { readFileSync } from 'node:fs';
import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach } from 'vitest';
import pool from '../src/config/db.js';
import {
  accionCoordinacion,
  aprobarFicha,
  asignarAgenda,
  crearHistorico,
  darConsentimiento,
  enviarMiFicha,
  fijarVersionAvisoParaPruebas,
  guardarMiFicha,
  historialConsentimientosCoordinacion,
  listarRevisiones,
  obtenerMiFicha,
  quitarConsentimiento,
  rechazarFicha,
  retirarMiFicha,
  type EntradaFicha,
} from '../src/services/ficha.service.js';
import {
  buscarFichas,
  fichasDestacadas,
  obtenerFichaPublica,
} from '../src/services/fichaPublica.service.js';
import {
  crearEvento,
  obtenerEventoPublico,
  publicarEvento,
} from '../src/services/evento.service.js';
import { emitirFirma, moderarFoto, registrarFoto } from '../src/services/media.service.js';
import { TRANSICIONES_FICHA } from '../src/services/vitrinaEstados.service.js';
import { historialDe } from '../src/models/vitrinaAuditoria.model.js';
import { obtenerStorage } from '../src/storage/index.js';
import { FakeStorageProvider } from '../src/storage/fake.provider.js';
import { CODES, PNG_1X1, cerrarPool, limpiarDatosDePrueba, sembrarUsuarios } from './helpers.js';

const fake = obtenerStorage() as FakeStorageProvider;

let ids: Record<string, number>;
let idAdmin: number;
let idM1: number;
let idM2: number;
const admin = () => ({ id: idAdmin, rol: 'admin' as const });
const mentor1 = () => ({ id: idM1, rol: 'mentor' as const });
const mentor2 = () => ({ id: idM2, rol: 'mentor' as const });

/** Proyecto de prueba con integrantes (el primero es líder) y mentor. */
async function crearProyecto(
  titulo: string,
  codigos: string[],
  idMentor: number | null,
  estado = 'registrado',
): Promise<number> {
  const p = await pool.query<{ id_proyecto: number }>(
    `INSERT INTO projects (titulo, descripcion, estado_actual, id_mentor)
     VALUES ($1, 'Proyecto de prueba de la vitrina.', $2, $3) RETURNING id_proyecto`,
    [titulo, estado, idMentor],
  );
  const id = p.rows[0].id_proyecto;
  for (const [i, codigo] of codigos.entries()) {
    await pool.query(
      `INSERT INTO project_members (id_proyecto, codigo_alumno, es_lider) VALUES ($1, $2, $3)`,
      [id, codigo, i === 0],
    );
  }
  if (estado === 'registrado') {
    await pool.query(`INSERT INTO folios (codigo_folio, id_proyecto) VALUES ($1, $2)`, [
      `TEST-${id}`,
      id,
    ]);
  }
  return id;
}

async function idDeSkill(nombre: string): Promise<number> {
  const r = await pool.query<{ id_skill: number }>(
    `INSERT INTO skills (nombre, tipo) VALUES ($1, 'hard')
     ON CONFLICT (nombre) DO UPDATE SET nombre = EXCLUDED.nombre RETURNING id_skill`,
    [nombre],
  );
  return r.rows[0].id_skill;
}

async function idDeArea(): Promise<number> {
  const r = await pool.query<{ id_area: number }>(
    `INSERT INTO areas_interes (nombre) VALUES ('Desarrollo Tecnológico')
     ON CONFLICT (nombre) DO UPDATE SET nombre = EXCLUDED.nombre RETURNING id_area`,
  );
  return r.rows[0].id_area;
}

async function fichaCompleta(parcial: Partial<EntradaFicha> = {}): Promise<EntradaFicha> {
  return {
    nombre: 'TEST-Sistema de gestión de inventarios',
    resumen: 'Inventario en tiempo real para laboratorios del CUCEI.',
    problema: 'Los laboratorios pierden material por no saber qué hay ni dónde.',
    solucion: 'Una aplicación web con lector de códigos y alertas de faltantes.',
    id_area: await idDeArea(),
    ciclo: '2026B',
    repo_url: 'https://github.com/ejemplo/inventarios',
    tecnologias: [await idDeSkill('TypeScript')],
    ...parcial,
  };
}

/** Equipo A1 + A2 con mentor M1 y la ficha en revisión, lista para aprobar. */
async function fichaEnRevision(): Promise<number> {
  await crearProyecto('TEST-Proyecto ficha', [CODES.A1, CODES.A2], idM1);
  const mia = await guardarMiFicha(ids[CODES.A1], await fichaCompleta());
  await darConsentimiento(ids[CODES.A1]);
  await darConsentimiento(ids[CODES.A2]);
  await enviarMiFicha(ids[CODES.A1]);
  return mia.ficha!.id_ficha;
}

async function fichaPublicada(): Promise<{ id: number; slug: string }> {
  const id = await fichaEnRevision();
  const r = await aprobarFicha(id, mentor1());
  return { id, slug: r.slug };
}

async function estadoDe(idFicha: number): Promise<string> {
  const r = await pool.query<{ estado_publicacion: string }>(
    `SELECT estado_publicacion FROM vitrina_fichas WHERE id_ficha = $1`,
    [idFicha],
  );
  return r.rows[0].estado_publicacion;
}

beforeAll(async () => {
  ({ ids } = await sembrarUsuarios());
  idAdmin = ids[CODES.AD];
  idM1 = ids[CODES.M1];
  idM2 = ids[CODES.M2];
});

beforeEach(async () => {
  ({ ids } = await sembrarUsuarios());
  idAdmin = ids[CODES.AD];
  idM1 = ids[CODES.M1];
  idM2 = ids[CODES.M2];
});

afterEach(() => fijarVersionAvisoParaPruebas(null));

afterAll(async () => {
  await limpiarDatosDePrueba();
  await cerrarPool();
});

describe('Máquina de estados de la ficha', () => {
  it('retirada solo regresa a borrador (equipo) o a publicada (histórico)', () => {
    expect(TRANSICIONES_FICHA.retirada).toEqual(['borrador', 'publicada']);
    expect(TRANSICIONES_FICHA.borrador).not.toContain('publicada');
  });
});

describe('Crear y editar la ficha', () => {
  it('un proyecto que no está Registrado no puede tener ficha', async () => {
    await crearProyecto('TEST-Proyecto validado', [CODES.A1], idM1, 'validado');
    await expect(guardarMiFicha(ids[CODES.A1], await fichaCompleta())).rejects.toMatchObject({
      statusCode: 409,
      code: 'PROYECTO_NO_REGISTRADO',
    });
    const mia = await obtenerMiFicha(ids[CODES.A1]);
    expect(mia.proyecto.puede_tener_ficha).toBe(false);
    expect(mia.ficha).toBeNull();
  });

  it('crea la ficha en borrador, con el folio de la coordinación y auditoría', async () => {
    const idProyecto = await crearProyecto('TEST-Proyecto ficha', [CODES.A1, CODES.A2], idM1);
    const mia = await guardarMiFicha(ids[CODES.A1], await fichaCompleta());
    expect(mia.ficha).toMatchObject({
      estado_publicacion: 'borrador',
      slug: 'test-sistema-de-gestion-de-inventarios',
    });
    expect(mia.proyecto.folio).toBe(`TEST-${idProyecto}`);
    const historial = await historialDe('ficha', mia.ficha!.id_ficha);
    expect(historial[0]).toMatchObject({ estado_anterior: null, estado_nuevo: 'borrador' });
  });

  it('valida enlaces https, ciclo y tecnologías', async () => {
    await crearProyecto('TEST-Proyecto ficha', [CODES.A1], idM1);
    await expect(
      guardarMiFicha(ids[CODES.A1], await fichaCompleta({ demo_url: 'http://inseguro.com' })),
    ).rejects.toMatchObject({ code: 'ENLACE_INVALIDO' });
    await expect(
      guardarMiFicha(ids[CODES.A1], await fichaCompleta({ repo_url: 'javascript:alert(1)' })),
    ).rejects.toMatchObject({ code: 'ENLACE_INVALIDO' });
    await expect(
      guardarMiFicha(ids[CODES.A1], await fichaCompleta({ ciclo: '2026C' })),
    ).rejects.toMatchObject({ code: 'CICLO_INVALIDO' });
    await expect(
      guardarMiFicha(ids[CODES.A1], await fichaCompleta({ tecnologias: [999999999] })),
    ).rejects.toMatchObject({ code: 'TECNOLOGIA_INVALIDA' });
  });

  it('el equipo solo edita en borrador o rechazada', async () => {
    const id = await fichaEnRevision();
    await expect(
      guardarMiFicha(ids[CODES.A2], await fichaCompleta({ resumen: 'Cambio' })),
    ).rejects.toMatchObject({ statusCode: 409, code: 'FICHA_NO_EDITABLE' });
    await rechazarFicha(id, mentor1(), 'Falta explicar la solución');
    const mia = await guardarMiFicha(ids[CODES.A2], await fichaCompleta({ resumen: 'Mejorado' }));
    expect(mia.ficha).toMatchObject({ estado_publicacion: 'rechazada', resumen: 'Mejorado' });
  });

  it('el slug se congela al publicarse', async () => {
    const { id, slug } = await fichaPublicada();
    await quitarConsentimiento(ids[CODES.A2]);
    const mia = await guardarMiFicha(
      ids[CODES.A1],
      await fichaCompleta({ nombre: 'TEST-Otro nombre totalmente distinto' }),
    );
    expect(mia.ficha!.id_ficha).toBe(id);
    expect(mia.ficha!.slug).toBe(slug);
    expect(mia.ficha!.slug_congelado).toBe(true);
  });
});

describe('Consentimiento y envío a revisión', () => {
  it('no se puede enviar sin el consentimiento de todo el equipo; responde quién falta', async () => {
    await crearProyecto('TEST-Proyecto ficha', [CODES.A1, CODES.A2, CODES.A3], idM1);
    await guardarMiFicha(ids[CODES.A1], await fichaCompleta());
    await darConsentimiento(ids[CODES.A1]);
    const err = await enviarMiFicha(ids[CODES.A1]).catch((e: unknown) => e);
    expect(err).toMatchObject({
      statusCode: 409,
      code: 'CONSENTIMIENTO_INCOMPLETO',
      datos: { faltan: ['TEST-Alumno A2', 'TEST-Alumno A3'] },
    });
    // Solo nombres: ni correos ni ids.
    expect(JSON.stringify((err as { datos: unknown }).datos)).not.toMatch(/@|\d{9}/);
  });

  it('no se puede enviar una ficha incompleta', async () => {
    await crearProyecto('TEST-Proyecto ficha', [CODES.A1], idM1);
    await guardarMiFicha(ids[CODES.A1], { nombre: 'TEST-Solo nombre' });
    await darConsentimiento(ids[CODES.A1]);
    await expect(enviarMiFicha(ids[CODES.A1])).rejects.toMatchObject({
      code: 'FICHA_INCOMPLETA',
    });
  });

  it('con todo el equipo de acuerdo pasa a en_revision y lo ve solo su mentor', async () => {
    const id = await fichaEnRevision();
    expect(await estadoDe(id)).toBe('en_revision');
    expect((await listarRevisiones(mentor1())).map((f) => f.id_ficha)).toContain(id);
    expect((await listarRevisiones(mentor2())).map((f) => f.id_ficha)).not.toContain(id);
    expect((await listarRevisiones(admin())).map((f) => f.id_ficha)).toContain(id);
  });

  it('un integrante que entra después también tiene que consentir', async () => {
    const id = await fichaEnRevision();
    await pool.query(
      `INSERT INTO project_members (id_proyecto, codigo_alumno)
       SELECT id_proyecto, $1 FROM vitrina_fichas WHERE id_ficha = $2`,
      [CODES.A3, id],
    );
    await expect(aprobarFicha(id, mentor1())).rejects.toMatchObject({
      code: 'CONSENTIMIENTO_INCOMPLETO',
      datos: { faltan: ['TEST-Alumno A3'] },
    });
  });
});

describe('Aprobación y rechazo', () => {
  it('solo el mentor asignado o la coordinación aprueban', async () => {
    const id = await fichaEnRevision();
    await expect(aprobarFicha(id, mentor2())).rejects.toMatchObject({ statusCode: 403 });
    await expect(aprobarFicha(id, { id: ids[CODES.A1], rol: 'alumno' })).rejects.toMatchObject({
      statusCode: 403,
    });
    expect(await estadoDe(id)).toBe('en_revision');

    await aprobarFicha(id, mentor1());
    expect(await estadoDe(id)).toBe('publicada');
    const historial = await historialDe('ficha', id);
    expect(historial[0]).toMatchObject({
      estado_anterior: 'en_revision',
      estado_nuevo: 'publicada',
      id_usuario_accion: idM1,
    });
  });

  it('la coordinación también puede aprobar', async () => {
    const id = await fichaEnRevision();
    await aprobarFicha(id, admin());
    expect(await estadoDe(id)).toBe('publicada');
  });

  it('rechazar sin motivo falla; con motivo queda rechazada y el equipo lo ve', async () => {
    const id = await fichaEnRevision();
    await expect(rechazarFicha(id, mentor1(), '   ')).rejects.toMatchObject({
      statusCode: 400,
      code: 'MOTIVO_REQUERIDO',
    });
    await expect(rechazarFicha(id, mentor1(), null)).rejects.toMatchObject({
      code: 'MOTIVO_REQUERIDO',
    });
    await rechazarFicha(id, mentor1(), 'El resumen no explica el impacto');
    const mia = await obtenerMiFicha(ids[CODES.A1]);
    expect(mia.ficha).toMatchObject({
      estado_publicacion: 'rechazada',
      motivo_rechazo: 'El resumen no explica el impacto',
    });
    // Se puede volver a enviar después de corregir.
    await enviarMiFicha(ids[CODES.A1]);
    expect(await estadoDe(id)).toBe('en_revision');
  });
});

describe('Revocar el consentimiento', () => {
  it('con la ficha publicada la regresa a borrador y deja de ser pública', async () => {
    const { id, slug } = await fichaPublicada();
    await expect(obtenerFichaPublica(slug)).resolves.toMatchObject({ slug });

    await quitarConsentimiento(ids[CODES.A2]);
    expect(await estadoDe(id)).toBe('borrador');
    await expect(obtenerFichaPublica(slug)).rejects.toMatchObject({ statusCode: 404 });
    const historial = await historialDe('ficha', id);
    expect(historial[0]).toMatchObject({
      estado_anterior: 'publicada',
      estado_nuevo: 'borrador',
      id_usuario_accion: ids[CODES.A2],
    });
  });

  it('con la ficha en revisión también la regresa a borrador', async () => {
    const id = await fichaEnRevision();
    await quitarConsentimiento(ids[CODES.A1]);
    expect(await estadoDe(id)).toBe('borrador');
  });

  it('concurrencia: revocar y aprobar a la vez nunca deja publicada una ficha sin consentimiento', async () => {
    for (let ronda = 0; ronda < 5; ronda++) {
      ({ ids } = await sembrarUsuarios());
      idM1 = ids[CODES.M1];
      const id = await fichaEnRevision();

      const [aprobar, revocar] = await Promise.allSettled([
        aprobarFicha(id, mentor1()),
        quitarConsentimiento(ids[CODES.A2]),
      ]);
      // La revocación siempre se aplica; la aprobación puede ganar antes
      // (y luego se deshace) o llegar tarde y fallar con 409.
      expect(revocar.status).toBe('fulfilled');
      if (aprobar.status === 'rejected') {
        expect(aprobar.reason).toMatchObject({ statusCode: 409 });
      }
      expect(await estadoDe(id)).toBe('borrador');
      const c = await pool.query<{ revocado_en: Date | null }>(
        `SELECT revocado_en FROM consentimientos WHERE id_ficha = $1 AND id_usuario = $2`,
        [id, ids[CODES.A2]],
      );
      expect(c.rows[0].revocado_en).not.toBeNull();
    }
  });

  it('dos revocaciones simultáneas dejan una sola transición en la auditoría', async () => {
    const { id } = await fichaPublicada();
    await Promise.all([quitarConsentimiento(ids[CODES.A1]), quitarConsentimiento(ids[CODES.A2])]);
    const aBorrador = (await historialDe('ficha', id)).filter(
      (h) => h.estado_nuevo === 'borrador' && h.estado_anterior === 'publicada',
    );
    expect(aBorrador).toHaveLength(1);
  });
});

describe('Versión del aviso de consentimiento', () => {
  it('si cambia, lo publicado sigue publicado pero se bloquean nuevos envíos y aprobaciones', async () => {
    const { id: publicada, slug } = await fichaPublicada();

    // Segundo equipo en revisión con la versión anterior.
    await crearProyecto('TEST-Segundo equipo', [CODES.A3, CODES.A4], idM1);
    await guardarMiFicha(ids[CODES.A3], await fichaCompleta({ nombre: 'TEST-Segunda ficha' }));
    await darConsentimiento(ids[CODES.A3]);
    await darConsentimiento(ids[CODES.A4]);
    const mia = await enviarMiFicha(ids[CODES.A3]);
    const enRevision = mia.ficha!.id_ficha;

    fijarVersionAvisoParaPruebas('2027-01-v2');

    expect(await estadoDe(publicada)).toBe('publicada');
    await expect(obtenerFichaPublica(slug)).resolves.toMatchObject({ slug });
    await expect(aprobarFicha(enRevision, mentor1())).rejects.toMatchObject({
      code: 'CONSENTIMIENTO_INCOMPLETO',
    });

    // Un tercer equipo con consentimientos viejos no puede enviar.
    await crearProyecto('TEST-Tercer equipo', [CODES.A5], idM1);
    fijarVersionAvisoParaPruebas(null);
    await guardarMiFicha(ids[CODES.A5], await fichaCompleta({ nombre: 'TEST-Tercera ficha' }));
    await darConsentimiento(ids[CODES.A5]);
    fijarVersionAvisoParaPruebas('2027-01-v2');
    await expect(enviarMiFicha(ids[CODES.A5])).rejects.toMatchObject({
      code: 'CONSENTIMIENTO_INCOMPLETO',
    });

    // Al volver a aceptar la versión nueva, todo sigue.
    await darConsentimiento(ids[CODES.A3]);
    await darConsentimiento(ids[CODES.A4]);
    await aprobarFicha(enRevision, mentor1());
    expect(await estadoDe(enRevision)).toBe('publicada');
    const otra = await obtenerMiFicha(ids[CODES.A5]);
    expect(otra.aviso.version).toBe('2027-01-v2');
    expect(otra.integrantes[0].vigente).toBe(false);
  });
});

// ─── Historial de consentimientos (consentimiento_eventos) ─────────────────

interface EventoBD {
  id_usuario: number;
  accion: string;
  version_texto: string;
}

async function eventosDe(idFicha: number): Promise<EventoBD[]> {
  const r = await pool.query<EventoBD>(
    `SELECT id_usuario, accion::text AS accion, version_texto
     FROM consentimiento_eventos WHERE id_ficha = $1 ORDER BY creado_en, id`,
    [idFicha],
  );
  return r.rows;
}

/** Ficha en borrador del equipo A1 + A2 (sin consentimientos). */
async function fichaEnBorrador(): Promise<number> {
  await crearProyecto('TEST-Proyecto historial', [CODES.A1, CODES.A2], idM1);
  const mia = await guardarMiFicha(ids[CODES.A1], await fichaCompleta());
  return mia.ficha!.id_ficha;
}

/**
 * Hace fallar al COMMIT cualquier cambio a consentimientos del usuario dado:
 * un trigger de restricción DIFERIDO revisa al final de la transacción, cuando
 * el evento del historial ya se insertó. Si el evento viviera en otra
 * transacción, sobreviviría; en la misma, el ROLLBACK se lo lleva.
 */
async function conConsentimientosQueFallanAlCommit(
  idUsuario: number,
  fn: () => Promise<unknown>,
): Promise<unknown> {
  await pool.query(`
    CREATE FUNCTION test_falla_consentimientos() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.id_usuario = ${Number(idUsuario)} THEN
        RAISE EXCEPTION 'TEST: falla forzada al actualizar consentimientos';
      END IF;
      RETURN NULL;
    END $$`);
  await pool.query(`
    CREATE CONSTRAINT TRIGGER test_falla_consentimientos
    AFTER INSERT OR UPDATE ON consentimientos
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION test_falla_consentimientos()`);
  try {
    return await fn().then(
      () => null,
      (e: unknown) => e,
    );
  } finally {
    await pool.query(`DROP TRIGGER test_falla_consentimientos ON consentimientos`);
    await pool.query(`DROP FUNCTION test_falla_consentimientos()`);
  }
}

describe('Historial de consentimientos', () => {
  it('otorgar, revocar y otorgar dejan 3 eventos en orden y una sola fila vigente', async () => {
    const id = await fichaEnBorrador();
    const a1 = ids[CODES.A1];
    await darConsentimiento(a1);
    await quitarConsentimiento(a1);
    await darConsentimiento(a1);

    const eventos = await eventosDe(id);
    expect(eventos).toEqual([
      { id_usuario: a1, accion: 'otorgado', version_texto: '2026-12-v1' },
      { id_usuario: a1, accion: 'revocado', version_texto: '2026-12-v1' },
      { id_usuario: a1, accion: 'otorgado', version_texto: '2026-12-v1' },
    ]);
    const vigente = await pool.query<{ revocado_en: Date | null }>(
      `SELECT revocado_en FROM consentimientos WHERE id_ficha = $1 AND id_usuario = $2`,
      [id, a1],
    );
    expect(vigente.rows).toHaveLength(1);
    expect(vigente.rows[0].revocado_en).toBeNull();
  });

  it('el evento de revocación guarda la versión que se revocó, no la vigente', async () => {
    const id = await fichaEnBorrador();
    await darConsentimiento(ids[CODES.A1]);
    fijarVersionAvisoParaPruebas('2027-01-v2');
    await quitarConsentimiento(ids[CODES.A1]);
    expect((await eventosDe(id)).map((e) => [e.accion, e.version_texto])).toEqual([
      ['otorgado', '2026-12-v1'],
      ['revocado', '2026-12-v1'],
    ]);
  });

  it('UPDATE, DELETE y TRUNCATE directos sobre consentimiento_eventos fallan', async () => {
    const id = await fichaEnBorrador();
    await darConsentimiento(ids[CODES.A1]);
    const mensaje = /consentimiento_eventos es solo de inserción/;
    const sentencias = [
      `UPDATE consentimiento_eventos SET accion = 'revocado' WHERE id_ficha = ${id}`,
      `DELETE FROM consentimiento_eventos WHERE id_ficha = ${id}`,
      `TRUNCATE consentimiento_eventos`,
    ];
    // Cada intento va en su transacción con ROLLBACK: si el trigger faltara,
    // la prueba fallaría sin borrar nada.
    const client = await pool.connect();
    try {
      for (const sql of sentencias) {
        await client.query('BEGIN');
        await expect(client.query(sql)).rejects.toThrow(mensaje);
        await client.query('ROLLBACK');
      }
    } finally {
      client.release();
    }
    expect(await eventosDe(id)).toHaveLength(1);
  });

  it('si falla la actualización de consentimientos no queda evento huérfano', async () => {
    const id = await fichaEnBorrador();
    const a1 = ids[CODES.A1];
    const error = await conConsentimientosQueFallanAlCommit(a1, () => darConsentimiento(a1));
    expect(String(error)).toMatch(/falla forzada/);
    expect(await eventosDe(id)).toEqual([]);
    const c = await pool.query(`SELECT 1 FROM consentimientos WHERE id_ficha = $1`, [id]);
    expect(c.rowCount).toBe(0);
  });

  it('la revocación que regresa la ficha a borrador deja el evento y la auditoría', async () => {
    const { id } = await fichaPublicada();
    await quitarConsentimiento(ids[CODES.A2]);

    expect(await estadoDe(id)).toBe('borrador');
    expect((await eventosDe(id)).at(-1)).toMatchObject({
      id_usuario: ids[CODES.A2],
      accion: 'revocado',
    });
    expect((await historialDe('ficha', id))[0]).toMatchObject({
      estado_anterior: 'publicada',
      estado_nuevo: 'borrador',
      id_usuario_accion: ids[CODES.A2],
    });
  });

  it('si esa revocación falla, no queda ni evento, ni auditoría, ni cambio de estado', async () => {
    const { id } = await fichaPublicada();
    const antes = { eventos: await eventosDe(id), auditoria: await historialDe('ficha', id) };
    const error = await conConsentimientosQueFallanAlCommit(ids[CODES.A2], () =>
      quitarConsentimiento(ids[CODES.A2]),
    );
    expect(String(error)).toMatch(/falla forzada/);
    expect(await estadoDe(id)).toBe('publicada');
    expect(await eventosDe(id)).toEqual(antes.eventos);
    expect(await historialDe('ficha', id)).toEqual(antes.auditoria);
  });

  it('la coordinación ve el historial con nombres, también de quien ya no es integrante', async () => {
    const id = await fichaEnBorrador();
    await darConsentimiento(ids[CODES.A1]);
    await darConsentimiento(ids[CODES.A2]);
    await quitarConsentimiento(ids[CODES.A2]);
    // A2 deja el equipo: su historia se queda.
    await pool.query(`DELETE FROM project_members WHERE codigo_alumno = $1`, [CODES.A2]);

    const historial = await historialConsentimientosCoordinacion(id);
    expect(historial.map((h) => [h.nombre, h.accion])).toEqual([
      ['TEST-Alumno A1', 'otorgado'],
      ['TEST-Alumno A2', 'otorgado'],
      ['TEST-Alumno A2', 'revocado'],
    ]);
    for (const h of historial) {
      expect(Object.keys(h).sort()).toEqual(
        ['accion', 'creado_en', 'id', 'nombre', 'version_texto'].sort(),
      );
    }
    await expect(historialConsentimientosCoordinacion(999999999)).rejects.toMatchObject({
      statusCode: 404,
    });
  });

  it('la reversa de la 010 aborta si hay eventos en el historial', async () => {
    const id = await fichaEnBorrador();
    await darConsentimiento(ids[CODES.A1]);
    expect(await eventosDe(id)).toHaveLength(1);

    // Solo se corre el bloque de comprobaciones de la reversa (el DO del
    // principio), dentro de una transacción que se deshace: nunca los DROP.
    const reversa = readFileSync(
      new URL('../../database/rollbacks/010_vitrina_fichas_down.sql', import.meta.url),
      'utf8',
    );
    const guardia = /DO \$\$[\s\S]*?\n\$\$;/.exec(reversa)?.[0];
    expect(guardia).toContain('consentimiento_eventos');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await expect(client.query(guardia!)).rejects.toThrow(/Hay filas en consentimiento_eventos/);
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
  });
});

describe('Retiro', () => {
  it('el equipo puede retirar su ficha y retomarla como borrador', async () => {
    const { id, slug } = await fichaPublicada();
    await retirarMiFicha(ids[CODES.A1], 'Ya no queremos mostrarla');
    expect(await estadoDe(id)).toBe('retirada');
    await expect(obtenerFichaPublica(slug)).rejects.toMatchObject({ statusCode: 404 });
    await guardarMiFicha(ids[CODES.A1], await fichaCompleta());
    expect(await estadoDe(id)).toBe('borrador');
  });

  it('la coordinación puede retirar cualquier ficha', async () => {
    const { id } = await fichaPublicada();
    await accionCoordinacion(id, 'retirar', 'Contenido inapropiado', admin());
    expect(await estadoDe(id)).toBe('retirada');
  });
});

describe('Históricos', () => {
  it('un histórico sin consentimiento no muestra nombres', async () => {
    const h = await crearHistorico(
      {
        ...(await fichaCompleta({ nombre: 'TEST-Histórico robot seguidor' })),
        ciclo: '2019A',
        integrantes_texto: 'Persona Uno\nPersona Dos',
        mentor_texto: 'Mentora Histórica',
        historico_con_nombres: false,
      },
      admin(),
    );
    expect(h.estado_publicacion).toBe('publicada');
    const pub = await obtenerFichaPublica(h.slug);
    expect(pub.integrantes).toEqual([]);
    expect(pub.mentor).toBeNull();
    expect(pub.folio).toBeNull();
    expect(JSON.stringify(pub)).not.toMatch(/Persona Uno|Mentora Histórica/);
    // Tampoco se encuentra buscando por el mentor oculto.
    const r = await buscarFichas({ mentor: 'Mentora' });
    expect(r.fichas.map((f) => f.slug)).not.toContain(h.slug);
  });

  it('un histórico con nombres los muestra', async () => {
    const h = await crearHistorico(
      {
        ...(await fichaCompleta({ nombre: 'TEST-Histórico con nombres' })),
        integrantes_texto: 'Persona Uno, Persona Dos',
        mentor_texto: 'Mentora Histórica',
        historico_con_nombres: true,
      },
      admin(),
    );
    const pub = await obtenerFichaPublica(h.slug);
    expect(pub.integrantes).toEqual(['Persona Uno', 'Persona Dos']);
    expect(pub.mentor).toBe('Mentora Histórica');
  });

  it('un histórico no pasa por revisión', async () => {
    const h = await crearHistorico(
      { ...(await fichaCompleta({ nombre: 'TEST-Histórico' })), historico_con_nombres: false },
      admin(),
    );
    await expect(aprobarFicha(h.id_ficha, admin())).rejects.toMatchObject({
      code: 'FICHA_HISTORICA',
    });
  });
});

describe('Búsqueda pública', () => {
  it('encuentra "gestion" cuando el texto dice "gestión" (sin acentos ni mayúsculas)', async () => {
    const { slug } = await fichaPublicada();
    for (const q of ['gestion', 'GESTIÓN', 'inventario']) {
      const r = await buscarFichas({ q });
      expect(r.fichas.map((f) => f.slug)).toContain(slug);
    }
  });

  it('no encuentra fichas sin publicar', async () => {
    await fichaEnRevision();
    const r = await buscarFichas({ q: 'gestion' });
    expect(r.fichas.filter((f) => f.nombre.startsWith('TEST-'))).toHaveLength(0);
  });

  it('combina filtros: ciclo, área, tecnología, mentor y destacados', async () => {
    const { id, slug } = await fichaPublicada();
    const area = await idDeArea();
    const ts = await idDeSkill('TypeScript');
    const r = await buscarFichas({ ciclo: '2026B', area, tecnologia: ts, mentor: 'mentor m1' });
    expect(r.fichas.map((f) => f.slug)).toContain(slug);
    expect((await buscarFichas({ ciclo: '2019A', q: 'gestion' })).total).toBe(0);
    expect((await buscarFichas({ mentor: 'TEST-Mentor M2', q: 'gestion' })).total).toBe(0);

    expect((await buscarFichas({ destacados: true, q: 'gestion' })).total).toBe(0);
    await accionCoordinacion(id, 'destacar', 'Ganó la feria', admin());
    expect((await buscarFichas({ destacados: true, q: 'gestion' })).total).toBe(1);
    expect((await fichasDestacadas()).map((f) => f.slug)).toContain(slug);
  });

  it('pagina de 12 en 12', async () => {
    for (let i = 0; i < 13; i++) {
      await crearHistorico(
        {
          ...(await fichaCompleta({ nombre: `TEST-Paginado ${i} zorzal` })),
          historico_con_nombres: false,
        },
        admin(),
      );
    }
    const p1 = await buscarFichas({ q: 'zorzal' });
    const p2 = await buscarFichas({ q: 'zorzal', page: 2 });
    expect(p1).toMatchObject({ total: 13, total_paginas: 2, por_pagina: 12 });
    expect(p1.fichas).toHaveLength(12);
    expect(p2.fichas).toHaveLength(1);
  });
});

describe('Agenda de eventos', () => {
  it('solo admite fichas publicadas y la agenda pública solo muestra publicadas', async () => {
    const { id, slug } = await fichaPublicada();
    const inicio = new Date(Date.now() + 5 * 24 * 3600 * 1000);
    const ev = await crearEvento(
      {
        titulo: 'TEST-Feria de modulares',
        tipo: 'feria',
        ciclo: '2026B',
        inicio: inicio.toISOString(),
        fin: new Date(inicio.getTime() + 3600 * 1000).toISOString(),
      },
      idAdmin,
    );
    await publicarEvento(ev.id_evento, idAdmin);

    await crearProyecto('TEST-Equipo borrador', [CODES.A3], idM1);
    const borrador = await guardarMiFicha(
      ids[CODES.A3],
      await fichaCompleta({ nombre: 'TEST-En borrador' }),
    );
    await expect(
      asignarAgenda(ev.id_evento, [{ id_ficha: borrador.ficha!.id_ficha }]),
    ).rejects.toMatchObject({ code: 'FICHA_NO_PUBLICADA' });

    await asignarAgenda(ev.id_evento, [
      { id_ficha: id, horario: inicio.toISOString(), sala: 'Sala 3' },
    ]);
    const pub = await obtenerEventoPublico(ev.slug);
    expect(pub.agenda).toEqual([
      expect.objectContaining({ slug, sala: 'Sala 3', horario: inicio.toISOString() }),
    ]);
    const ficha = await obtenerFichaPublica(slug);
    expect(ficha.eventos.map((e) => e.slug)).toEqual([ev.slug]);
    expect((await buscarFichas({ evento: ev.slug })).fichas.map((f) => f.slug)).toEqual([slug]);

    // Si deja de estar publicada, desaparece de la agenda pública.
    await quitarConsentimiento(ids[CODES.A1]);
    expect((await obtenerEventoPublico(ev.slug)).agenda).toEqual([]);
  });
});

describe('Fotos de la ficha', () => {
  async function subir(idFicha: number, idUsuario: number, tipo: 'foto' | 'poster' = 'foto') {
    const firma = await emitirFirma(
      { id_ficha: idFicha, tipo_mime: 'image/png', bytes: PNG_1X1.length, tipo },
      idUsuario,
      'alumno',
    );
    fake.recibirSubida(firma.campos, PNG_1X1);
    return registrarFoto(
      { public_id: firma.public_id, texto_alt: 'Prototipo' },
      idUsuario,
      'alumno',
    );
  }

  it('el equipo sube fotos pendientes; aprobadas por la coordinación aparecen en la ficha', async () => {
    await crearProyecto('TEST-Proyecto ficha', [CODES.A1, CODES.A2], idM1);
    const mia = await guardarMiFicha(ids[CODES.A1], await fichaCompleta());
    const idFicha = mia.ficha!.id_ficha;
    const foto = await subir(idFicha, ids[CODES.A2]);
    expect(foto).toMatchObject({ estado: 'pendiente', id_ficha: idFicha, id_evento: null });
    await moderarFoto(foto.id_media, 'aprobar', idAdmin);

    await darConsentimiento(ids[CODES.A1]);
    await darConsentimiento(ids[CODES.A2]);
    await enviarMiFicha(ids[CODES.A1]);
    const { slug } = await aprobarFicha(idFicha, mentor1());
    const pub = await obtenerFichaPublica(slug);
    expect(pub.fotos.map((f) => f.id_media)).toEqual([foto.id_media]);
    expect(pub.portada).not.toBeNull();
  });

  it('un alumno no puede subir a la ficha de otro equipo ni a un evento', async () => {
    await crearProyecto('TEST-Proyecto ficha', [CODES.A1], idM1);
    const mia = await guardarMiFicha(ids[CODES.A1], await fichaCompleta());
    await crearProyecto('TEST-Otro equipo', [CODES.A3], idM1);
    await expect(subir(mia.ficha!.id_ficha, ids[CODES.A3])).rejects.toMatchObject({
      statusCode: 403,
    });
    await expect(
      emitirFirma(
        { id_evento: 1, tipo_mime: 'image/png', bytes: PNG_1X1.length },
        ids[CODES.A1],
        'alumno',
      ),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it('máximo 8 fotos y 1 póster', async () => {
    await crearProyecto('TEST-Proyecto ficha', [CODES.A1], idM1);
    const idFicha = (await guardarMiFicha(ids[CODES.A1], await fichaCompleta())).ficha!.id_ficha;
    await pool.query(
      `INSERT INTO media (url, proveedor_id, tipo, texto_alt, id_ficha, estado, subido_por)
       SELECT 'https://ejemplo.test/' || g, 'test/ficha/' || $1 || '/' || g, 'foto', 'Foto', $1::int,
              'pendiente', $2
       FROM generate_series(1, 8) g`,
      [idFicha, ids[CODES.A1]],
    );
    await expect(subir(idFicha, ids[CODES.A1])).rejects.toMatchObject({ code: 'LIMITE_FOTOS' });
    await subir(idFicha, ids[CODES.A1], 'poster');
    await expect(subir(idFicha, ids[CODES.A1], 'poster')).rejects.toMatchObject({
      code: 'LIMITE_FOTOS',
    });
  });

  it('no se suben fotos con la ficha en revisión', async () => {
    const id = await fichaEnRevision();
    await expect(subir(id, ids[CODES.A1])).rejects.toMatchObject({ code: 'FICHA_NO_EDITABLE' });
  });
});
