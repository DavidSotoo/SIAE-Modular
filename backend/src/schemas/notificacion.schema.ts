import { z } from 'zod';
import { idEntero } from './common.schema.js';
import { TIPOS_FASE1 } from '../config/notificaciones.js';

export const paramsIdAviso = z.object({ id: idEntero });

/** Solo los tipos de la Fase 1 se pueden configurar hoy. */
export const paramsTipoPreferencia = z.object({ tipo: z.enum(TIPOS_FASE1) });

export const bodyPreferencia = z.object({ correo: z.boolean() }).strict();
