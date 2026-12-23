import { z } from 'zod';
import { idEntero } from './common.schema.js';
import { TIPOS_CON_CORREO } from '../config/notificaciones.js';

export const paramsIdAviso = z.object({ id: idEntero });

/**
 * Solo los tipos que llevan correo se configuran. Los que son solo aviso en
 * la app (y cualquier otro valor) responden 400.
 */
export const paramsTipoPreferencia = z.object({
  tipo: z.enum(TIPOS_CON_CORREO, {
    error: 'Ese tipo de aviso no tiene correo que configurar: solo se muestra en la campana',
  }),
});

export const bodyPreferencia = z.object({ correo: z.boolean() }).strict();
