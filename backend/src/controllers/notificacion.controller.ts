import { Request, Response, NextFunction } from 'express';
import {
  listarAvisos,
  marcarAvisoLeido,
  marcarTodosLeidos,
  listarPreferencias,
  guardarPreferencia,
} from '../services/notificacion.service.js';
import type { TipoFase1 } from '../config/notificaciones.js';

// Todo usa req.user.id: nunca se acepta un id de usuario del cliente.

export async function getAvisosHandler(req: Request, res: Response, next: NextFunction) {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await listarAvisos(req.user!.id));
  } catch (err) {
    next(err);
  }
}

export async function marcarLeidoHandler(req: Request, res: Response, next: NextFunction) {
  try {
    await marcarAvisoLeido(Number(req.params.id), req.user!.id);
    res.status(204).end();
  } catch (err) {
    next(err);
  }
}

export async function leerTodosHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actualizadas = await marcarTodosLeidos(req.user!.id);
    res.json({ actualizadas });
  } catch (err) {
    next(err);
  }
}

export async function getPreferenciasHandler(req: Request, res: Response, next: NextFunction) {
  try {
    res.json({ preferencias: await listarPreferencias(req.user!.id) });
  } catch (err) {
    next(err);
  }
}

export async function putPreferenciaHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const tipo = req.params.tipo as TipoFase1; // ya validado con zod
    const { correo } = req.body as { correo: boolean };
    await guardarPreferencia(req.user!.id, tipo, correo);
    res.json({ tipo, correo });
  } catch (err) {
    next(err);
  }
}
