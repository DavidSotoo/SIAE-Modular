// Vistas que recorren las auditorías (axe y nombres accesibles), con el
// usuario sembrado que entra a cada una.
import { EVENTOS_E2E, VITRINA_E2E, type ClaveUsuario } from './entorno.js';

/** `titulo`: lo que debe decir la pestaña, antes de " · SIAE CUCEI". */
export const VISTAS: { nombre: string; ruta: string; usuario: ClaveUsuario; titulo: string }[] = [
  {
    nombre: 'Perfil (alumno)',
    ruta: '/#/perfil',
    usuario: 'alumnaConProyecto',
    titulo: 'Mi perfil',
  },
  {
    nombre: 'Buscar equipo',
    ruta: '/#/equipo',
    usuario: 'alumnoSinProyecto',
    titulo: 'Buscar equipo',
  },
  {
    nombre: 'Mi proyecto',
    ruta: '/#/proyecto',
    usuario: 'alumnaConProyecto',
    titulo: 'Mi proyecto',
  },
  {
    nombre: 'Buscar asesor',
    ruta: '/#/asesores',
    usuario: 'alumnaConProyecto',
    titulo: 'Buscar asesor',
  },
  { nombre: 'Panel de asesor', ruta: '/#/mentor', usuario: 'mentor', titulo: 'Panel de asesor' },
  { nombre: 'Panel admin', ruta: '/#/admin', usuario: 'admin', titulo: 'Panel administrativo' },
  {
    nombre: 'Completar perfil',
    ruta: '/#/completar-perfil',
    usuario: 'onboardingAuditoria',
    titulo: 'Completa tu perfil',
  },
  {
    nombre: 'Eventos (coordinación)',
    ruta: '/#/admin/eventos',
    usuario: 'admin',
    titulo: 'Eventos',
  },
  {
    nombre: 'Moderación de fotos',
    ruta: '/#/admin/moderacion',
    usuario: 'admin',
    titulo: 'Moderación de fotos',
  },
  {
    nombre: 'Mi vitrina (alumno)',
    ruta: '/#/mi-vitrina',
    usuario: 'alumnaVitrina',
    titulo: 'Mi vitrina',
  },
  {
    nombre: 'Revisiones de vitrina (mentor)',
    ruta: '/#/revisiones-vitrina',
    usuario: 'mentor',
    titulo: 'Revisiones de vitrina',
  },
  {
    nombre: 'Fichas de la vitrina (coordinación)',
    ruta: '/#/admin/fichas',
    usuario: 'admin',
    titulo: 'Fichas de la vitrina',
  },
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
