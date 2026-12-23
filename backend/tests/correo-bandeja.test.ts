import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import app from '../src/app.js';
import pool, { withTransaction } from '../src/config/db.js';
import {
  obtenerConfigCorreo,
  reemplazarConfigCorreo,
  type ConfigCorreo,
} from '../src/email/index.js';
import { FakeEmailProvider } from '../src/email/fake.provider.js';
import {
  enviarAhora,
  procesarBandeja,
  mantenimientoDiario,
  ESPERAS_MINUTOS,
  MAX_INTENTOS,
} from '../src/services/correo.service.js';
import { avisarAsesoriaSolicitada } from '../src/services/notificacion.service.js';
import { insertNotificacion, insertCorreoSalida } from '../src/models/notificacion.model.js';
import {
  CODES,
  DESCRIPCION_VALIDA,
  tokenFor,
  sembrarUsuarios,
  limpiarDatosDePrueba,
  cerrarPool,
} from './helpers.js';

interface FilaCorreo {
  estado: string;
  intentos: number;
  ultimo_error: string | null;
  id_proveedor: string | null;
  /** Minutos que faltan para el siguiente intento. */
  faltan_min: number;
}

async function fila(id: number): Promise<FilaCorreo> {
  const res = await pool.query<FilaCorreo>(
    `SELECT estado, intentos, ultimo_error, id_proveedor,
            round(extract(epoch FROM siguiente_intento_en - now()) / 60)::int AS faltan_min
     FROM correos_salida WHERE id = $1`,
    [id],
  );
  return res.rows[0];
}

let secuencia = 0;

/** Crea un aviso con su correo con el código de producción (models). */
async function crearCorreo(id_usuario: number): Promise<number> {
  secuencia += 1;
  return withTransaction(async (client) => {
    const id = await insertNotificacion(client, {
      id_usuario,
      tipo: 'protocolo_enviado',
      titulo: `TEST aviso ${secuencia}`,
      cuerpo: 'TEST cuerpo',
      enlace: '#/mentor',
      llave: `TEST-bandeja-${Date.now()}-${secuencia}`,
    });
    const correo = await insertCorreoSalida(client, id!, id_usuario, 'protocolo_enviado');
    return correo.id;
  });
}

/** Adelanta el reloj de una fila: su siguiente intento es ya. */
const yaToca = (id: number) =>
  pool.query(`UPDATE correos_salida SET siguiente_intento_en = now() WHERE id = $1`, [id]);

describe('Bandeja de salida de correos', () => {
  let ids: Record<string, number>;
  let configOriginal: ConfigCorreo;
  let fake: FakeEmailProvider;
  let usuario: number;

  beforeAll(async () => {
    ids = (await sembrarUsuarios()).ids;
    await pool.query(
      `UPDATE users SET email = codigo_cucei || '@prueba.invalid' WHERE codigo_cucei LIKE '99%'`,
    );
    configOriginal = obtenerConfigCorreo();
    if (
      configOriginal.estado !== 'listo' ||
      !(configOriginal.proveedor instanceof FakeEmailProvider)
    ) {
      throw new Error('Las pruebas deben usar el proveedor fake');
    }
    fake = configOriginal.proveedor;
    usuario = ids[CODES.M1];
  });

  beforeEach(async () => {
    fake.limpiar();
    reemplazarConfigCorreo(configOriginal);
    // Cada prueba parte de una bandeja sin pendientes de prueba anteriores.
    await pool.query(
      `DELETE FROM notificaciones WHERE id_usuario IN (SELECT id FROM users WHERE codigo_cucei LIKE '99%')`,
    );
  });

  afterAll(async () => {
    reemplazarConfigCorreo(configOriginal);
    await limpiarDatosDePrueba();
    await cerrarPool();
  });

  it('envía y guarda el id del proveedor', async () => {
    const id = await crearCorreo(usuario);
    const r = await enviarAhora([id]);
    expect(r.enviados).toBe(1);
    const f = await fila(id);
    expect(f.estado).toBe('enviado');
    expect(f.id_proveedor).toMatch(/^fake-/);
    expect(fake.enviados[0].para).toBe(`${CODES.M1}@prueba.invalid`);
  });

  it('espera creciente: 15 min, 30 min, 1 h, 2 h; al quinto intento queda fallido', async () => {
    const id = await crearCorreo(usuario);
    fake.fallarCon('transitorio', 'transitorio', 'transitorio', 'transitorio', 'transitorio');
    for (let intento = 1; intento <= 4; intento++) {
      await enviarAhora([id]);
      const f = await fila(id);
      expect(f.estado).toBe('pendiente');
      expect(f.intentos).toBe(intento);
      expect(f.faltan_min).toBe(ESPERAS_MINUTOS[intento - 1]);
      expect(f.ultimo_error).toBe('fake_transitorio');
      // Antes de su turno no se vuelve a tomar.
      await enviarAhora([id]);
      expect((await fila(id)).intentos).toBe(intento);
      await yaToca(id);
    }
    await enviarAhora([id]);
    const f = await fila(id);
    expect(f.estado).toBe('fallido');
    expect(f.intentos).toBe(MAX_INTENTOS);
    expect(fake.llamadas).toBe(5);
    // Un fallido ya no se toma.
    await yaToca(id);
    await enviarAhora([id]);
    expect(fake.llamadas).toBe(5);
  });

  it('la cuota agotada no cuenta como intento: pendiente 24 h después, y detiene el lote', async () => {
    const a = await crearCorreo(usuario);
    const b = await crearCorreo(usuario);
    const c = await crearCorreo(usuario);
    fake.fallarCon('cuota');
    const r = await enviarAhora([a, b, c]);
    expect(r.pospuestosPorCuota).toBe(1);
    expect(r.liberados).toBe(2);
    expect(fake.llamadas).toBe(1);

    const fa = await fila(a);
    expect(fa.estado).toBe('pendiente');
    expect(fa.intentos).toBe(0);
    expect(fa.faltan_min).toBe(24 * 60);
    expect(fa.ultimo_error).toBe('fake_cuota');
    for (const otro of [b, c]) {
      const f = await fila(otro);
      expect(f).toMatchObject({ estado: 'pendiente', intentos: 0 });
      expect(f.faltan_min).toBeLessThanOrEqual(0);
    }
  });

  it('una falla permanente queda fallido de inmediato', async () => {
    const id = await crearCorreo(usuario);
    fake.fallarCon('permanente');
    await enviarAhora([id]);
    expect(await fila(id)).toMatchObject({ estado: 'fallido', intentos: 1 });
  });

  it('sin envío doble en paralelo (envío inmediato y proceso programado a la vez)', async () => {
    const id = await crearCorreo(usuario);
    fake.demorar(300);
    await Promise.all([enviarAhora([id]), enviarAhora([id]), procesarBandeja(), procesarBandeja()]);
    expect(fake.llamadas).toBe(1);
    expect(fake.enviados).toHaveLength(1);
    expect((await fila(id)).estado).toBe('enviado');
  });

  it('recupera filas atoradas en "enviando": cuenta un intento y las reintenta', async () => {
    const a = await crearCorreo(usuario);
    const b = await crearCorreo(usuario);
    const reciente = await crearCorreo(usuario);
    await pool.query(
      `UPDATE correos_salida SET estado = 'enviando', tomado_en = now() - interval '11 minutes',
         intentos = CASE WHEN id = $2 THEN 4 ELSE 0 END
       WHERE id = ANY($1::int[])`,
      [[a, b], b],
    );
    await pool.query(
      `UPDATE correos_salida SET estado = 'enviando', tomado_en = now() WHERE id = $1`,
      [reciente],
    );
    await procesarBandeja();
    expect(await fila(a)).toMatchObject({ estado: 'enviado', intentos: 1 });
    expect(await fila(b)).toMatchObject({
      estado: 'fallido',
      intentos: 5,
      ultimo_error: 'atorado_en_enviando',
    });
    // Una que lleva poco en 'enviando' sigue en manos de quien la tomó.
    expect((await fila(reciente)).estado).toBe('enviando');
  });

  it('sin Gmail configurado: los correos se quedan pendientes sin contar intentos y se avisa', async () => {
    const id = await crearCorreo(usuario);
    reemplazarConfigCorreo({
      estado: 'sin_configurar',
      motivo: 'falta EMAIL_PROVIDER',
      appUrl: null,
    });
    const aviso = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      expect((await enviarAhora([id])).sinConfigurar).toBe(true);
      expect((await procesarBandeja()).sinConfigurar).toBe(true);
      expect(aviso).toHaveBeenCalledWith(
        expect.stringContaining('sin configurar: falta EMAIL_PROVIDER'),
      );
    } finally {
      aviso.mockRestore();
    }
    expect(await fila(id)).toMatchObject({ estado: 'pendiente', intentos: 0 });
    expect(fake.llamadas).toBe(0);

    // Al configurarlo (nuevo despliegue), la bandeja envía lo pendiente.
    reemplazarConfigCorreo(configOriginal);
    await procesarBandeja();
    expect(await fila(id)).toMatchObject({ estado: 'enviado', intentos: 0 });
  });

  it('sin dirección al momento de enviar: queda omitido', async () => {
    const id = await crearCorreo(ids[CODES.M2]);
    await pool.query(`UPDATE users SET email = NULL WHERE id = $1`, [ids[CODES.M2]]);
    try {
      await enviarAhora([id]);
      expect(await fila(id)).toMatchObject({ estado: 'omitido', ultimo_error: 'sin_direccion' });
      expect(fake.llamadas).toBe(0);
    } finally {
      await pool.query(`UPDATE users SET email = codigo_cucei || '@prueba.invalid' WHERE id = $1`, [
        ids[CODES.M2],
      ]);
    }
  });

  it('los logs llevan id, tipo y estado, nunca la dirección ni el cuerpo', async () => {
    const id = await crearCorreo(usuario);
    fake.fallarCon('transitorio');
    const lineas: string[] = [];
    const log = vi.spyOn(console, 'log').mockImplementation((m: unknown) => {
      lineas.push(String(m));
    });
    try {
      await enviarAhora([id]);
      await yaToca(id);
      await enviarAhora([id]);
    } finally {
      log.mockRestore();
    }
    const delCorreo = lineas.filter((l) => l.startsWith('[correo]'));
    expect(delCorreo).toEqual([
      `[correo] id=${id} tipo=protocolo_enviado estado=pendiente intentos=1 codigo=fake_transitorio reintento_en=15min`,
      `[correo] id=${id} tipo=protocolo_enviado estado=enviado`,
    ]);
    expect(lineas.join('\n')).not.toMatch(/@|TEST cuerpo/);
  });

  describe('preferencias', () => {
    let proyecto: number;

    beforeAll(async () => {
      const alumno = tokenFor(ids[CODES.A1], CODES.A1, 'alumno');
      const res = await request(app)
        .post('/api/projects')
        .set('Authorization', `Bearer ${alumno}`)
        .send({ titulo: 'TEST-Preferencias', descripcion: DESCRIPCION_VALIDA });
      proyecto = res.body.id_proyecto;
    });

    it('correo apagado → fila omitida; el aviso de la app sí se crea', async () => {
      await pool.query(
        `INSERT INTO preferencias_notificacion (id_usuario, tipo, correo) VALUES ($1, 'asesoria_solicitada', false)
         ON CONFLICT (id_usuario, tipo) DO UPDATE SET correo = false`,
        [ids[CODES.M2]],
      );
      const pendientes = await withTransaction((client) =>
        avisarAsesoriaSolicitada(client, {
          id_solicitud: 900000001,
          id_proyecto: proyecto,
          id_mentor: ids[CODES.M2],
          actor: ids[CODES.A1],
        }),
      );
      expect(pendientes).toEqual([]);
      const { rows } = await pool.query<{ estado: string; ultimo_error: string; titulo: string }>(
        `SELECT c.estado, c.ultimo_error, n.titulo FROM notificaciones n
         JOIN correos_salida c ON c.id_notificacion = n.id
         WHERE n.id_usuario = $1 AND n.tipo = 'asesoria_solicitada'`,
        [ids[CODES.M2]],
      );
      expect(rows).toEqual([
        {
          estado: 'omitido',
          ultimo_error: 'preferencia_apagada',
          titulo: 'Nueva solicitud de asesoría',
        },
      ]);
    });

    it('otro tipo sigue activo (sin fila = correo activo)', async () => {
      const pendientes = await withTransaction((client) =>
        avisarAsesoriaSolicitada(client, {
          id_solicitud: 900000002,
          id_proyecto: proyecto,
          id_mentor: ids[CODES.M1],
          actor: ids[CODES.A1],
        }),
      );
      expect(pendientes).toHaveLength(1);
    });

    it('usuario sin dirección → omitido desde el alta', async () => {
      await pool.query(`UPDATE users SET email = NULL WHERE id = $1`, [ids[CODES.M2]]);
      await pool.query(`DELETE FROM preferencias_notificacion WHERE id_usuario = $1`, [
        ids[CODES.M2],
      ]);
      try {
        const pendientes = await withTransaction((client) =>
          avisarAsesoriaSolicitada(client, {
            id_solicitud: 900000003,
            id_proyecto: proyecto,
            id_mentor: ids[CODES.M2],
            actor: ids[CODES.A1],
          }),
        );
        expect(pendientes).toEqual([]);
        const { rows } = await pool.query(
          `SELECT c.ultimo_error FROM correos_salida c JOIN notificaciones n ON n.id = c.id_notificacion
           WHERE n.llave = $1`,
          [`asesoria_solicitada:solicitud900000003:u${ids[CODES.M2]}`],
        );
        expect(rows).toEqual([{ ultimo_error: 'sin_direccion' }]);
      } finally {
        await pool.query(
          `UPDATE users SET email = codigo_cucei || '@prueba.invalid' WHERE id = $1`,
          [ids[CODES.M2]],
        );
      }
    });
  });

  it('mantenimiento diario: borra leídos >180 días y correos terminados >90 días, nada más', async () => {
    const mk = async (leidaHaceDias: number | null, creadaHaceDias: number) => {
      const correo = await crearCorreo(usuario);
      const { rows } = await pool.query<{ id_notificacion: number }>(
        `SELECT id_notificacion FROM correos_salida WHERE id = $1`,
        [correo],
      );
      await pool.query(
        `UPDATE notificaciones SET creada_en = now() - make_interval(days => $2),
           leida_en = CASE WHEN $3::int IS NULL THEN NULL ELSE now() - make_interval(days => $3::int) END
         WHERE id = $1`,
        [rows[0].id_notificacion, creadaHaceDias, leidaHaceDias],
      );
      return { correo, aviso: rows[0].id_notificacion };
    };
    const leidoViejo = await mk(181, 200);
    const leidoReciente = await mk(10, 200);
    const noLeidoViejo = await mk(null, 300);
    const enviadoViejo = await mk(null, 100);
    const omitidoViejo = await mk(null, 100);
    const fallidoReciente = await mk(null, 100);
    const pendienteViejo = await mk(null, 100);
    await pool.query(
      `UPDATE correos_salida SET estado = 'enviado', enviado_en = now() - interval '91 days',
         creado_en = now() - interval '91 days' WHERE id = $1`,
      [enviadoViejo.correo],
    );
    await pool.query(
      `UPDATE correos_salida SET estado = 'omitido', creado_en = now() - interval '91 days' WHERE id = $1`,
      [omitidoViejo.correo],
    );
    await pool.query(
      `UPDATE correos_salida SET estado = 'fallido', creado_en = now() - interval '30 days' WHERE id = $1`,
      [fallidoReciente.correo],
    );
    await pool.query(
      // Pendiente aún vigente (6 días) con su turno en el futuro: la limpieza no
      // lo toca. Uno de más de 7 días ya no sería pendiente: se omite por
      // vencido (ver correo-vencidos.test.ts).
      `UPDATE correos_salida SET siguiente_intento_en = now() + interval '1 day',
         creado_en = now() - interval '6 days' WHERE id = $1`,
      [pendienteViejo.correo],
    );
    // Los demás correos de esta prueba se envían en el mismo job: déjalos fuera de la limpieza.
    const r = await mantenimientoDiario();
    expect(r.credenciales).toBeNull();

    const existe = async (tabla: string, id: number) =>
      ((await pool.query(`SELECT 1 FROM ${tabla} WHERE id = $1`, [id])).rowCount ?? 0) > 0;
    expect(await existe('notificaciones', leidoViejo.aviso)).toBe(false);
    expect(await existe('correos_salida', leidoViejo.correo)).toBe(false); // en cascada
    expect(await existe('notificaciones', leidoReciente.aviso)).toBe(true);
    expect(await existe('notificaciones', noLeidoViejo.aviso)).toBe(true);
    expect(await existe('correos_salida', enviadoViejo.correo)).toBe(false);
    expect(await existe('notificaciones', enviadoViejo.aviso)).toBe(true);
    expect(await existe('correos_salida', omitidoViejo.correo)).toBe(false);
    expect(await existe('correos_salida', fallidoReciente.correo)).toBe(true);
    expect(await existe('correos_salida', pendienteViejo.correo)).toBe(true);
  });
});
