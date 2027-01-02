// Reglas de negocio que el frontend necesita conocer (deben coincidir con el backend).

// SM-40: equipo de hasta 5 integrantes, incluyendo a quien crea el proyecto.
// Backend: MAX_MEMBERS en backend/src/services/teamRequest.service.ts
export const MAX_INTEGRANTES = 5;

// Correo del equipo de SIAE-Modular: recibe solicitudes y es el remitente de
// los avisos. Debe coincidir con EMAIL_FROM del backend en Production. Es el
// único lugar del frontend con la dirección.
export const CORREO_CONTACTO = 'siaumodular@gmail.com';

// A quién acudir para quitar una foto pública. Va debajo de las fotos en las
// páginas de evento y de proyecto. Es HTML fijo (lleva un enlace mailto) y se
// inserta sin escapar: no debe incluir datos de usuarios.
export const CONTACTO_RETIRO_FOTO =
  'Para pedir que se quite una foto, escribe al equipo de SIAE-Modular a ' +
  `<a class="enlace-correo" href="mailto:${CORREO_CONTACTO}">${CORREO_CONTACTO}</a> ` +
  'o acude a la coordinación de proyectos modulares.';
