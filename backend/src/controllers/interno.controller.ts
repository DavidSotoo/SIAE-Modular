import { Request, Response, NextFunction } from 'express';
import { procesarBandeja, mantenimientoDiario } from '../services/correo.service.js';

// Respuestas solo con conteos: nada de direcciones ni contenidos.

export async function procesarCorreosHandler(_req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await procesarBandeja());
  } catch (err) {
    next(err);
  }
}

export async function mantenimientoDiarioHandler(_req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await mantenimientoDiario());
  } catch (err) {
    next(err);
  }
}
