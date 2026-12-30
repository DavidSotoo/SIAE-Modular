// Configuracion compartida entre playwright.config.ts, la siembra y las pruebas.
export const E2E = {
  backendPort: 4100,
  // 5188 esta en la lista de origenes de desarrollo que acepta el CORS del backend.
  frontendPort: 5188,
  get backendUrl() {
    return `http://localhost:${this.backendPort}`;
  },
  get frontendUrl() {
    return `http://localhost:${this.frontendPort}`;
  },
  // Por defecto, la base de docker-compose; en CI se sobrescribe con DATABASE_URL.
  databaseUrl:
    process.env.DATABASE_URL ??
    'postgresql://siae_admin:siae_dev_password@127.0.0.1:15432/siae_modular',
  jwtSecret: process.env.E2E_JWT_SECRET ?? 'secreto_solo_para_e2e',
} as const;

/**
 * Usuarios de prueba. El prefijo 98 en el codigo y "E2E-" en el nombre los
 * aislan de los datos reales y de las pruebas de backend (que usan 99).
 */
export const USUARIOS = {
  alumnaConProyecto: { codigo: '980000001', nombre: 'E2E-Ana Alumna', rol: 'alumno' },
  alumnoSinProyecto: { codigo: '980000002', nombre: 'E2E-Beto Alumno', rol: 'alumno' },
  mentor: { codigo: '980000101', nombre: 'E2E-Mario Mentor', rol: 'mentor' },
  admin: { codigo: '980000201', nombre: 'E2E-Admin', rol: 'admin' },
  // Dos alumnos sin codigo CUCEI (primer login con Google): uno para auditar
  // la vista y otro para completar el perfil, asi el orden no importa.
  onboardingAuditoria: { codigo: null, nombre: 'E2E-Onboarding Auditoria', rol: 'alumno' },
  onboardingFlujo: { codigo: null, nombre: 'E2E-Onboarding Flujo', rol: 'alumno' },
  // Equipo de la vitrina (Fase 2): proyecto Registrado con E2E-Mario Mentor.
  alumnaVitrina: { codigo: '980000003', nombre: 'E2E-Vera Vitrina', rol: 'alumno' },
  companeroVitrina: { codigo: '980000004', nombre: 'E2E-Carlos Compañero', rol: 'alumno' },
  // Equipo propio de los avisos de la vitrina (notificaciones Fase 2), con
  // su propio mentor: así su flujo no choca con el de vitrina-fichas.
  alumnaAvisos: { codigo: '980000005', nombre: 'E2E-Alma Avisos', rol: 'alumno' },
  companeroAvisos: { codigo: '980000006', nombre: 'E2E-Bruno Avisos', rol: 'alumno' },
  mentorAvisos: { codigo: '980000102', nombre: 'E2E-Marta Mentora Avisos', rol: 'mentor' },
  // Equipo de la aprobación por contenido (#36), con su propio mentor.
  alumnaContenido: { codigo: '980000007', nombre: 'E2E-Inés Contenido', rol: 'alumno' },
  companeroContenido: { codigo: '980000008', nombre: 'E2E-Jorge Contenido', rol: 'alumno' },
  mentorContenido: { codigo: '980000103', nombre: 'E2E-Nora Mentora Contenido', rol: 'mentor' },
  // Equipo de tres para la mayoría (aprobacion-mayoria.spec.ts), con su propio
  // mentor y una persona invitada que todavía no se une.
  alumnaMayoria: { codigo: '980000009', nombre: 'E2E-Lía Mayoría', rol: 'alumno' },
  companeroMayoria: { codigo: '980000010', nombre: 'E2E-Mateo Mayoría', rol: 'alumno' },
  terceraMayoria: { codigo: '980000011', nombre: 'E2E-Olga Mayoría', rol: 'alumno' },
  invitadoMayoria: { codigo: '980000012', nombre: 'E2E-Quique Invitado', rol: 'alumno' },
  mentorMayoria: { codigo: '980000104', nombre: 'E2E-Pablo Mentor Mayoría', rol: 'mentor' },
} as const;

export type ClaveUsuario = keyof typeof USUARIOS;

export const TITULO_PROYECTO = 'E2E-Sistema de monitoreo de laboratorios';

/** Foto de perfil del alumno sin proyecto; las pruebas siempre la responden con 404. */
export const FOTO_ROTA = 'https://lh3.googleusercontent.com/e2e-foto-rota';

/** Codigo que captura el alumno de onboarding durante la prueba. */
export const CODIGO_ONBOARDING = '980000777';

/** Archivo donde la siembra deja las sesiones (id, token) de cada usuario. */
export const ARCHIVO_SESIONES = 'e2e/.sesiones.json';

/** Eventos de la vitrina sembrados para las pruebas (titulo con prefijo E2E-). */
export const EVENTOS_E2E = {
  pasado: { slug: 'e2e-feria-pasada', titulo: 'E2E-Feria pasada' },
  proximo: { slug: 'e2e-demo-day-proximo', titulo: 'E2E-Demo day próximo' },
  /** Un taller con una sola foto, que la coordinación retira en vitrina.spec.ts. */
  retiro: { slug: 'e2e-galeria-para-retiro', titulo: 'E2E-Galería para retiro' },
} as const;

/** Vitrina de proyectos (Fase 2). */
export const VITRINA_E2E = {
  proyecto: { titulo: 'E2E-Proyecto vitrina', folio: 'E2E-V001' },
  /** Histórico publicado (sin nombres), con foto y en la agenda del evento pasado. */
  historico: {
    slug: 'e2e-robot-clasificador-historico',
    nombre: 'E2E-Robot clasificador histórico',
    integrantes: 'Persona Oculta Uno',
  },
  /** Equipo de los avisos (notificaciones-vitrina.spec.ts): Registrado, con mentorAvisos. */
  avisos: {
    proyecto: { titulo: 'E2E-Proyecto avisos vitrina', folio: 'E2E-V002' },
    ficha: {
      nombre: 'E2E-Bitácora de avisos del laboratorio',
      slug: 'e2e-bitacora-de-avisos-del-laboratorio',
    },
  },
  /** Equipo de la aprobación por contenido (consentimiento-contenido.spec.ts). */
  contenido: {
    proyecto: { titulo: 'E2E-Proyecto consentimiento por contenido', folio: 'E2E-V003' },
    ficha: { nombre: 'E2E-Reservas de cubículos de estudio' },
  },
  /** Equipo de tres (aprobacion-mayoria.spec.ts). */
  mayoria: {
    proyecto: { titulo: 'E2E-Proyecto aprobación por mayoría', folio: 'E2E-V004' },
    ficha: { nombre: 'E2E-Huerto con riego automático', slug: 'e2e-huerto-con-riego-automatico' },
  },
  /** La ficha que el equipo crea y publica durante la prueba. */
  ficha: {
    nombre: 'E2E-Gestión de préstamos del laboratorio',
    slug: 'e2e-gestion-de-prestamos-del-laboratorio',
  },
} as const;

/** Motivo de retiro sembrado con HTML, para comprobar que se escapa. */
export const MOTIVO_RETIRO_E2E = 'Lo pidió por correo: <b>soy yo</b> en la foto';
