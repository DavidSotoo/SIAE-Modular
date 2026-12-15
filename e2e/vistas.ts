// Vistas que recorren las auditorías (axe y nombres accesibles), con el
// usuario sembrado que entra a cada una.
import { EVENTOS_E2E, VITRINA_E2E, type ClaveUsuario } from './entorno.js';

export const VISTAS: { nombre: string; ruta: string; usuario: ClaveUsuario }[] = [
  { nombre: 'Perfil (alumno)', ruta: '/#/perfil', usuario: 'alumnaConProyecto' },
  { nombre: 'Buscar equipo', ruta: '/#/equipo', usuario: 'alumnoSinProyecto' },
  { nombre: 'Mi proyecto', ruta: '/#/proyecto', usuario: 'alumnaConProyecto' },
  { nombre: 'Buscar asesor', ruta: '/#/asesores', usuario: 'alumnaConProyecto' },
  { nombre: 'Panel de asesor', ruta: '/#/mentor', usuario: 'mentor' },
  { nombre: 'Panel admin', ruta: '/#/admin', usuario: 'admin' },
  { nombre: 'Completar perfil', ruta: '/#/completar-perfil', usuario: 'onboardingAuditoria' },
  { nombre: 'Eventos (coordinación)', ruta: '/#/admin/eventos', usuario: 'admin' },
  { nombre: 'Moderación de fotos', ruta: '/#/admin/moderacion', usuario: 'admin' },
  { nombre: 'Mi vitrina (alumno)', ruta: '/#/mi-vitrina', usuario: 'alumnaVitrina' },
  { nombre: 'Revisiones de vitrina (mentor)', ruta: '/#/revisiones-vitrina', usuario: 'mentor' },
  { nombre: 'Fichas de la vitrina (coordinación)', ruta: '/#/admin/fichas', usuario: 'admin' },
];

// Paginas publicas: se auditan sin sesion, como las ve un visitante.
export const VISTAS_PUBLICAS: { nombre: string; ruta: string }[] = [
  { nombre: 'Eventos (público)', ruta: '/eventos' },
  { nombre: 'Detalle de evento (público)', ruta: `/eventos/${EVENTOS_E2E.pasado.slug}` },
  { nombre: 'Vitrina de proyectos (público)', ruta: '/vitrina' },
  {
    nombre: 'Ficha de proyecto (público)',
    ruta: `/vitrina/proyectos/${VITRINA_E2E.historico.slug}`,
  },
];
