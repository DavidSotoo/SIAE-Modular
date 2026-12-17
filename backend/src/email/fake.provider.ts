// Proveedor falso: no sale ningún correo real. Guarda en memoria lo que
// "envió" para que las pruebas lo revisen, y puede simular fallas.
import type { EmailProvider, MensajeCorreo, ResultadoEnvio, TipoFalla } from './emailProvider.js';

export interface CorreoFalso extends MensajeCorreo {
  idProveedor: string;
}

export class FakeEmailProvider implements EmailProvider {
  readonly nombre = 'fake' as const;

  /** Lo enviado desde que arrancó el proceso (o desde el último limpiar()). */
  readonly enviados: CorreoFalso[] = [];
  /** Cuántas llamadas a enviar() hubo, incluidas las que fallaron. */
  llamadas = 0;

  private fallas: TipoFalla[] = [];
  private demora = 0;
  private contador = 0;

  /** Las próximas llamadas fallan con estos tipos, en orden. */
  fallarCon(...tipos: TipoFalla[]): void {
    this.fallas.push(...tipos);
  }

  /** Cada envío tarda estos milisegundos (para probar concurrencia). */
  demorar(ms: number): void {
    this.demora = ms;
  }

  limpiar(): void {
    this.enviados.length = 0;
    this.llamadas = 0;
    this.fallas = [];
    this.demora = 0;
  }

  async enviar(mensaje: MensajeCorreo): Promise<ResultadoEnvio> {
    this.llamadas += 1;
    if (this.demora > 0) await new Promise((r) => setTimeout(r, this.demora));
    const falla = this.fallas.shift();
    if (falla) return { ok: false, tipo: falla, codigo: `fake_${falla}` };
    this.contador += 1;
    const idProveedor = `fake-${Date.now()}-${this.contador}`;
    this.enviados.push({ ...mensaje, idProveedor });
    return { ok: true, idProveedor };
  }

  async verificarCredenciales(): Promise<string | null> {
    return null;
  }
}
