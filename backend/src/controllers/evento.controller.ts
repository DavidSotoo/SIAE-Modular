import type { Request, Response, NextFunction } from 'express';
import {
  actualizarEvento,
  archivarEvento,
  eliminarEventoNuncaPublicado,
  crearEvento,
  listarEventosCoordinacion,
  listarEventosPublicos,
  obtenerEventoCoordinacion,
  obtenerEventoPublico,
  publicarEvento,
  type EntradaEvento,
  type FiltrosPublicos,
} from '../services/evento.service.js';

// ─── Publico ───────────────────────────────────────────────────────────────

export async function listarPublicosHandler(req: Request, res: Response, next: NextFunction) {
  try {
    // validateQuery ya convirtio y valido los tipos.
    res.json(await listarEventosPublicos(req.query as FiltrosPublicos));
  } catch (err) {
    next(err);
  }
}

export async function obtenerPublicoHandler(req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await obtenerEventoPublico(String(req.params.slug)));
  } catch (err) {
    next(err);
  }
}

// ─── Coordinacion ──────────────────────────────────────────────────────────

export async function listarAdminHandler(_req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await listarEventosCoordinacion());
  } catch (err) {
    next(err);
  }
}

export async function obtenerAdminHandler(req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await obtenerEventoCoordinacion(Number(req.params.id)));
  } catch (err) {
    next(err);
  }
}

export async function crearHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const evento = await crearEvento(req.body as EntradaEvento, req.user!.id);
    res.status(201).json(evento);
  } catch (err) {
    next(err);
  }
}

export async function actualizarHandler(req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await actualizarEvento(Number(req.params.id), req.body as EntradaEvento));
  } catch (err) {
    next(err);
  }
}

export async function publicarHandler(req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await publicarEvento(Number(req.params.id), req.user!.id));
  } catch (err) {
    next(err);
  }
}

/** DELETE archiva: el evento no se borra, solo se oculta del sitio publico. */
export async function archivarHandler(req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await archivarEvento(Number(req.params.id), req.user!.id));
  } catch (err) {
    next(err);
  }
}

/** Elimina de verdad un evento que nunca se publicó (409 si alguna vez lo estuvo). */
export async function eliminarHandler(req: Request, res: Response, next: NextFunction) {
  try {
    await eliminarEventoNuncaPublicado(Number(req.params.id), req.user!.id);
    res.status(204).end();
  } catch (err) {
    next(err);
  }
}
