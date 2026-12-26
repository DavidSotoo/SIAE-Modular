import { randomUUID } from 'node:crypto';
import { withTransaction } from '../config/db.js';
import { bloquearEvento, obtenerEvento, quitarPortadaSiEs } from '../models/evento.model.js';
import {
  bloquearMedia,
  borrarFirmaHuerfana,
  cambiarEstadoMedia,
  consumirFirma,
  contarMediaActivaDeEvento,
  contarMediaActivaDeFicha,
  firmasHuerfanas,
  obtenerFirma,
  insertarFirma,
  insertarMedia,
  listarMediaParaModeracion,
  marcarRetiroSolicitado,
  type EstadoMedia,
  type FiltroModeracion,
  type MediaModeracionRow,
  type MediaRow,
  type TipoMedia,
} from '../models/media.model.js';
import { insertarAuditoria } from '../models/vitrinaAuditoria.model.js';
import {
  bloquearIp,
  borrarSolicitudesViejas,
  contarSolicitudesDeEvento,
  contarSolicitudesDeIp,
  insertarSolicitud,
} from '../models/retiroSolicitud.model.js';
import {
  LIMITE_RETIROS_POR_EVENTO,
  LIMITE_RETIROS_POR_IP,
  RETENCION_SOLICITUDES_HORAS,
  VENTANA_RETIROS_EVENTO_MIN,
  VENTANA_RETIROS_IP_MIN,
  hashDeIp,
  limitesRetiroActivos,
} from './retiroLimites.service.js';
import type { Rol } from '../models/user.model.js';
import { obtenerStorage } from '../storage/index.js';
import { FORMATOS_PERMITIDOS, MAX_BYTES_FOTO } from '../storage/storageProvider.js';
import { asegurarTransicionMedia } from './vitrinaEstados.service.js';
import {
  MAX_FOTOS_FICHA,
  MAX_POSTERS_FICHA,
  asegurarPuedeSubirAFicha,
  avisarConsentimientoSiCompleta,
} from './ficha.service.js';
import { avisarFotoPorModerar } from './notificacion.service.js';
import { programarEnvio } from './correo.service.js';
import type { FichaRow } from '../models/ficha.model.js';
import { AppError, badRequest, conflict, forbidden, notFound } from '../utils/errors.js';

/** Fotos por evento; cuentan todas menos las rechazadas. */
export const MAX_FOTOS_POR_EVENTO = 40;

/** Vigencia de una firma de subida. */
export const VIGENCIA_FIRMA_MS = 15 * 60 * 1000;

export const MAX_MOTIVO_RETIRO = 500;
const MAX_TEXTO_ALT = 300;
const MAX_CREDITO = 150;

export const TIPOS_MIME_PERMITIDOS = ['image/jpeg', 'image/png', 'image/webp'] as const;

/**
 * Acciones de moderacion de la coordinacion y el estado al que llevan.
 * "mantener" desestima una solicitud de retiro que no se aplico al instante
 * (freno global): la foto sigue aprobada y la solicitud se cierra.
 */
export const ACCIONES_MODERACION = {
  aprobar: 'aprobada',
  rechazar: 'rechazada',
  retirar: 'retirada',
  mantener: 'aprobada',
} as const satisfies Record<string, EstadoMedia>;
export type AccionModeracion = keyof typeof ACCIONES_MODERACION;

/** Exactamente uno de id_evento o id_ficha (lo garantiza el schema). */
export interface SolicitudFirma {
  id_evento?: number;
  id_ficha?: number;
  tipo_mime: string;
  bytes: number;
  tipo?: TipoMedia;
}

export interface FirmaEmitida {
  public_id: string;
  url: string;
  campos: Record<string, string>;
  expira_en: string;
}

export interface RegistroFoto {
  public_id: string;
  texto_alt: string;
  credito?: string | null;
}

/**
 * Quien sube: las fotos de eventos, solo la coordinacion. Las de una ficha, la
 * coordinacion o un alumno de ese equipo (lo decide ficha.service).
 */
function asegurarPuedeSubirAEvento(rol: Rol): void {
  if (rol !== 'admin') {
    throw forbidden('Solo la coordinación puede subir fotos de eventos');
  }
}

/** Limite de la ficha por tipo: 8 fotos mas 1 poster (sin contar rechazadas). */
async function asegurarCupoFicha(tipo: TipoMedia, contar: () => Promise<number>): Promise<void> {
  const maximo = tipo === 'poster' ? MAX_POSTERS_FICHA : MAX_FOTOS_FICHA;
  if ((await contar()) >= maximo) {
    throw conflict(
      tipo === 'poster'
        ? 'La ficha ya tiene su póster'
        : `La ficha ya tiene el máximo de ${MAX_FOTOS_FICHA} fotos`,
      'LIMITE_FOTOS',
    );
  }
}

function validarArchivo(s: SolicitudFirma): void {
  if (!(TIPOS_MIME_PERMITIDOS as readonly string[]).includes(s.tipo_mime)) {
    throw badRequest('Solo se permiten fotos JPG, PNG o WebP', 'FORMATO_NO_PERMITIDO');
  }
  if (!Number.isInteger(s.bytes) || s.bytes <= 0 || s.bytes > MAX_BYTES_FOTO) {
    throw badRequest('La foto no puede pesar más de 10 MB', 'ARCHIVO_DEMASIADO_GRANDE');
  }
}

async function asegurarCupo(idEvento: number, contar: () => Promise<number>): Promise<void> {
  if ((await contar()) >= MAX_FOTOS_POR_EVENTO) {
    throw conflict(
      `Este evento ya tiene el máximo de ${MAX_FOTOS_POR_EVENTO} fotos`,
      'LIMITE_FOTOS',
    );
  }
}

/** Borra un archivo del proveedor sin tumbar la operacion si falla. */
export async function borrarDelProveedor(publicId: string | null): Promise<void> {
  if (!publicId) return;
  try {
    await obtenerStorage().borrar(publicId);
  } catch (err) {
    console.error('[vitrina] No se pudo borrar del proveedor', publicId, err);
  }
}

// ─── Subida ────────────────────────────────────────────────────────────────

/**
 * Emite una firma de subida de un solo uso. El public_id lo genera el
 * backend: el cliente no elige donde queda el archivo.
 */
export async function emitirFirma(
  s: SolicitudFirma,
  idUsuario: number,
  rol: Rol,
): Promise<FirmaEmitida> {
  const tipo = s.tipo ?? 'foto';
  let carpeta: string;
  if (s.id_ficha !== undefined) {
    const idFicha = s.id_ficha;
    await asegurarPuedeSubirAFicha(idFicha, { id: idUsuario, rol });
    validarArchivo(s);
    await asegurarCupoFicha(tipo, () => contarMediaActivaDeFicha(idFicha, tipo));
    carpeta = `vitrina/fichas/${idFicha}`;
  } else if (s.id_evento !== undefined) {
    const idEvento = s.id_evento;
    asegurarPuedeSubirAEvento(rol);
    validarArchivo(s);
    const evento = await obtenerEvento(idEvento);
    if (!evento) throw notFound('Evento no encontrado');
    if (evento.estado === 'archivado') {
      throw conflict('No se pueden subir fotos a un evento archivado', 'EVENTO_ARCHIVADO');
    }
    // Primer chequeo del limite (rapido, sin bloqueo). El definitivo se hace al
    // registrar, con la fila del evento bloqueada.
    await asegurarCupo(idEvento, () => contarMediaActivaDeEvento(idEvento));
    carpeta = `vitrina/eventos/${idEvento}`;
  } else {
    throw badRequest('Indica el evento o la ficha de la foto', 'DESTINO_REQUERIDO');
  }

  const publicId = `${carpeta}/${randomUUID()}`;
  const expiraEn = new Date(Date.now() + VIGENCIA_FIRMA_MS);
  await insertarFirma({
    publicId,
    idEvento: s.id_evento ?? null,
    idFicha: s.id_ficha ?? null,
    idUsuario,
    tipo,
    expiraEn,
  });

  const { url, campos } = obtenerStorage().firmarSubida(publicId);
  return { public_id: publicId, url, campos, expira_en: expiraEn.toISOString() };
}

/**
 * Registra una foto ya subida al proveedor.
 *
 * 1. Consume la firma de forma atomica (un solo uso, no vencida, del mismo
 *    usuario). Queda consumida aunque algo despues falle.
 * 2. Pregunta al proveedor por el recurso: la URL, formato, tamano y
 *    dimensiones salen de ahi, nunca de lo que mande el cliente.
 * 3. En una transaccion que bloquea la fila del evento (o de la ficha),
 *    vuelve a contar el limite (40 por evento; 8 fotos + 1 poster por ficha)
 *    e inserta. Lo de la coordinacion nace aprobado; lo del equipo, pendiente.
 * Si 2 o 3 fallan, el archivo se borra del proveedor.
 */
export async function registrarFoto(
  r: RegistroFoto,
  idUsuario: number,
  rol: Rol,
): Promise<MediaRow> {
  // Solo la coordinacion registra fotos de eventos; los demas, solo con una
  // firma de ficha emitida para ellos mismos. Se revisa antes de consumirla.
  if (rol !== 'admin') {
    const previa = await obtenerFirma(r.public_id);
    if (!previa || previa.id_ficha === null || previa.id_usuario !== idUsuario) {
      throw forbidden('Solo puedes registrar fotos de la ficha de tu equipo');
    }
  }
  const textoAlt = r.texto_alt.trim();
  if (textoAlt.length === 0 || textoAlt.length > MAX_TEXTO_ALT) {
    throw badRequest(
      'El texto alternativo es obligatorio (máximo 300 caracteres)',
      'TEXTO_ALT_REQUERIDO',
    );
  }
  const credito = (r.credito ?? '').trim() || null;
  if (credito && credito.length > MAX_CREDITO) {
    throw badRequest('El crédito no puede pasar de 150 caracteres', 'CREDITO_INVALIDO');
  }

  const firma = await consumirFirma(r.public_id, idUsuario);
  if (!firma) {
    throw badRequest(
      'La firma de subida no es válida, ya se usó o venció. Vuelve a subir la foto.',
      'FIRMA_INVALIDA',
    );
  }

  const storage = obtenerStorage();
  const recurso = await storage.verificarRecurso(r.public_id);
  if (!recurso) {
    throw badRequest('La foto no se encontró en el almacenamiento', 'RECURSO_NO_ENCONTRADO');
  }

  try {
    const formatoOk = (FORMATOS_PERMITIDOS as readonly string[]).includes(recurso.formato);
    if (!formatoOk || recurso.bytes > MAX_BYTES_FOTO || recurso.publicId !== r.public_id) {
      throw badRequest(
        'La foto subida no cumple el formato o el tamaño permitido',
        'RECURSO_INVALIDO',
      );
    }

    // Lo que sube la coordinacion nace aprobado; lo del equipo entra como
    // pendiente a la cola de moderacion.
    const estado: EstadoMedia = rol === 'admin' ? 'aprobada' : 'pendiente';
    // Se fija ahora y no se deriva despues del rol: si el rol de quien la subio
    // cambia, ningun consentimiento cambia de estado (#36).
    const subidaPorCoordinacion = rol === 'admin';
    let correos: number[] = [];
    const media = await withTransaction(async (client) => {
      const { id_evento: idEvento, id_ficha: idFicha } = firma;
      let fichaBloqueada: FichaRow | null = null;
      if (idFicha !== null) {
        // Bloquea la ficha y vuelve a validar permiso y limite: dos subidas
        // simultaneas no pueden rebasar 8 fotos + 1 poster. El bloqueo tambien
        // ordena la foto frente a una aceptacion simultanea (created_at se
        // toma despues, con clock_timestamp()).
        const ficha = await asegurarPuedeSubirAFicha(idFicha, { id: idUsuario, rol }, client);
        fichaBloqueada = ficha;
        await asegurarCupoFicha(firma.tipo, () =>
          contarMediaActivaDeFicha(idFicha, firma.tipo, client),
        );
        // #13: la foto del equipo entra a la cola de moderación. Un aviso
        // por ficha, administrador y día (la llave lleva la fecha).
        if (estado === 'pendiente') {
          await avisarFotoPorModerar(client, {
            ficha: {
              id_ficha: ficha.id_ficha,
              id_proyecto: ficha.id_proyecto,
              nombre: ficha.nombre,
              slug: ficha.slug,
            },
            actor: idUsuario,
          });
        }
      } else if (idEvento !== null) {
        asegurarPuedeSubirAEvento(rol);
        const evento = await bloquearEvento(idEvento, client);
        if (!evento) throw notFound('Evento no encontrado');
        if (evento.estado === 'archivado') {
          throw conflict('No se pueden subir fotos a un evento archivado', 'EVENTO_ARCHIVADO');
        }
        await asegurarCupo(idEvento, () => contarMediaActivaDeEvento(idEvento, client));
      }

      const nueva = await insertarMedia(
        {
          url: recurso.url,
          proveedorId: recurso.publicId,
          tipo: firma.tipo,
          ancho: recurso.ancho,
          alto: recurso.alto,
          bytes: recurso.bytes,
          textoAlt,
          credito,
          idEvento: firma.id_evento,
          idFicha: firma.id_ficha,
          estado,
          subidoPor: idUsuario,
          subidaPorCoordinacion,
        },
        client,
      );
      // #7: una foto nueva del equipo deja desactualizados los consentimientos
      // anteriores; con la ficha completa se avisa a quien debe aceptar de nuevo
      // (despues del INSERT, para que la foto ya cuente).
      if (fichaBloqueada && !subidaPorCoordinacion) {
        correos = await avisarConsentimientoSiCompleta(fichaBloqueada, idUsuario, client);
      }
      await insertarAuditoria(
        {
          entidad: 'media',
          idEntidad: nueva.id_media,
          estadoAnterior: null,
          estadoNuevo: estado,
          idUsuario,
          comentario:
            estado === 'aprobada'
              ? 'Subida por la coordinación (aprobada al subir)'
              : 'Foto subida por el equipo (pendiente de moderación)',
        },
        client,
      );
      return nueva;
    });
    programarEnvio(correos);

    // Ya registrada: deja de ser candidata a la limpieza de huerfanas.
    try {
      await storage.confirmarRecurso(r.public_id);
    } catch (err) {
      console.error('[vitrina] No se pudo quitar la etiqueta de pendiente', r.public_id, err);
    }
    return media;
  } catch (err) {
    await borrarDelProveedor(r.public_id);
    throw err;
  }
}

// ─── Moderacion ────────────────────────────────────────────────────────────

export function colaDeModeracion(filtro: FiltroModeracion): Promise<MediaModeracionRow[]> {
  return listarMediaParaModeracion(filtro);
}

/**
 * Aprobar, rechazar o retirar (restaurar = aprobar una retirada). Una foto
 * rechazada se borra del proveedor y deja de ser portada.
 */
export async function moderarFoto(
  idMedia: number,
  accion: AccionModeracion,
  idUsuario: number,
  comentario?: string | null,
): Promise<{ id_media: number; estado: EstadoMedia }> {
  const nuevo = ACCIONES_MODERACION[accion];
  const resultado = await withTransaction(async (client) => {
    const foto = await bloquearMedia(idMedia, client);
    if (!foto) throw notFound('Foto no encontrada');
    if (accion === 'mantener') {
      // No es una transicion: solo cierra la solicitud pendiente.
      if (foto.estado !== 'aprobada' || !foto.retiro_solicitado_en) {
        throw conflict('Esta foto no tiene una solicitud de retiro pendiente', 'SIN_SOLICITUD');
      }
    } else {
      asegurarTransicionMedia(foto.estado, nuevo);
    }

    await cambiarEstadoMedia(idMedia, nuevo, client);
    if (nuevo === 'rechazada') await quitarPortadaSiEs(idMedia, client);
    await insertarAuditoria(
      {
        entidad: 'media',
        idEntidad: idMedia,
        estadoAnterior: foto.estado,
        estadoNuevo: nuevo,
        idUsuario,
        comentario:
          (comentario ?? '').trim() ||
          (accion === 'mantener'
            ? 'Solicitud de retiro desestimada (la foto sigue visible)'
            : null),
      },
      client,
    );
    return { proveedorId: foto.proveedor_id };
  });

  if (nuevo === 'rechazada') await borrarDelProveedor(resultado.proveedorId);
  return { id_media: idMedia, estado: nuevo };
}

export type ResultadoRetiro = 'oculta' | 'en_revision';

/**
 * Cualquier persona, con o sin sesion, puede pedir que se retire una foto
 * donde aparece. Solo aplica a fotos visibles (aprobadas de eventos
 * publicados); cualquier otra responde 404 para no revelar que existe.
 *
 * Normalmente la foto se oculta al instante (-> retirada) y queda en la cola
 * de la coordinacion. Con los limites activos (ver retiroLimites.service.ts):
 *   - mas de 5 solicitudes de la misma IP en 15 min -> 429;
 *   - si el evento ya recibio 5 solicitudes en la ultima hora, la foto NO se
 *     oculta: queda como "retiro solicitado" (sigue visible) hasta que la
 *     coordinacion decida. Asi un script no puede vaciar una galeria.
 * Todo corre en una transaccion: la IP se serializa con un candado consultivo
 * y el evento con su fila bloqueada, asi los conteos son exactos aun con
 * varias instancias atendiendo a la vez.
 */
export async function solicitarRetiro(
  idMedia: number,
  motivo: string | null | undefined,
  idUsuario: number | null,
  ip: string | null = null,
): Promise<ResultadoRetiro> {
  const texto = (motivo ?? '').trim();
  if (texto.length > MAX_MOTIVO_RETIRO) {
    throw badRequest(
      `El motivo no puede pasar de ${MAX_MOTIVO_RETIRO} caracteres`,
      'MOTIVO_DEMASIADO_LARGO',
    );
  }
  const ipHash = limitesRetiroActivos() ? hashDeIp(ip) : null;

  // La transaccion no lanza el 404: una solicitud sobre una foto no visible
  // tambien cuenta para el limite por IP y debe quedar registrada.
  const resultado = await withTransaction(
    async (client): Promise<ResultadoRetiro | 'no_visible'> => {
      if (ipHash) {
        await bloquearIp(ipHash, client);
        const recientes = await contarSolicitudesDeIp(ipHash, VENTANA_RETIROS_IP_MIN, client);
        if (recientes >= LIMITE_RETIROS_POR_IP) {
          throw new AppError(
            'Ya enviaste varias solicitudes de retiro. Intenta de nuevo en unos minutos.',
            429,
            'RATE_LIMITED',
          );
        }
      }

      const foto = await bloquearMedia(idMedia, client);
      if (
        !foto ||
        foto.estado !== 'aprobada' ||
        foto.estado_evento !== 'publicado' ||
        foto.id_evento === null
      ) {
        if (ipHash) await insertarSolicitud(ipHash, idMedia, null, client);
        return 'no_visible';
      }

      let frenado = false;
      if (ipHash) {
        await bloquearEvento(foto.id_evento, client);
        const delEvento = await contarSolicitudesDeEvento(
          foto.id_evento,
          VENTANA_RETIROS_EVENTO_MIN,
          client,
        );
        frenado = delEvento >= LIMITE_RETIROS_POR_EVENTO;
        await insertarSolicitud(ipHash, idMedia, foto.id_evento, client);
      }

      const comentario = texto
        ? `Solicitud de retiro: ${texto}`
        : 'Solicitud de retiro (sin motivo)';
      if (frenado) {
        await marcarRetiroSolicitado(idMedia, client);
        await insertarAuditoria(
          {
            entidad: 'media',
            idEntidad: idMedia,
            estadoAnterior: foto.estado,
            estadoNuevo: 'retiro_solicitado',
            idUsuario,
            comentario,
          },
          client,
        );
        return 'en_revision';
      }

      asegurarTransicionMedia(foto.estado, 'retirada');
      await cambiarEstadoMedia(idMedia, 'retirada', client);
      await insertarAuditoria(
        {
          entidad: 'media',
          idEntidad: idMedia,
          estadoAnterior: foto.estado,
          estadoNuevo: 'retirada',
          idUsuario,
          comentario,
        },
        client,
      );
      return 'oculta';
    },
  );

  if (resultado === 'no_visible') throw notFound('Foto no encontrada');
  return resultado;
}

// ─── Limpieza ──────────────────────────────────────────────────────────────

export interface ResultadoLimpieza {
  revisadas: number;
  borradas: number;
  errores: number;
}

/** Borra las solicitudes de retiro de mas de 24 h (ya no cuentan para nada). */
export function limpiarSolicitudesDeRetiro(): Promise<number> {
  return borrarSolicitudesViejas(RETENCION_SOLICITUDES_HORAS);
}

/**
 * Borra las subidas huerfanas y su archivo en el proveedor: firmas vencidas
 * que nunca se usaron (alguien subio y nunca registro) y firmas consumidas
 * hace mas de una hora sin foto registrada (el registro fallo a medias). Se
 * corre a mano con `npm run limpiar:huerfanas` (ver docs/despliegue.md).
 */
export async function limpiarSubidasHuerfanas(limite = 200): Promise<ResultadoLimpieza> {
  const ids = await firmasHuerfanas(limite);
  let borradas = 0;
  let errores = 0;
  for (const publicId of ids) {
    try {
      await obtenerStorage().borrar(publicId);
      if (await borrarFirmaHuerfana(publicId)) borradas++;
    } catch (err) {
      errores++;
      console.error('[vitrina] Falló la limpieza de', publicId, err);
    }
  }
  return { revisadas: ids.length, borradas, errores };
}
