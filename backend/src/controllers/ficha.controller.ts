import type { Request, Response, NextFunction, RequestHandler } from 'express';
import {
  accionCoordinacion,
  aprobarFicha,
  asignarAgenda,
  crearHistorico,
  darConsentimiento,
  enviarMiFicha,
  guardarMiFicha,
  historialConsentimientosCoordinacion,
  listarFichasCoordinacion,
  listarRevisiones,
  obtenerFichaCoordinacion,
  obtenerMiFicha,
  quitarConsentimiento,
  rechazarFicha,
  retirarMiFicha,
  type AccionAdminFicha,
  type Actor,
  type EntradaAgenda,
  type EntradaFicha,
  type EntradaHistorico,
} from '../services/ficha.service.js';
import {
  buscarFichas,
  fichasDestacadas,
  filtrosDisponibles,
  obtenerFichaPublica,
  type FiltrosFichasPublicas,
} from '../services/fichaPublica.service.js';

/** Envuelve un handler async y manda cualquier error al manejador global. */
function manejar(fn: (req: Request, res: Response) => Promise<void>): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    fn(req, res).catch(next);
  };
}

function actor(req: Request): Actor {
  return { id: req.user!.id, rol: req.user!.rol };
}

// ─── Público ───────────────────────────────────────────────────────────────

export const buscarPublicasHandler = manejar(async (req, res) => {
  // validateQuery ya convirtió y validó los tipos.
  res.json(await buscarFichas(req.query as FiltrosFichasPublicas));
});

export const filtrosPublicosHandler = manejar(async (_req, res) => {
  res.json(await filtrosDisponibles());
});

export const obtenerPublicaHandler = manejar(async (req, res) => {
  res.json(await obtenerFichaPublica(String(req.params.slug)));
});

export const destacadosHandler = manejar(async (_req, res) => {
  res.json(await fichasDestacadas());
});

// ─── Alumno ────────────────────────────────────────────────────────────────

export const miFichaHandler = manejar(async (req, res) => {
  res.json(await obtenerMiFicha(req.user!.id));
});

export const guardarMiFichaHandler = manejar(async (req, res) => {
  res.json(await guardarMiFicha(req.user!.id, req.body as EntradaFicha));
});

export const enviarMiFichaHandler = manejar(async (req, res) => {
  res.json(await enviarMiFicha(req.user!.id));
});

export const retirarMiFichaHandler = manejar(async (req, res) => {
  const { motivo } = req.body as { motivo?: string | null };
  res.json(await retirarMiFicha(req.user!.id, motivo));
});

export const darConsentimientoHandler = manejar(async (req, res) => {
  const { referencia } = req.body as { referencia?: string };
  res.json(await darConsentimiento(req.user!.id, referencia));
});

export const quitarConsentimientoHandler = manejar(async (req, res) => {
  res.json(await quitarConsentimiento(req.user!.id));
});

// ─── Mentor y coordinación ─────────────────────────────────────────────────

export const revisionesHandler = manejar(async (req, res) => {
  res.json(await listarRevisiones(actor(req)));
});

export const aprobarHandler = manejar(async (req, res) => {
  res.json(await aprobarFicha(Number(req.params.id), actor(req)));
});

export const rechazarHandler = manejar(async (req, res) => {
  const { motivo } = req.body as { motivo?: string | null };
  res.json(await rechazarFicha(Number(req.params.id), actor(req), motivo));
});

// ─── Coordinación ──────────────────────────────────────────────────────────

export const listarAdminHandler = manejar(async (_req, res) => {
  res.json(await listarFichasCoordinacion());
});

export const obtenerAdminHandler = manejar(async (req, res) => {
  res.json(await obtenerFichaCoordinacion(Number(req.params.id)));
});

export const historialConsentimientosHandler = manejar(async (req, res) => {
  res.json(await historialConsentimientosCoordinacion(Number(req.params.id)));
});

export const crearHistoricoHandler = manejar(async (req, res) => {
  res.status(201).json(await crearHistorico(req.body as EntradaHistorico, actor(req)));
});

export const accionAdminHandler = manejar(async (req, res) => {
  const { accion, comentario } = req.body as { accion: AccionAdminFicha; comentario?: string };
  res.json(await accionCoordinacion(Number(req.params.id), accion, comentario, actor(req)));
});

export const agendaHandler = manejar(async (req, res) => {
  const { proyectos } = req.body as { proyectos: EntradaAgenda[] };
  res.json(await asignarAgenda(Number(req.params.id), proyectos));
});
