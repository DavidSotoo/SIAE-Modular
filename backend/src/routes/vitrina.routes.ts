// Rutas de Vitrina y Eventos (Fases 1 y 2).
//
//   Publicas (sin sesion):   GET  /public/eventos, /public/eventos/:slug (con agenda)
//                            GET  /public/fichas, /public/fichas/filtros,
//                                 /public/fichas/:slug, /public/destacados
//                            POST /media/:id/solicitar-retiro  (limites por IP y
//                            por evento en Postgres; ver retiroLimites.service)
//   Alumno:                  /vitrina/mi-ficha... (su equipo; el service lo valida)
//   Mentor y coordinacion:   /vitrina/revisiones, /vitrina/fichas/:id/aprobar|rechazar
//                            (el service exige ser el mentor asignado o admin)
//   Coordinacion (admin):    /admin/eventos..., /admin/media..., /admin/fichas...
//   Subida (admin, alumno):  POST /media/firma, POST /media. Abierta al alumno a
//                            proposito en la Fase 2, solo para la ficha de su
//                            equipo: requireRole con la lista explicita y, ademas,
//                            el service valida rol y propiedad (un alumno nunca
//                            sube a un evento ni a la ficha de otro equipo).
import { Router } from 'express';
import multer from 'multer';
import {
  authenticate,
  authenticateOptional,
  requireOnboarded,
  requireRole,
} from '../middleware/auth.js';
import { validateBody, validateParams, validateQuery } from '../middleware/validate.js';
import {
  actualizarHandler,
  archivarHandler,
  eliminarHandler,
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
import {
  accionAdminHandler,
  agendaHandler,
  aprobarHandler,
  buscarPublicasHandler,
  crearHistoricoHandler,
  darConsentimientoHandler,
  destacadosHandler,
  enviarMiFichaHandler,
  filtrosPublicosHandler,
  guardarMiFichaHandler,
  historialConsentimientosHandler,
  listarAdminHandler as listarFichasAdminHandler,
  miFichaHandler,
  obtenerAdminHandler as obtenerFichaAdminHandler,
  obtenerPublicaHandler,
  quitarConsentimientoHandler,
  rechazarHandler,
  retirarMiFichaHandler,
  revisionesHandler,
} from '../controllers/ficha.controller.js';
import { crearHandlersFake } from '../controllers/fakeStorage.controller.js';
import {
  accionFichaBody,
  agendaBody,
  eventoBody,
  eventosPublicosQuery,
  fichaBody,
  fichasPublicasQuery,
  firmaBody,
  historicoBody,
  motivoBody,
  consentimientoBody,
  paramsIdFicha,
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
router.get('/public/fichas', validateQuery(fichasPublicasQuery), buscarPublicasHandler);
// Antes de /:slug: "filtros" tambien cumple el formato de un slug.
router.get('/public/fichas/filtros', filtrosPublicosHandler);
router.get('/public/fichas/:slug', validateParams(paramsSlug), obtenerPublicaHandler);
router.get('/public/destacados', destacadosHandler);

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
// Borrado real, solo de eventos que nunca se publicaron. Va en el router de
// coordinación (authenticate + requireRole('admin')) y además se declara
// aquí el rol, para que mover la línea a otro router no lo deje abierto.
admin.post(
  '/eventos/:id/eliminar',
  requireRole('admin'),
  validateParams(paramsIdEvento),
  eliminarHandler,
);
admin.get('/media', validateQuery(moderacionQuery), colaModeracionHandler);
admin.patch('/media/:id', validateParams(paramsIdMedia), validateBody(moderarBody), moderarHandler);
admin.put(
  '/eventos/:id/proyectos',
  validateParams(paramsIdEvento),
  validateBody(agendaBody),
  agendaHandler,
);
admin.get('/fichas', listarFichasAdminHandler);
admin.post('/fichas', validateBody(historicoBody), crearHistoricoHandler);
admin.get('/fichas/:id', validateParams(paramsIdFicha), obtenerFichaAdminHandler);
// Historial de consentimientos: solo la coordinación (el router exige admin).
admin.get(
  '/fichas/:id/consentimientos',
  validateParams(paramsIdFicha),
  historialConsentimientosHandler,
);
admin.patch(
  '/fichas/:id',
  validateParams(paramsIdFicha),
  validateBody(accionFichaBody),
  accionAdminHandler,
);

router.use('/admin', admin);

// ─── Fichas: alumno ────────────────────────────────────────────────────────
const alumno = Router();
alumno.use(authenticate, requireRole('alumno'), requireOnboarded);

alumno.get('/', miFichaHandler);
alumno.put('/', validateBody(fichaBody), guardarMiFichaHandler);
alumno.post('/enviar', enviarMiFichaHandler);
alumno.post('/retirar', validateBody(motivoBody), retirarMiFichaHandler);
alumno.post('/consentimiento', validateBody(consentimientoBody), darConsentimientoHandler);
alumno.delete('/consentimiento', quitarConsentimientoHandler);

// Montado en su propia ruta: el use() de arriba no debe alcanzar a
// /vitrina/revisiones (un mentor recibiria el 403 de alumno).
router.use('/vitrina/mi-ficha', alumno);

// ─── Fichas: mentor y coordinacion ─────────────────────────────────────────
const revision = Router();
revision.use(authenticate, requireRole('mentor', 'admin'));

revision.get('/revisiones', revisionesHandler);
revision.post('/fichas/:id/aprobar', validateParams(paramsIdFicha), aprobarHandler);
revision.post(
  '/fichas/:id/rechazar',
  validateParams(paramsIdFicha),
  validateBody(motivoBody),
  rechazarHandler,
);

router.use('/vitrina', revision);

// ─── Subida (coordinacion; alumno solo para la ficha de su equipo) ─────────
router.post(
  '/media/firma',
  authenticate,
  requireRole('admin', 'alumno'),
  validateBody(firmaBody),
  firmaHandler,
);
router.post(
  '/media',
  authenticate,
  requireRole('admin', 'alumno'),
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
        // Los mensajes de multer vienen en inglés ("File too large").
        err
          ? next(
              badRequest(
                err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE'
                  ? 'El archivo excede el tamaño máximo'
                  : 'La subida no es válida',
              ),
            )
          : next(),
      ),
    fake.subir,
  );
  router.get('/media/fake/:archivo', fake.servir);
}

export default router;
