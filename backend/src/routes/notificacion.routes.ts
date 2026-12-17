import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import { validateBody, validateParams } from '../middleware/validate.js';
import {
  getAvisosHandler,
  marcarLeidoHandler,
  leerTodosHandler,
  getPreferenciasHandler,
  putPreferenciaHandler,
} from '../controllers/notificacion.controller.js';
import {
  paramsIdAviso,
  paramsTipoPreferencia,
  bodyPreferencia,
} from '../schemas/notificacion.schema.js';

// Cualquier rol con sesión. Solo tocan los avisos y preferencias del
// usuario de la sesión; un id ajeno responde 404.
const router = Router();

// GET /api/notificaciones — últimos 20 avisos y el contador de no leídos
router.get('/notificaciones', authenticate, getAvisosHandler);

// POST /api/notificaciones/leer-todas — marca todos como leídos
router.post('/notificaciones/leer-todas', authenticate, leerTodosHandler);

// GET /api/notificaciones/preferencias — correo activo por tipo (Fase 1)
router.get('/notificaciones/preferencias', authenticate, getPreferenciasHandler);

// PUT /api/notificaciones/preferencias/:tipo — { correo: boolean }
router.put(
  '/notificaciones/preferencias/:tipo',
  authenticate,
  validateParams(paramsTipoPreferencia),
  validateBody(bodyPreferencia),
  putPreferenciaHandler,
);

// PATCH /api/notificaciones/:id/leida — marca un aviso propio como leído
router.patch(
  '/notificaciones/:id/leida',
  authenticate,
  validateParams(paramsIdAviso),
  marcarLeidoHandler,
);

export default router;
