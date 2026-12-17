import 'dotenv/config';
import './config/zodEspanol.js';
import express, { Request, Response, NextFunction, RequestHandler } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { AppError } from './utils/errors.js';
import { limitadorGeneral, limitadorLogin } from './middleware/rateLimit.js';

import catalogRoutes from './routes/catalog.routes.js';
import studentRoutes from './routes/student.routes.js';
import teamRequestRoutes from './routes/teamRequest.routes.js';
import advisorRoutes from './routes/advisor.routes.js';
import advisorRequestRoutes from './routes/advisorRequest.routes.js';
import projectRoutes from './routes/project.routes.js';
import authRoutes from './routes/auth.routes.js';
import adminRoutes from './routes/admin.routes.js';
import vitrinaRoutes from './routes/vitrina.routes.js';
import notificacionRoutes from './routes/notificacion.routes.js';
import internoRoutes from './routes/interno.routes.js';
import { iniciarCorreo } from './email/index.js';
import { obtenerStorage } from './storage/index.js';
import { salDeIp } from './services/retiroLimites.service.js';
import { validarJwtSecret } from './config/jwtSecret.js';

// Falla al arrancar en produccion si JWT_SECRET falta, es un valor de ejemplo
// o mide menos de 32 caracteres (issue #29); fuera de produccion solo avisa.
validarJwtSecret();
// Falla al arrancar (no en la primera subida) si el almacenamiento de fotos
// esta mal configurado: en produccion exige Cloudinary con sus credenciales.
obtenerStorage();
// Igual con la sal del hash de IPs de los retiros: obligatoria en produccion.
salDeIp();
// Correo de notificaciones: no arranca en Preview con Gmail (datos reales);
// en produccion sin Gmail arranca y solo avisa (los correos esperan).
iniciarCorreo();

const app = express();

// ─── Middlewares globales ─────────────────────────────────────────────────
// helmet trae sus propios tipos con un `exports` sin condición "types", así
// que la resolución de su default export varía por entorno: local y CI lo
// ven como función, pero el build de Vercel lo tomaba como el namespace del
// módulo ("has no call signatures"). El cast vía unknown hace el build
// robusto en cualquier entorno sin cambiar el comportamiento en ejecución.
app.use((helmet as unknown as () => RequestHandler)());

// Origenes permitidos. En desarrollo basta con los puertos locales de Vite;
// en produccion CORS_ORIGINS debe traer la URL real (separadas por coma).
const DEV_ORIGINS = ['http://localhost:5173', 'http://localhost:5188', 'http://localhost:5199'];
const allowedOrigins = (process.env.CORS_ORIGINS ?? '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

if (allowedOrigins.length === 0) {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('CORS_ORIGINS es obligatorio en produccion');
  }
  allowedOrigins.push(...DEV_ORIGINS);
}

app.use(
  cors({
    origin: (origin, cb) => {
      // Sin cabecera Origin (curl, health checks, apps nativas) no es una
      // peticion de navegador sujeta a CORS: no hay sesion que proteger.
      if (!origin) return cb(null, true);
      cb(null, allowedOrigins.includes(origin));
    },
  }),
);

app.use(express.json({ limit: '100kb' }));

// ─── Limites de peticiones por IP ─────────────────────────────────────────
// En produccion la app corre detras del proxy de Vercel, asi que hay que
// confiar en exactamente un salto para leer la IP real de X-Forwarded-For.
// Confiar en todos permitiria falsificar la IP y esquivar el limite.
if (process.env.NODE_ENV === 'production') {
  app.set('trust proxy', 1);
}

// Las pruebas lanzan cientos de peticiones desde la misma IP; el limitador
// se cubre aparte en tests/rateLimit.test.ts con su propio contador.
if (process.env.NODE_ENV !== 'test') {
  app.use('/api/auth/google', limitadorLogin);
  app.use('/api', limitadorGeneral);
}

// ─── Rutas ───────────────────────────────────────────────────────────────
app.use('/api', authRoutes);
app.use('/api', catalogRoutes);
app.use('/api', studentRoutes);
app.use('/api', teamRequestRoutes);
app.use('/api', advisorRoutes);
app.use('/api', advisorRequestRoutes);
app.use('/api', projectRoutes);
app.use('/api', vitrinaRoutes);
app.use('/api', adminRoutes);
app.use('/api', notificacionRoutes);
app.use('/api', internoRoutes);

// Health check
app.get('/health', (_req, res) => res.json({ status: 'ok' }));

// ─── Manejador global de errores ─────────────────────────────────────────

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof AppError) {
    return res.status(err.statusCode).json({ ...err.datos, error: err.message, code: err.code });
  }
  console.error('[Unhandled error]', err);
  res.status(500).json({ error: 'Error interno del servidor' });
});

export default app;
