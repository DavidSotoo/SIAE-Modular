// Mi Perfil → "Correos que recibo": un interruptor por cada tipo de aviso
// que lleva correo (11), en dos grupos con fieldset y legend: "Protocolo y
// asesoría" y "Vitrina". Todos se pueden apagar; el aviso dentro de la app
// (campana) siempre se crea. Cada cambio se guarda al momento; si falla, el
// interruptor vuelve a su estado y se avisa.
import {
  getPreferenciasCorreo,
  guardarPreferenciaCorreo,
  type PreferenciaCorreo,
  type TipoNotificacion,
} from '../services/notificacion.service.js';
import { CORREO_CONTACTO } from '../constants.js';
import { mensajeDeError } from '../services/errorMessages.js';
import { showToast } from './Toast.js';

export const ID_CORREOS_QUE_RECIBO = 'correos-que-recibo';

const TEXTOS: Record<TipoNotificacion, { nombre: string; detalle: string }> = {
  protocolo_enviado: {
    nombre: 'Protocolo por revisar',
    detalle: 'Para asesores: un equipo envió su protocolo.',
  },
  protocolo_correccion: {
    nombre: 'Correcciones al protocolo',
    detalle: 'Tu asesor pidió correcciones, con su comentario.',
  },
  protocolo_validado: {
    nombre: 'Protocolo validado',
    detalle: 'El asesor validó el protocolo (también a la coordinación).',
  },
  proyecto_registrado: {
    nombre: 'Proyecto registrado',
    detalle: 'La coordinación registró el proyecto y emitió su folio.',
  },
  asesoria_solicitada: {
    nombre: 'Solicitud de asesoría',
    detalle: 'Para asesores: un equipo te pidió asesoría.',
  },
  asesoria_respondida: {
    nombre: 'Respuesta de asesoría',
    detalle: 'El asesor aceptó o rechazó tu solicitud.',
  },
  ficha_consentimiento_pendiente: {
    nombre: 'Aprobación pendiente',
    detalle: 'Tu equipo espera que revises su ficha y digas si la apruebas.',
  },
  ficha_en_revision: {
    nombre: 'Ficha por revisar',
    detalle: 'Para asesores: un equipo envió su ficha de la vitrina.',
  },
  ficha_publicada: {
    nombre: 'Ficha publicada',
    detalle: 'Se aprobó la ficha de tu equipo y ya es pública.',
  },
  ficha_cambios: {
    nombre: 'Cambios a la ficha',
    detalle: 'Se pidieron cambios a la ficha de tu equipo, con el motivo.',
  },
  ficha_retirada: {
    nombre: 'Ficha retirada',
    detalle: 'La coordinación retiró la ficha de tu equipo de la vitrina.',
  },
};

/** Grupos en el orden en que se muestran; cada tipo va en uno solo. */
const GRUPOS: { id: string; titulo: string; tipos: readonly TipoNotificacion[] }[] = [
  {
    id: 'protocolo',
    titulo: 'Protocolo y asesoría',
    tipos: [
      'protocolo_enviado',
      'protocolo_correccion',
      'protocolo_validado',
      'proyecto_registrado',
      'asesoria_solicitada',
      'asesoria_respondida',
    ],
  },
  {
    id: 'vitrina',
    titulo: 'Vitrina',
    tipos: [
      'ficha_consentimiento_pendiente',
      'ficha_en_revision',
      'ficha_publicada',
      'ficha_cambios',
      'ficha_retirada',
    ],
  },
];

function grupoHtml(grupo: (typeof GRUPOS)[number], preferencias: PreferenciaCorreo[]): string {
  const items = preferencias.filter((p) => grupo.tipos.includes(p.tipo));
  if (items.length === 0) return '';
  return (
    `<fieldset class="correos-recibo__grupo" id="${ID_CORREOS_QUE_RECIBO}-${grupo.id}">` +
    `<legend class="correos-recibo__legend">${grupo.titulo}</legend>` +
    `<ul class="correos-recibo__lista">${items.map(itemHtml).join('')}</ul>` +
    '</fieldset>'
  );
}

function itemHtml(p: PreferenciaCorreo): string {
  const id = `correo-${p.tipo}`;
  const t = TEXTOS[p.tipo];
  return (
    '<li class="correos-recibo__item">' +
    '<span class="correos-recibo__texto">' +
    `<label class="correos-recibo__nombre" for="${id}">${t.nombre}</label>` +
    `<span class="correos-recibo__detalle" id="${id}-detalle">${t.detalle}</span>` +
    '</span>' +
    `<input type="checkbox" role="switch" class="interruptor" id="${id}" data-tipo="${p.tipo}" ` +
    `aria-describedby="${id}-detalle"${p.correo ? ' checked' : ''}>` +
    '</li>'
  );
}

/** Pinta la sección dentro de `destino` (una tarjeta de Mi Perfil). */
export async function montarCorreosQueRecibo(destino: HTMLElement): Promise<void> {
  destino.id = ID_CORREOS_QUE_RECIBO;
  destino.className = 'pv-card correos-recibo';
  destino.setAttribute('aria-labelledby', `${ID_CORREOS_QUE_RECIBO}-titulo`);
  const encabezado =
    `<h2 class="pv-card-title" id="${ID_CORREOS_QUE_RECIBO}-titulo">` +
    '<span class="material-symbols-outlined" aria-hidden="true">mail</span>Correos que recibo</h2>' +
    '<p class="correos-recibo__intro">Elige qué avisos te llegan también por correo. ' +
    'En la campana de avisos los verás siempre.</p>' +
    '<p class="correos-recibo__intro">Si no ves nuestros correos, revisa Spam y agrega ' +
    `<span class="correos-recibo__direccion">${CORREO_CONTACTO}</span> a tus contactos.</p>`;
  destino.innerHTML = encabezado + '<p class="correos-recibo__intro" role="status">Cargando…</p>';

  let preferencias: PreferenciaCorreo[];
  try {
    preferencias = (await getPreferenciasCorreo()).preferencias;
  } catch (err) {
    destino.innerHTML =
      encabezado +
      `<p class="text-error" role="alert">No se pudieron cargar tus preferencias: ${mensajeDeError(err)}</p>` +
      '<button type="button" class="btn btn--ghost btn--sm correos-recibo__reintentar">Reintentar</button>';
    destino
      .querySelector('.correos-recibo__reintentar')!
      .addEventListener('click', () => void montarCorreosQueRecibo(destino));
    return;
  }
  if (!destino.isConnected) return;

  // Solo los tipos que este cliente conoce (si la API agrega uno nuevo antes
  // de actualizar el frontend, no se pinta un interruptor sin texto).
  const conocidas = preferencias.filter((p) => Object.hasOwn(TEXTOS, p.tipo));
  destino.innerHTML = encabezado + GRUPOS.map((g) => grupoHtml(g, conocidas)).join('');

  destino.querySelectorAll<HTMLInputElement>('.interruptor').forEach((input) => {
    input.addEventListener('change', async () => {
      const tipo = input.dataset.tipo as TipoNotificacion;
      const correo = input.checked;
      input.disabled = true;
      try {
        await guardarPreferenciaCorreo(tipo, correo);
        showToast(
          correo
            ? `Recibirás por correo: ${TEXTOS[tipo].nombre}.`
            : `Ya no recibirás por correo: ${TEXTOS[tipo].nombre}.`,
          { type: 'success', duration: 2500 },
        );
      } catch (err) {
        input.checked = !correo;
        showToast(mensajeDeError(err), { type: 'error', title: 'No se guardó el cambio' });
      } finally {
        input.disabled = false;
        input.focus();
      }
    });
  });
}
