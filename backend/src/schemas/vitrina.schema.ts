import { z } from 'zod';
import { idEntero } from './common.schema.js';
import { TIPOS_EVENTO } from '../models/evento.model.js';
import { FILTROS_MODERACION, TIPOS_MEDIA } from '../models/media.model.js';
import { FORMATO_CICLO, MENSAJE_CICLO } from '../services/vitrinaValidacion.service.js';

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

// Hasta 9 dígitos: una página grande pero bien escrita (p. ej. 99999) llega
// al service, que responde 404 diciendo cuántas páginas hay. Este mensaje
// queda solo para lo que no es un número (abc, 0, -1, 1.5).
const pagina = z
  .string()
  .regex(/^\d{1,9}$/, 'la página debe ser un número entero mayor que 0')
  .transform(Number)
  .refine((n) => n >= 1, 'la página debe ser un número entero mayor que 0');

// Mismo criterio en /public/eventos y /public/fichas: se acepta en
// minúsculas o con espacios y se normaliza; lo demás es 400.
const cicloQuery = z
  .string()
  .max(10, MENSAJE_CICLO)
  .transform((c) => c.trim().toUpperCase())
  .refine((c) => FORMATO_CICLO.test(c), MENSAJE_CICLO);

export const eventosPublicosQuery = z.object({
  ciclo: cicloQuery.optional(),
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

// Una foto va a un evento (solo coordinacion) o a una ficha (coordinacion o
// el equipo dueño): exactamente uno de los dos.
export const firmaBody = z
  .object({
    id_evento: z.number().int().positive().optional(),
    id_ficha: z.number().int().positive().optional(),
    tipo_mime: z.string().max(100),
    bytes: z.number().int().nonnegative(),
    tipo: z.enum(TIPOS_MEDIA).optional(),
  })
  .refine((b) => (b.id_evento === undefined) !== (b.id_ficha === undefined), {
    message: 'Indica el evento o la ficha de la foto (solo uno)',
  });

export const registrarMediaBody = z.object({
  public_id: z.string().min(1).max(300),
  texto_alt: z.string().max(2000),
  credito: z.string().max(1000).nullish(),
});

export const solicitarRetiroBody = z.object({
  motivo: z.string().max(5000).nullish(),
});

// ─── Fichas (Fase 2) ───────────────────────────────────────────────────────

export const paramsIdFicha = z.object({ id: idEntero });

const textoOpcional = (max: number) => z.string().max(max, 'excede el largo maximo').nullish();

export const fichaBody = z.object({
  nombre: z.string().max(500, 'excede el largo maximo'),
  resumen: textoOpcional(5000),
  problema: textoOpcional(10000),
  solucion: textoOpcional(10000),
  id_area: z.number().int().positive().nullish(),
  ciclo: textoOpcional(10),
  demo_url: textoOpcional(2000),
  repo_url: textoOpcional(2000),
  video_url: textoOpcional(2000),
  tecnologias: z.array(z.number().int().positive()).max(50).optional(),
});

export const historicoBody = fichaBody.extend({
  integrantes_texto: textoOpcional(5000),
  mentor_texto: textoOpcional(1000),
  historico_con_nombres: z.boolean(),
});

export const motivoBody = z.object({ motivo: textoOpcional(5000) });

/**
 * Aceptar la ficha: la referencia del contenido que la persona vio (la da
 * GET mi-ficha). Opcional aquí para que su ausencia (una página vieja en
 * caché) dé el mensaje del service (REFERENCIA_REQUERIDA) y no uno genérico.
 */
export const consentimientoBody = z.object({ referencia: z.string().max(200).optional() });

export const accionFichaBody = z.object({
  accion: z.enum(['retirar', 'restaurar', 'destacar', 'quitar_destacado']),
  comentario: textoOpcional(5000),
});

export const agendaBody = z.object({
  proyectos: z
    .array(
      z.object({
        id_ficha: z.number().int().positive(),
        horario: fecha.nullish(),
        sala: textoOpcional(300),
      }),
    )
    .max(200, 'la agenda admite como máximo 200 proyectos'),
});

const idEnteroQuery = z
  .string()
  .regex(/^\d{1,9}$/, 'debe ser un número de catálogo válido')
  .transform(Number)
  .refine((n) => n >= 1, 'debe ser un número de catálogo válido');

export const fichasPublicasQuery = z.object({
  q: z.string().max(100, 'la búsqueda no puede pasar de 100 caracteres').optional(),
  ciclo: cicloQuery.optional(),
  area: idEnteroQuery.optional(),
  tecnologia: idEnteroQuery.optional(),
  mentor: z.string().max(100, 'el nombre del mentor no puede pasar de 100 caracteres').optional(),
  evento: z
    .string()
    .regex(/^[a-z0-9-]{1,120}$/, 'el evento no es válido')
    .optional(),
  destacados: z
    .enum(['true', 'false', '1', '0'], 'destacados debe ser true o false')
    .transform((v) => v === 'true' || v === '1')
    .optional(),
  orden: z.enum(['relevancia', 'reciente'], 'el orden debe ser relevancia o reciente').optional(),
  page: pagina.optional(),
});
