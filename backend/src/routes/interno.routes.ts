import { Router } from 'express';
import { exigirSecretoCron } from '../middleware/secretoCron.js';
import {
  procesarCorreosHandler,
  mantenimientoDiarioHandler,
} from '../controllers/interno.controller.js';

// Rutas del proceso programado (backend/vercel.json). Las llama Vercel con
// Authorization: Bearer <CRON_SECRET>; cualquier otra petición recibe 401.
//
// Cálculo del horario (vercel.json no admite comentarios):
// - Schedule "correos-reintentos": "*/15 7-22 * * *" con timezone
//   America/Mexico_City (Guadalajara; sin horario de verano desde 2022, UTC-6
//   todo el año). Corre a las 7:00, 7:15 ... 22:45; en Hobby cada ejecución
//   arranca dentro de una ventana de 15 min, así que la última termina a más
//   tardar a las 23:00. En UTC equivale a "*/15 13-23,0-4 * * *".
//   16 h x 4 = 64 ejecuciones al día; 64 x 31 = 1 984 al mes, de las 5 000
//   que Hobby permite por equipo. Fuera de ese horario los reintentos esperan
//   a la mañana (el envío inmediato no depende del horario).
// - Cron Job diario: "0 13 * * *" (UTC, los Cron Jobs no tienen zona) = 7:00
//   en Guadalajara; en Hobby puede llegar en cualquier minuto de esa hora.
const router = Router();

// Cualquier método: sin el secreto siempre es 401. Schedules (cada 15 min,
// 7:00-22:45 en Guadalajara) manda POST; el Cron Job diario manda GET; desde
// el panel de Vercel se pueden lanzar a mano.
router.all('/interno/correos/procesar', exigirSecretoCron, procesarCorreosHandler);
router.all('/interno/mantenimiento-diario', exigirSecretoCron, mantenimientoDiarioHandler);

export default router;
