// Plantillas de los correos de notificación: asunto, HTML y texto plano, en
// español. Un solo botón, el enlace también escrito, 600 px de ancho como
// máximo y estilos en línea (los clientes de correo ignoran <style>).
//
// Todo el texto (título, cuerpo con el comentario del mentor, nombre) se
// escapa. El enlace es APP_URL + una ruta interna validada: nada que escriba
// un usuario termina en un href.
import {
  esRutaInterna,
  RUTA_PREFERENCIAS,
  type TipoNotificacion,
} from '../config/notificaciones.js';

export interface DatosCorreo {
  tipo: TipoNotificacion;
  titulo: string;
  cuerpo: string;
  enlace: string;
  /** Nombre del destinatario (para el saludo). */
  nombre: string;
}

export interface CorreoArmado {
  asunto: string;
  html: string;
  texto: string;
}

const COLOR_MARCA = '#003366';
const COLOR_TEXTO = '#1f2937';
const COLOR_SECUNDARIO = '#4b5563';
const FUENTE = "Arial, 'Helvetica Neue', Helvetica, sans-serif";

/** Texto del botón según el tipo (y el destino, para la coordinación). */
export function textoBoton(tipo: TipoNotificacion, enlace: string): string {
  switch (tipo) {
    case 'protocolo_enviado':
      return 'Revisar el protocolo';
    case 'protocolo_correccion':
      return 'Ver las correcciones';
    case 'protocolo_validado':
      return enlace.startsWith('#/admin') ? 'Abrir el panel de coordinación' : 'Ver mi proyecto';
    case 'proyecto_registrado':
      return 'Ver mi proyecto';
    case 'asesoria_solicitada':
      return 'Ver la solicitud';
    case 'asesoria_respondida':
      return 'Ver mi proyecto';
    case 'ficha_consentimiento_pendiente':
      return 'Responder en Mi vitrina';
    case 'ficha_en_revision':
      return 'Revisar la ficha';
    case 'ficha_publicada':
      return 'Ver la ficha publicada';
    case 'ficha_cambios':
      return 'Ver los cambios pedidos';
    case 'ficha_retirada':
      return 'Abrir Mi vitrina';
    default:
      return 'Abrir SIAE';
  }
}

export function escaparHtml(texto: string): string {
  return texto
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** APP_URL + ruta interna. Lanza si la ruta no es interna (defensa extra al CHECK). */
export function urlAbsoluta(appUrl: string, enlace: string): string {
  if (!esRutaInterna(enlace)) throw new Error('Enlace de notificación no interno');
  const base = appUrl.replace(/\/+$/, '');
  return enlace.startsWith('#') ? `${base}/${enlace}` : `${base}${enlace}`;
}

/** Párrafos del cuerpo: cada salto de línea doble separa párrafos; el simple se respeta. */
function cuerpoHtml(cuerpo: string): string {
  return cuerpo
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map(
      (p) =>
        `<p style="margin:0 0 16px;font-family:${FUENTE};font-size:16px;line-height:1.5;color:${COLOR_TEXTO};">${escaparHtml(p).replace(/\n/g, '<br>')}</p>`,
    )
    .join('');
}

export function armarCorreo(datos: DatosCorreo, appUrl: string): CorreoArmado {
  const url = urlAbsoluta(appUrl, datos.enlace);
  const urlPreferencias = urlAbsoluta(appUrl, RUTA_PREFERENCIAS);
  const boton = textoBoton(datos.tipo, datos.enlace);
  const asunto = `${datos.titulo} · SIAE`;
  const nombre = datos.nombre.trim() || 'hola';
  const saludo = nombre === 'hola' ? 'Hola:' : `Hola, ${nombre}:`;

  const titulo = escaparHtml(datos.titulo);
  const urlHtml = escaparHtml(url);
  const prefHtml = escaparHtml(urlPreferencias);

  const html = `<!DOCTYPE html>
<html lang="es" dir="ltr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escaparHtml(asunto)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f3f4f6;">
<div role="article" aria-roledescription="correo" aria-label="${escaparHtml(asunto)}" lang="es" style="background-color:#f3f4f6;padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;margin:0 auto;background-color:#ffffff;border-radius:8px;border:1px solid #e5e7eb;">
<tr><td style="padding:18px 28px;background-color:${COLOR_MARCA};border-radius:8px 8px 0 0;font-family:${FUENTE};font-size:16px;font-weight:bold;color:#ffffff;">SIAE · CUCEI</td></tr>
<tr><td style="padding:28px;">
<h1 style="margin:0 0 20px;font-family:${FUENTE};font-size:22px;line-height:1.3;color:#111827;">${titulo}</h1>
<p style="margin:0 0 16px;font-family:${FUENTE};font-size:16px;line-height:1.5;color:${COLOR_TEXTO};">${escaparHtml(saludo)}</p>
${cuerpoHtml(datos.cuerpo)}
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px;"><tr><td style="border-radius:6px;background-color:${COLOR_MARCA};">
<a href="${urlHtml}" style="display:inline-block;padding:12px 22px;font-family:${FUENTE};font-size:16px;font-weight:bold;color:#ffffff;text-decoration:none;border-radius:6px;">${escaparHtml(boton)}</a>
</td></tr></table>
<p style="margin:0;font-family:${FUENTE};font-size:14px;line-height:1.5;color:${COLOR_SECUNDARIO};">Si el botón no funciona, copia este enlace en tu navegador:<br><a href="${urlHtml}" style="color:${COLOR_MARCA};word-break:break-all;">${urlHtml}</a></p>
</td></tr>
<tr><td style="padding:20px 28px;border-top:1px solid #e5e7eb;font-family:${FUENTE};font-size:13px;line-height:1.5;color:${COLOR_SECUNDARIO};">
Este es un correo automático del Sistema Integral de Administración de Equipos Modulares (SIAE) del CUCEI; por favor no lo respondas. Puedes elegir qué correos recibes en <a href="${prefHtml}" style="color:${COLOR_MARCA};">Correos que recibo</a> (Mi Perfil): ${prefHtml}
</td></tr>
</table>
</div>
</body>
</html>
`;

  const texto = [
    datos.titulo,
    '',
    saludo,
    '',
    datos.cuerpo.trim(),
    '',
    `${boton}: ${url}`,
    '',
    '—',
    'Este es un correo automático del Sistema Integral de Administración de Equipos Modulares (SIAE) del CUCEI; por favor no lo respondas.',
    `Puedes elegir qué correos recibes en "Correos que recibo" (Mi Perfil): ${urlPreferencias}`,
    '',
  ].join('\n');

  return { asunto, html, texto };
}
