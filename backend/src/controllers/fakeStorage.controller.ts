// Endpoints del FakeStorageProvider: hacen las veces de Cloudinary en pruebas
// y desarrollo local. Solo se montan cuando el proveedor activo es el falso,
// y storage/index.ts impide que eso pase en produccion.
import type { Request, Response, NextFunction } from 'express';
import { badRequest, notFound } from '../utils/errors.js';
import type { FakeStorageProvider } from '../storage/fake.provider.js';

export function crearHandlersFake(storage: FakeStorageProvider) {
  return {
    subir(req: Request, res: Response, next: NextFunction) {
      try {
        if (!req.file) throw badRequest('Falta el archivo');
        storage.recibirSubida(req.body as Record<string, unknown>, req.file.buffer);
        res.status(201).json({ public_id: (req.body as { public_id: string }).public_id });
      } catch (err) {
        next(err instanceof Error && !('statusCode' in err) ? badRequest(err.message) : err);
      }
    },

    servir(req: Request, res: Response, next: NextFunction) {
      const archivo = storage.leer(String(req.params.archivo));
      if (!archivo) return next(notFound('Foto no encontrada'));
      // helmet pone Cross-Origin-Resource-Policy: same-origin, y el frontend
      // vive en otro puerto: sin esto el navegador bloquea la imagen.
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.type(archivo.mime).send(archivo.contenido);
    },
  };
}
