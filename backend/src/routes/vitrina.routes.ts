// Rutas de Vitrina y Eventos (Fase 1).
//
//   Publicas (sin sesion):   GET  /public/eventos, /public/eventos/:slug
//                            POST /media/:id/solicitar-retiro  (limites por IP y
//                            por evento en Postgres; ver retiroLimites.service)
//   Coordinacion (admin):    /admin/eventos..., /admin/media...
//   Subida (admin):          POST /media/firma, POST /media. requireRole y,
//                            ademas, el service valida el rol (defensa en
//                            profundidad). La Fase 2 abrira la subida a alumnos
//                            a proposito, cambiando ambos.
import { Router } from 'express';
import multer from 'multer';
import { authenticate, authenticateOptional, requireRole } from '../middleware/auth.js';
import { validateBody, validateParams, validateQuery } from '../middleware/validate.js';
import {
  actualizarHandler,
  archivarHandler,
  crearHandler,
  listarAdminHandler,
  listarPublicosHandler,
  obtenerAdminHandler,
  obtenerPublicoHandler,
  publicarHandler,
} from '../controllers/evento.controller.js';
import {
  colaModeracionHandler,
  firmaHandler,
  moderarHandler,
  registrarHandler,
  solicitarRetiroHandler,
} from '../controllers/media.controller.js';
import { crearHandlersFake } from '../controllers/fakeStorage.controller.js';
import {
  eventoBody,
  eventosPublicosQuery,
  firmaBody,
  moderacionQuery,
  moderarBody,
  paramsIdEvento,
  paramsIdMedia,
  paramsSlug,
  registrarMediaBody,
  solicitarRetiroBody,
} from '../schemas/vitrina.schema.js';
import { obtenerStorage } from '../storage/index.js';
import { FakeStorageProvider } from '../storage/fake.provider.js';
import { MAX_BYTES_FOTO } from '../storage/storageProvider.js';
import { badRequest } from '../utils/errors.js';

const router = Router();

// ─── Publico ───────────────────────────────────────────────────────────────
router.get('/public/eventos', validateQuery(eventosPublicosQuery), listarPublicosHandler);
router.get('/public/eventos/:slug', validateParams(paramsSlug), obtenerPublicoHandler);

// El limite de retiros NO es un middleware en memoria: en Vercel cada
// instancia tendria su propio contador. Lo aplica media.service en Postgres.
router.post(
  '/media/:id/solicitar-retiro',
  authenticateOptional,
  validateParams(paramsIdMedia),
  validateBody(solicitarRetiroBody),
  solicitarRetiroHandler,
);

// ─── Coordinacion ──────────────────────────────────────────────────────────
const admin = Router();
admin.use(authenticate, requireRole('admin'));

admin.get('/eventos', listarAdminHandler);
admin.post('/eventos', validateBody(eventoBody), crearHandler);
admin.get('/eventos/:id', validateParams(paramsIdEvento), obtenerAdminHandler);
admin.put(
  '/eventos/:id',
  validateParams(paramsIdEvento),
  validateBody(eventoBody),
  actualizarHandler,
);
admin.delete('/eventos/:id', validateParams(paramsIdEvento), archivarHandler);
admin.post('/eventos/:id/publicar', validateParams(paramsIdEvento), publicarHandler);
admin.get('/media', validateQuery(moderacionQuery), colaModeracionHandler);
admin.patch('/media/:id', validateParams(paramsIdMedia), validateBody(moderarBody), moderarHandler);

router.use('/admin', admin);

// ─── Subida (solo coordinacion en la Fase 1) ───────────────────────────────
router.post(
  '/media/firma',
  authenticate,
  requireRole('admin'),
  validateBody(firmaBody),
  firmaHandler,
);
router.post(
  '/media',
  authenticate,
  requireRole('admin'),
  validateBody(registrarMediaBody),
  registrarHandler,
);

// ─── Almacenamiento falso (solo pruebas y desarrollo) ──────────────────────
const storage = obtenerStorage();
if (storage instanceof FakeStorageProvider) {
  const fake = crearHandlersFake(storage);
  const subida = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_BYTES_FOTO },
  });
  router.post(
    '/media/fake-subida',
    (req, res, next) =>
      subida.single('file')(req, res, (err: unknown) =>
        err ? next(badRequest(err instanceof Error ? err.message : 'Subida invalida')) : next(),
      ),
    fake.subir,
  );
  router.get('/media/fake/:archivo', fake.servir);
}

export default router;
