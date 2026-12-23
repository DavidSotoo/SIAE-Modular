// Bandeja de salida: envío inmediato después del commit, reintentos del
// proceso programado y mantenimiento diario.
//
// Reglas:
// - Espera creciente tras cada falla: 15 min, 30 min, 1 h, 2 h; al quinto
//   intento fallido la fila queda 'fallido'.
// - Cuota agotada (Gmail, ~500 al día en ventana móvil de 24 h): la fila
//   vuelve a 'pendiente' 24 h después SIN contar intento, y se detiene el lote.
// - Falla permanente (p. ej. dirección rechazada): 'fallido' de inmediato.
// - Sin Gmail configurado en producción: no se toma ninguna fila; quedan
//   'pendiente' sin contar intentos hasta que se configure.
// - Vencidos: un 'pendiente' creado hace más de 7 días pasa a 'omitido'
//   (motivo "vencido") al inicio de cada corrida, haya proveedor o no, y
//   tomarPendientes nunca lo toma. Así, al configurar Gmail no salen avisos
//   de hace semanas. El aviso de la app no cambia.
// - Logs solo con id, tipo y estado: nunca la dirección ni el cuerpo.
import { obtenerConfigCorreo, avisoSinConfigurar } from '../email/index.js';
import { armarCorreo } from '../email/plantillas.js';
import { enSegundoPlano } from '../utils/segundoPlano.js';
import { registrar } from '../utils/registro.js';
import {
  tomarPendientes,
  marcarEnviado,
  registrarFalla,
  posponerPorCuota,
  liberar,
  marcarOmitido,
  recuperarAtoradas,
  omitirVencidos,
  deleteTerminadosAntiguos,
  type CorreoTomado,
} from '../models/correoSalida.model.js';
import { deleteLeidasAntiguas } from '../models/notificacion.model.js';

export const MAX_INTENTOS = 5;
/** Espera (minutos) después de la falla número 1, 2, 3 y 4. */
export const ESPERAS_MINUTOS = [15, 30, 60, 120] as const;
export const HORAS_ESPERA_CUOTA = 24;
/** Tope de tiempo del envío inmediato (y de cada llamada al proveedor). */
export const TIMEOUT_MS = 10_000;
/** Una fila en 'enviando' por más de esto se da por atorada. */
export const MINUTOS_ATORADA = 10;
export const DIAS_AVISOS_LEIDOS = 180;
/** Un correo pendiente con más días que esto (desde creado_en) ya no se envía. */
export const DIAS_VIGENCIA_CORREO = 7;
export const DIAS_CORREOS_TERMINADOS = 90;
/** Filas por lote del proceso programado y tiempo máximo del lote. */
const LOTE = 25;
const TIEMPO_LOTE_MS = 60_000;

export interface ResumenEnvio {
  enviados: number;
  reintentos: number;
  fallidos: number;
  omitidos: number;
  pospuestosPorCuota: number;
  liberados: number;
  /** Pendientes que pasaron a 'omitido' por vencidos en esta corrida. */
  vencidos: number;
  sinConfigurar: boolean;
}

function resumenVacio(): ResumenEnvio {
  return {
    enviados: 0,
    reintentos: 0,
    fallidos: 0,
    omitidos: 0,
    pospuestosPorCuota: 0,
    liberados: 0,
    vencidos: 0,
    sinConfigurar: false,
  };
}

function log(id: number, tipo: string, estado: string, extra = ''): void {
  registrar(`[correo] id=${id} tipo=${tipo} estado=${estado}${extra ? ` ${extra}` : ''}`);
}

/** Espera tras la falla número `intentos` (1-based). */
export function esperaTrasFalla(intentos: number): number {
  return ESPERAS_MINUTOS[Math.min(intentos, ESPERAS_MINUTOS.length) - 1];
}

/**
 * Envía las filas ya tomadas, en orden, hasta `limiteMs`. Las que no se
 * alcanzan (por tiempo o porque se agotó la cuota) vuelven a 'pendiente'.
 */
async function enviarTomadas(tomadas: CorreoTomado[], limiteMs: number): Promise<ResumenEnvio> {
  const resumen = resumenVacio();
  const config = obtenerConfigCorreo();
  const inicio = Date.now();

  for (let i = 0; i < tomadas.length; i++) {
    const fila = tomadas[i];
    const restante = limiteMs - (Date.now() - inicio);
    if (config.estado !== 'listo' || restante <= 0) {
      const resto = tomadas.slice(i).map((f) => f.id);
      await liberar(resto);
      resumen.liberados += resto.length;
      break;
    }

    if (!fila.email) {
      await marcarOmitido(fila.id, 'sin_direccion');
      resumen.omitidos += 1;
      log(fila.id, fila.tipo, 'omitido', 'motivo=sin_direccion');
      continue;
    }

    let resultado;
    try {
      const correo = armarCorreo(
        {
          tipo: fila.tipo,
          titulo: fila.titulo,
          cuerpo: fila.cuerpo,
          enlace: fila.enlace,
          nombre: fila.nombre,
        },
        config.appUrl,
      );
      resultado = await config.proveedor.enviar(
        { para: fila.email, ...correo },
        AbortSignal.timeout(Math.min(TIMEOUT_MS, restante)),
      );
    } catch {
      resultado = { ok: false as const, tipo: 'transitorio' as const, codigo: 'excepcion' };
    }

    if (resultado.ok) {
      await marcarEnviado(fila.id, resultado.idProveedor);
      resumen.enviados += 1;
      log(fila.id, fila.tipo, 'enviado');
      continue;
    }

    if (resultado.tipo === 'cuota') {
      await posponerPorCuota(fila.id, HORAS_ESPERA_CUOTA, resultado.codigo);
      resumen.pospuestosPorCuota += 1;
      log(fila.id, fila.tipo, 'pendiente', `motivo=cuota reintento_en=${HORAS_ESPERA_CUOTA}h`);
      // Con la cuota agotada, los demás fallarían igual: se liberan sin tocar.
      const resto = tomadas.slice(i + 1).map((f) => f.id);
      await liberar(resto);
      resumen.liberados += resto.length;
      break;
    }

    const intentos = fila.intentos + 1;
    const fallido = resultado.tipo === 'permanente' || intentos >= MAX_INTENTOS;
    const espera = fallido ? 0 : esperaTrasFalla(intentos);
    await registrarFalla(fila.id, intentos, fallido, espera, resultado.codigo);
    if (fallido) resumen.fallidos += 1;
    else resumen.reintentos += 1;
    log(
      fila.id,
      fila.tipo,
      fallido ? 'fallido' : 'pendiente',
      `intentos=${intentos} codigo=${resultado.codigo}${fallido ? '' : ` reintento_en=${espera}min`}`,
    );
  }
  return resumen;
}

/** Envía ya (después del commit) las filas recién creadas. */
export async function enviarAhora(ids: number[]): Promise<ResumenEnvio> {
  if (ids.length === 0) return resumenVacio();
  const config = obtenerConfigCorreo();
  if (config.estado !== 'listo') return { ...resumenVacio(), sinConfigurar: true };
  const tomadas = await tomarPendientes(ids.length, DIAS_VIGENCIA_CORREO, ids);
  return enviarTomadas(tomadas, TIMEOUT_MS);
}

/**
 * Programa el envío inmediato sin retrasar la respuesta. Si falla o no
 * alcanza, la fila sigue 'pendiente' y la toma el proceso programado.
 */
export function programarEnvio(ids: number[]): void {
  if (ids.length === 0) return;
  enSegundoPlano(enviarAhora(ids));
}

/**
 * Proceso programado (cada 15 min): omite los vencidos (aunque no haya
 * proveedor), recupera atoradas y envía lo que toca.
 */
export async function procesarBandeja(): Promise<ResumenEnvio> {
  const vencidos = await omitirVencidos(DIAS_VIGENCIA_CORREO);
  if (vencidos > 0) registrar(`[correo] vencidos=${vencidos} estado=omitido motivo=vencido`);

  const config = obtenerConfigCorreo();
  if (config.estado !== 'listo') {
    console.warn(avisoSinConfigurar(config.motivo));
    return { ...resumenVacio(), vencidos, sinConfigurar: true };
  }
  await recuperarAtoradas(MINUTOS_ATORADA, MAX_INTENTOS);

  const total = { ...resumenVacio(), vencidos };
  const inicio = Date.now();
  for (;;) {
    const restante = TIEMPO_LOTE_MS - (Date.now() - inicio);
    if (restante <= 0) break;
    const tomadas = await tomarPendientes(LOTE, DIAS_VIGENCIA_CORREO);
    if (tomadas.length === 0) break;
    const r = await enviarTomadas(tomadas, restante);
    for (const k of Object.keys(total) as (keyof ResumenEnvio)[]) {
      if (k !== 'sinConfigurar') total[k] += r[k];
    }
    if (r.pospuestosPorCuota > 0 || r.liberados > 0 || tomadas.length < LOTE) break;
  }
  return total;
}

export interface ResumenDiario {
  envio: ResumenEnvio;
  avisosBorrados: number;
  correosBorrados: number;
  /** null si las credenciales sirven, el código si no, o 'sin_configurar'. */
  credenciales: string | null;
}

/**
 * Job diario de respaldo: procesa la bandeja, limpia lo viejo y usa el
 * refresh token (así no pasa 6 meses sin usarse y una revocación se ve en el log).
 */
export async function mantenimientoDiario(): Promise<ResumenDiario> {
  const envio = await procesarBandeja();
  const avisosBorrados = await deleteLeidasAntiguas(DIAS_AVISOS_LEIDOS);
  const correosBorrados = await deleteTerminadosAntiguos(DIAS_CORREOS_TERMINADOS);

  const config = obtenerConfigCorreo();
  let credenciales: string | null = 'sin_configurar';
  if (config.estado === 'listo') {
    credenciales = await config.proveedor.verificarCredenciales(AbortSignal.timeout(TIMEOUT_MS));
    if (credenciales) {
      console.error(
        `[correo] Las credenciales de ${config.proveedor.nombre} no sirven (codigo=${credenciales}). ` +
          'Genera un refresh token nuevo (docs/notificaciones.md) y actualiza GMAIL_REFRESH_TOKEN.',
      );
    }
  }
  registrar(
    `[correo] mantenimiento diario: avisos_borrados=${avisosBorrados} correos_borrados=${correosBorrados}`,
  );
  return { envio, avisosBorrados, correosBorrados, credenciales };
}
