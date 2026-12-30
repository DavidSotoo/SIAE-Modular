// Reglas de negocio que el frontend necesita conocer (deben coincidir con el backend).

// SM-40: equipo de hasta 5 integrantes, incluyendo a quien crea el proyecto.
// Backend: MAX_MEMBERS en backend/src/services/teamRequest.service.ts
export const MAX_INTEGRANTES = 5;

// A quién acudir para quitar una foto pública. Va debajo de las fotos en las
// páginas de evento y de proyecto. Aquí se puede agregar después un correo.
export const CONTACTO_RETIRO_FOTO =
  'Para pedir que se quite una foto, acude a la coordinación de proyectos modulares.';
