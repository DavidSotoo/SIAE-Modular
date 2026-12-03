import { z } from 'zod';
import { idEntero } from './common.schema.js';
import { TIPOS_EVENTO } from '../models/evento.model.js';
import { FILTROS_MODERACION, TIPOS_MEDIA } from '../models/media.model.js';

/**
 * Igual que project.schema.ts: aqui solo forma y tamanos defensivos. Las
 * reglas de negocio (formato del ciclo, fin >= inicio, texto alternativo
 * obligatorio, 10 MB, motivo de 500 caracteres...) viven en los services.
 */

export const paramsIdEvento = z.object({ id: idEntero });
export const paramsIdMedia = z.object({ id: idEntero });
export const paramsSlug = z.object({
  slug: z.string().regex(/^[a-z0-9-]{1,120}$/, 'slug invalido'),
});

// Instante con zona explicita (Z o +-HH:MM): se guarda en timestamptz y no
// debe depender de la zona del servidor ni del navegador. El formulario manda
// la hora de Guadalajara con su offset, p. ej. 2026-11-22T10:00:00-06:00.
const fecha = z
  .string()
  .max(40)
  .regex(
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/,
    'debe ser una fecha ISO 8601 con zona horaria',
  );

export const eventoBody = z.object({
  titulo: z.string().max(500, 'excede el largo maximo'),
  tipo: z.enum(TIPOS_EVENTO),
  ciclo: z.string().max(10),
  descripcion: z.string().max(5000).nullish(),
  inicio: fecha,
  fin: fecha,
  lugar: z.string().max(300).nullish(),
  id_portada: z.number().int().positive().nullish(),
});

const pagina = z
  .string()
  .regex(/^\d{1,4}$/, 'debe ser un entero positivo')
  .transform(Number)
  .refine((n) => n >= 1, 'debe ser un entero positivo');

export const eventosPublicosQuery = z.object({
  ciclo: z.string().max(10).optional(),
  tipo: z.enum(TIPOS_EVENTO).optional(),
  cuando: z.enum(['proximos', 'pasados']).optional(),
  page: pagina.optional(),
});

export const moderacionQuery = z.object({
  estado: z.enum(FILTROS_MODERACION).optional(),
});

export const moderarBody = z.object({
  accion: z.enum(['aprobar', 'rechazar', 'retirar', 'mantener']),
  comentario: z.string().max(1000).nullish(),
});

export const firmaBody = z.object({
  id_evento: z.number().int().positive(),
  tipo_mime: z.string().max(100),
  bytes: z.number().int().nonnegative(),
  tipo: z.enum(TIPOS_MEDIA).optional(),
});

export const registrarMediaBody = z.object({
  public_id: z.string().min(1).max(300),
  texto_alt: z.string().max(2000),
  credito: z.string().max(1000).nullish(),
});

export const solicitarRetiroBody = z.object({
  motivo: z.string().max(5000).nullish(),
});
