import type { Request, Response, NextFunction } from 'express';
import {
  colaDeModeracion,
  emitirFirma,
  moderarFoto,
  registrarFoto,
  solicitarRetiro,
  type AccionModeracion,
  type RegistroFoto,
  type SolicitudFirma,
} from '../services/media.service.js';
import type { FiltroModeracion } from '../models/media.model.js';

export async function firmaHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const { id, rol } = req.user!;
    res.status(201).json(await emitirFirma(req.body as SolicitudFirma, id, rol));
  } catch (err) {
    next(err);
  }
}

export async function registrarHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const { id, rol } = req.user!;
    res.status(201).json(await registrarFoto(req.body as RegistroFoto, id, rol));
  } catch (err) {
    next(err);
  }
}

export async function solicitarRetiroHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const motivo = (req.body as { motivo?: string | null }).motivo;
    const resultado = await solicitarRetiro(
      Number(req.params.id),
      motivo,
      req.user?.id ?? null,
      req.ip ?? null,
    );
    res.status(202).json({
      resultado,
      message:
        resultado === 'oculta'
          ? 'La foto se ocultó y la coordinación revisará tu solicitud.'
          : 'Recibimos tu solicitud. La coordinación la revisará pronto; mientras tanto la foto sigue visible.',
    });
  } catch (err) {
    next(err);
  }
}

export async function colaModeracionHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const estado = (req.query.estado as FiltroModeracion | undefined) ?? 'pendiente';
    res.json(await colaDeModeracion(estado));
  } catch (err) {
    next(err);
  }
}

export async function moderarHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const { accion, comentario } = req.body as {
      accion: AccionModeracion;
      comentario?: string | null;
    };
    res.json(await moderarFoto(Number(req.params.id), accion, req.user!.id, comentario));
  } catch (err) {
    next(err);
  }
}
