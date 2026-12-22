import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import pool, { withTransaction } from '../src/config/db.js';
import {
  obtenerConfigCorreo,
  reemplazarConfigCorreo,
  type ConfigCorreo,
} from '../src/email/index.js';
import { FakeEmailProvider } from '../src/email/fake.provider.js';
import {
  DIAS_VIGENCIA_CORREO,
  enviarAhora,
  procesarBandeja,
} from '../src/services/correo.service.js';
import { insertNotificacion, insertCorreoSalida } from '../src/models/notificacion.model.js';
import { CODES, sembrarUsuarios, limpiarDatosDePrueba, cerrarPool } from './helpers.js';

/**
 * Correos atrasados: producción todavía no tiene Gmail y los correos se
 * acumulan. Un pendiente con más de 7 días desde creado_en pasa a 'omitido'
 * (motivo "vencido") y no se envía; el aviso de la app no cambia.
 */

let usuario: number;
let configOriginal: ConfigCorreo;
let secuencia = 0;

async function correoCreadoHace(dias: number): Promise<{ correo: number; aviso: number }> {
  secuencia += 1;
  const r = await withTransaction(async (client) => {
    const aviso = await insertNotificacion(client, {
      id_usuario: usuario,
      tipo: 'ficha_publicada',
      titulo: `TEST vencido ${secuencia}`,
      cuerpo: 'TEST cuerpo',
      enlace: '#/mi-vitrina',
      llave: `TEST-vencidos-${Date.now()}-${secuencia}`,
    });
    const correo = await insertCorreoSalida(client, aviso!, usuario, 'ficha_publicada');
    return { correo: correo.id, aviso: aviso! };
  });
  await pool.query(
    `UPDATE correos_salida SET creado_en = now() - make_interval(days => $2) WHERE id = $1`,
    [r.correo, dias],
  );
  return r;
}

async function estado(id: number): Promise<{ estado: string; ultimo_error: string | null }> {
  const res = await pool.query<{ estado: string; ultimo_error: string | null }>(
    `SELECT estado, ultimo_error FROM correos_salida WHERE id = $1`,
    [id],
  );
  return res.rows[0];
}

function fake(): FakeEmailProvider {
  const c = obtenerConfigCorreo();
  if (c.estado !== 'listo' || !(c.proveedor instanceof FakeEmailProvider)) {
    throw new Error('Las pruebas deben usar el proveedor fake');
  }
  return c.proveedor;
}

beforeAll(async () => {
  const { ids } = await sembrarUsuarios();
  usuario = ids[CODES.A1];
  await pool.query(
    `UPDATE users SET email = codigo_cucei || '@prueba.invalid' WHERE codigo_cucei LIKE '99%'`,
  );
  configOriginal = obtenerConfigCorreo();
});

afterEach(() => reemplazarConfigCorreo(configOriginal));

afterAll(async () => {
  await limpiarDatosDePrueba();
  await cerrarPool();
});

describe('Correos vencidos (más de 7 días pendientes)', () => {
  it('la vigencia es de 7 días', () => {
    expect(DIAS_VIGENCIA_CORREO).toBe(7);
  });

  it('6 días: se envía; 8 días: queda omitido "vencido" y no se envía', async () => {
    fake().limpiar();
    const seis = await correoCreadoHace(6);
    const ocho = await correoCreadoHace(8);
    const r = await procesarBandeja();
    expect(r.vencidos).toBeGreaterThanOrEqual(1);
    expect(await estado(seis.correo)).toMatchObject({ estado: 'enviado' });
    expect(await estado(ocho.correo)).toEqual({ estado: 'omitido', ultimo_error: 'vencido' });
    const asuntos = fake().enviados.map((c) => c.asunto);
    expect(asuntos.some((a) => a.startsWith(`TEST vencido ${secuencia - 1} `))).toBe(true);
    expect(asuntos.some((a) => a.startsWith(`TEST vencido ${secuencia} `))).toBe(false);
  });

  it('también sin proveedor configurado (como hoy en producción)', async () => {
    const seis = await correoCreadoHace(6);
    const ocho = await correoCreadoHace(8);
    reemplazarConfigCorreo({
      estado: 'sin_configurar',
      motivo: 'falta EMAIL_PROVIDER',
      appUrl: null,
    });
    const aviso = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const r = await procesarBandeja();
      expect(r.sinConfigurar).toBe(true);
      expect(r.vencidos).toBeGreaterThanOrEqual(1);
    } finally {
      aviso.mockRestore();
    }
    expect(await estado(ocho.correo)).toEqual({ estado: 'omitido', ultimo_error: 'vencido' });
    expect(await estado(seis.correo)).toMatchObject({ estado: 'pendiente' });
  });

  it('el aviso de la app no cambia (sigue sin leer)', async () => {
    const ocho = await correoCreadoHace(8);
    await procesarBandeja();
    const r = await pool.query(`SELECT leida_en FROM notificaciones WHERE id = $1`, [ocho.aviso]);
    expect(r.rows).toEqual([{ leida_en: null }]);
  });

  it('el envío inmediato nunca toma un vencido (tomarPendientes filtra por creado_en)', async () => {
    fake().limpiar();
    const ocho = await correoCreadoHace(8);
    const r = await enviarAhora([ocho.correo]);
    expect(r.enviados).toBe(0);
    expect(fake().enviados).toEqual([]);
    expect(await estado(ocho.correo)).toMatchObject({ estado: 'pendiente' });
  });
});
