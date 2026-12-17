import { createHash, timingSafeEqual } from 'node:crypto';
import { Request, Response, NextFunction } from 'express';

/**
 * Exige `Authorization: Bearer <CRON_SECRET>`, que Vercel manda en cada
 * ejecución de Schedules (path) y de Cron Jobs. Sin CRON_SECRET configurado,
 * o con cualquier otro valor, responde 401. La comparación es en tiempo
 * constante (sobre los hash, para no filtrar la longitud).
 */
export function exigirSecretoCron(req: Request, res: Response, next: NextFunction): void {
  const secreto = process.env.CRON_SECRET?.trim();
  const cabecera = req.headers.authorization ?? '';
  if (secreto) {
    const esperado = createHash('sha256').update(`Bearer ${secreto}`).digest();
    const recibido = createHash('sha256').update(cabecera).digest();
    if (timingSafeEqual(esperado, recibido)) return next();
  }
  res.status(401).json({ error: 'No autorizado', code: 'UNAUTHORIZED' });
}
