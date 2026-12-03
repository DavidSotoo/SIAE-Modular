import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import pool from '../src/config/db.js';
import {
  actualizarEvento,
  archivarEvento,
  crearEvento,
  elegirSlugLibre,
  generarSlugBase,
  obtenerEventoPublico,
  listarEventosPublicos,
  publicarEvento,
  type EntradaEvento,
} from '../src/services/evento.service.js';
import {
  emitirFirma,
  limpiarSubidasHuerfanas,
  MAX_FOTOS_POR_EVENTO,
  moderarFoto,
  registrarFoto,
  solicitarRetiro,
} from '../src/services/media.service.js';
import { TRANSICIONES_EVENTO, TRANSICIONES_MEDIA } from '../src/services/vitrinaEstados.service.js';
import { hashDeIp, salDeIp } from '../src/services/retiroLimites.service.js';
import { obtenerStorage, crearStorageProvider } from '../src/storage/index.js';
import { FakeStorageProvider } from '../src/storage/fake.provider.js';
import {
  CloudinaryStorageProvider,
  firmarParametrosCloudinary,
} from '../src/storage/cloudinary.provider.js';
import { leerInfoImagen } from '../src/storage/dimensionesImagen.js';
import { historialDe } from '../src/models/vitrinaAuditoria.model.js';
import {
  CODES,
  PNG_1X1,
  cerrarPool,
  limpiarDatosDePrueba,
  limpiarVitrinaDePrueba,
  sembrarUsuarios,
} from './helpers.js';
import type { EstadoMedia } from '../src/models/media.model.js';

const fake = obtenerStorage() as FakeStorageProvider;

let idAdmin: number;
let idAlumno: number;

function entrada(parcial: Partial<EntradaEvento> = {}): EntradaEvento {
  const inicio = new Date(Date.now() + 7 * 24 * 3600 * 1000);
  return {
    titulo: 'TEST-Demo Day de Robótica',
    tipo: 'demo_day',
    ciclo: '2026B',
    descripcion: 'Presentación de prototipos.',
    inicio: inicio.toISOString(),
    fin: new Date(inicio.getTime() + 3 * 3600 * 1000).toISOString(),
    lugar: 'Auditorio CUCEI',
    ...parcial,
  };
}

async function eventoPublicado(titulo = 'TEST-Evento publicado'): Promise<number> {
  const ev = await crearEvento(entrada({ titulo }), idAdmin);
  await publicarEvento(ev.id_evento, idAdmin);
  return ev.id_evento;
}

/** Hace lo que haria el navegador: pide firma, sube al proveedor y registra. */
async function subirFoto(idEvento: number, alt = 'Equipo presentando su prototipo') {
  const firma = await emitirFirma(
    { id_evento: idEvento, tipo_mime: 'image/png', bytes: PNG_1X1.length },
    idAdmin,
    'admin',
  );
  fake.recibirSubida(firma.campos, PNG_1X1);
  return registrarFoto({ public_id: firma.public_id, texto_alt: alt }, idAdmin, 'admin');
}

/** Inserta fotos directo en la base (para llegar rapido al limite o a 'pendiente'). */
async function insertarFotos(idEvento: number, n: number, estado: EstadoMedia = 'aprobada') {
  const res = await pool.query<{ id_media: number }>(
    `INSERT INTO media (url, tipo, texto_alt, id_evento, estado, subido_por)
     SELECT 'https://ejemplo.test/' || g, 'foto', 'Foto de relleno ' || g, $1, $2, $3
     FROM generate_series(1, $4) g
     RETURNING id_media`,
    [idEvento, estado, idAdmin, n],
  );
  return res.rows.map((r) => r.id_media);
}

async function estadoDe(idMedia: number): Promise<string> {
  const r = await pool.query<{ estado: string }>(`SELECT estado FROM media WHERE id_media = $1`, [
    idMedia,
  ]);
  return r.rows[0].estado;
}

beforeAll(async () => {
  const { ids } = await sembrarUsuarios();
  idAdmin = ids[CODES.AD];
  idAlumno = ids[CODES.A1];
});

beforeEach(async () => {
  await limpiarVitrinaDePrueba();
});

afterAll(async () => {
  await limpiarDatosDePrueba();
  await cerrarPool();
});

// ─── Eventos ───────────────────────────────────────────────────────────────

describe('Eventos: transiciones de estado', () => {
  it('las transiciones permitidas son exactamente las acordadas', () => {
    expect(TRANSICIONES_EVENTO).toEqual({
      borrador: ['publicado', 'archivado'],
      publicado: ['archivado'],
      archivado: [],
    });
  });

  it('nace en borrador, se publica y se archiva, con auditoria de cada paso', async () => {
    const ev = await crearEvento(entrada(), idAdmin);
    expect(ev.estado).toBe('borrador');
    expect((await publicarEvento(ev.id_evento, idAdmin)).estado).toBe('publicado');
    expect((await archivarEvento(ev.id_evento, idAdmin)).estado).toBe('archivado');

    const historial = await historialDe('evento', ev.id_evento);
    expect(historial.map((h) => [h.estado_anterior, h.estado_nuevo])).toEqual([
      ['publicado', 'archivado'],
      ['borrador', 'publicado'],
      [null, 'borrador'],
    ]);
    expect(historial.every((h) => h.id_usuario_accion === idAdmin)).toBe(true);
  });

  it('no se publica dos veces ni se sale de archivado', async () => {
    const id = await eventoPublicado();
    await expect(publicarEvento(id, idAdmin)).rejects.toMatchObject({
      statusCode: 409,
      code: 'TRANSICION_INVALIDA',
    });
    await archivarEvento(id, idAdmin);
    await expect(archivarEvento(id, idAdmin)).rejects.toMatchObject({ statusCode: 409 });
    await expect(publicarEvento(id, idAdmin)).rejects.toMatchObject({ statusCode: 409 });
    await expect(actualizarEvento(id, entrada())).rejects.toMatchObject({
      code: 'EVENTO_ARCHIVADO',
    });
  });

  it('un evento pasado sigue publicado y aparece en "pasados"; archivado desaparece', async () => {
    const hace = new Date(Date.now() - 30 * 24 * 3600 * 1000);
    const ev = await crearEvento(
      entrada({
        titulo: 'TEST-Feria pasada',
        inicio: hace.toISOString(),
        fin: new Date(hace.getTime() + 3600 * 1000).toISOString(),
      }),
      idAdmin,
    );
    await publicarEvento(ev.id_evento, idAdmin);

    const pasados = await listarEventosPublicos({ cuando: 'pasados' });
    expect(pasados.eventos.map((e) => e.slug)).toContain(ev.slug);
    const proximos = await listarEventosPublicos({ cuando: 'proximos' });
    expect(proximos.eventos.map((e) => e.slug)).not.toContain(ev.slug);

    await archivarEvento(ev.id_evento, idAdmin);
    const despues = await listarEventosPublicos({});
    expect(despues.eventos.map((e) => e.slug)).not.toContain(ev.slug);
  });

  it('valida ciclo y fechas', async () => {
    await expect(crearEvento(entrada({ ciclo: '26B' }), idAdmin)).rejects.toMatchObject({
      code: 'CICLO_INVALIDO',
    });
    const e = entrada();
    await expect(
      crearEvento({ ...e, inicio: e.fin, fin: e.inicio }, idAdmin),
    ).rejects.toMatchObject({ code: 'FECHAS_INVERTIDAS' });
  });
});

describe('Eventos: slug', () => {
  it('genera el slug del titulo sin acentos ni simbolos', () => {
    expect(generarSlugBase('Demo Day: Robótica & Visión 2026B')).toBe(
      'demo-day-robotica-vision-2026b',
    );
    expect(generarSlugBase('¡¡!!')).toBe('evento');
    expect(elegirSlugLibre('feria', ['feria', 'feria-2'])).toBe('feria-3');
  });

  it('agrega sufijo si el slug se repite', async () => {
    const a = await crearEvento(entrada({ titulo: 'TEST-Feria de Proyectos' }), idAdmin);
    const b = await crearEvento(entrada({ titulo: 'TEST-Feria de Proyectos' }), idAdmin);
    expect(a.slug).toBe('test-feria-de-proyectos');
    expect(b.slug).toBe('test-feria-de-proyectos-2');
  });

  it('en borrador el slug sigue al titulo; publicado se congela', async () => {
    const ev = await crearEvento(entrada({ titulo: 'TEST-Titulo uno' }), idAdmin);
    const editado = await actualizarEvento(ev.id_evento, entrada({ titulo: 'TEST-Titulo dos' }));
    expect(editado.slug).toBe('test-titulo-dos');
    await publicarEvento(ev.id_evento, idAdmin);
    const tras = await actualizarEvento(ev.id_evento, entrada({ titulo: 'TEST-Titulo tres' }));
    expect(tras.slug).toBe('test-titulo-dos');
  });
});

// ─── Fotos: firma y registro ───────────────────────────────────────────────

describe('Fotos: firma de subida y registro', () => {
  it('registra con los datos del proveedor, no con los del cliente', async () => {
    const id = await eventoPublicado();
    const foto = await subirFoto(id);
    expect(foto.estado).toBe('aprobada'); // la coordinacion sube fotos aprobadas
    expect(foto.url).toContain('/api/media/fake/');
    expect([foto.ancho, foto.alto, foto.bytes]).toEqual([1, 1, PNG_1X1.length]);
    expect(foto.proveedor_id).toMatch(new RegExp(`^vitrina/eventos/${id}/[0-9a-f-]{36}$`));

    const historial = await historialDe('media', foto.id_media);
    expect(historial[0]).toMatchObject({ estado_anterior: null, estado_nuevo: 'aprobada' });
  });

  it('solo la coordinacion puede pedir firma o registrar', async () => {
    const id = await eventoPublicado();
    await expect(
      emitirFirma({ id_evento: id, tipo_mime: 'image/png', bytes: 10 }, idAlumno, 'alumno'),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it('rechaza formato o tamano invalidos al emitir la firma', async () => {
    const id = await eventoPublicado();
    await expect(
      emitirFirma({ id_evento: id, tipo_mime: 'image/gif', bytes: 10 }, idAdmin, 'admin'),
    ).rejects.toMatchObject({ code: 'FORMATO_NO_PERMITIDO' });
    await expect(
      emitirFirma(
        { id_evento: id, tipo_mime: 'image/jpeg', bytes: 10 * 1024 * 1024 + 1 },
        idAdmin,
        'admin',
      ),
    ).rejects.toMatchObject({ code: 'ARCHIVO_DEMASIADO_GRANDE' });
  });

  it('rechaza registrar sin firma valida (inexistente, reusada, vencida o ajena)', async () => {
    const id = await eventoPublicado();

    await expect(
      registrarFoto(
        { public_id: `vitrina/eventos/${id}/inventada`, texto_alt: 'x' },
        idAdmin,
        'admin',
      ),
    ).rejects.toMatchObject({ code: 'FIRMA_INVALIDA' });

    const usada = await subirFoto(id);
    await expect(
      registrarFoto({ public_id: usada.proveedor_id!, texto_alt: 'otra vez' }, idAdmin, 'admin'),
    ).rejects.toMatchObject({ code: 'FIRMA_INVALIDA' });

    const vencida = await emitirFirma(
      { id_evento: id, tipo_mime: 'image/png', bytes: 100 },
      idAdmin,
      'admin',
    );
    fake.recibirSubida(vencida.campos, PNG_1X1);
    await pool.query(
      `UPDATE media_firmas SET expira_en = now() - interval '1 minute' WHERE public_id = $1`,
      [vencida.public_id],
    );
    await expect(
      registrarFoto({ public_id: vencida.public_id, texto_alt: 'x' }, idAdmin, 'admin'),
    ).rejects.toMatchObject({ code: 'FIRMA_INVALIDA' });

    // Firma emitida a otra persona: el public_id no basta.
    const ajena = await emitirFirma(
      { id_evento: id, tipo_mime: 'image/png', bytes: 100 },
      idAdmin,
      'admin',
    );
    const { ids } = await sembrarUsuariosAdminExtra();
    await expect(
      registrarFoto({ public_id: ajena.public_id, texto_alt: 'x' }, ids, 'admin'),
    ).rejects.toMatchObject({ code: 'FIRMA_INVALIDA' });
  });

  it('rechaza si la firma es valida pero el archivo nunca se subio', async () => {
    const id = await eventoPublicado();
    const firma = await emitirFirma(
      { id_evento: id, tipo_mime: 'image/png', bytes: 100 },
      idAdmin,
      'admin',
    );
    await expect(
      registrarFoto({ public_id: firma.public_id, texto_alt: 'x' }, idAdmin, 'admin'),
    ).rejects.toMatchObject({ code: 'RECURSO_NO_ENCONTRADO' });
  });

  it('el proveedor falso rechaza una subida con firma alterada', async () => {
    const id = await eventoPublicado();
    const firma = await emitirFirma(
      { id_evento: id, tipo_mime: 'image/png', bytes: 100 },
      idAdmin,
      'admin',
    );
    expect(() =>
      fake.recibirSubida({ ...firma.campos, public_id: 'vitrina/otro' }, PNG_1X1),
    ).toThrow(/Firma/);
  });

  it('exige texto alternativo', async () => {
    const id = await eventoPublicado();
    const firma = await emitirFirma(
      { id_evento: id, tipo_mime: 'image/png', bytes: 100 },
      idAdmin,
      'admin',
    );
    await expect(
      registrarFoto({ public_id: firma.public_id, texto_alt: '   ' }, idAdmin, 'admin'),
    ).rejects.toMatchObject({ code: 'TEXTO_ALT_REQUERIDO' });
  });
});

/** Un segundo usuario admin, para probar firmas ajenas. */
async function sembrarUsuariosAdminExtra(): Promise<{ ids: number }> {
  const r = await pool.query<{ id: number }>(
    `INSERT INTO users (codigo_cucei, nombre, rol) VALUES (NULL, 'TEST-Admin extra', 'admin') RETURNING id`,
  );
  return { ids: r.rows[0].id };
}

// ─── Fotos: limite ─────────────────────────────────────────────────────────

describe(`Fotos: limite de ${MAX_FOTOS_POR_EVENTO} por evento`, () => {
  it('no emite firma con el evento lleno; las rechazadas no cuentan', async () => {
    const id = await eventoPublicado();
    const ids = await insertarFotos(id, MAX_FOTOS_POR_EVENTO);
    await expect(
      emitirFirma({ id_evento: id, tipo_mime: 'image/png', bytes: 100 }, idAdmin, 'admin'),
    ).rejects.toMatchObject({ statusCode: 409, code: 'LIMITE_FOTOS' });

    await pool.query(`UPDATE media SET estado = 'rechazada' WHERE id_media = $1`, [ids[0]]);
    await expect(subirFoto(id)).resolves.toMatchObject({ estado: 'aprobada' });
  });

  it('vuelve a validar al registrar: dos subidas simultaneas no rebasan el limite', async () => {
    const id = await eventoPublicado();
    await insertarFotos(id, MAX_FOTOS_POR_EVENTO - 1);

    // Las dos firmas se emiten cuando aun cabe una foto.
    const firmas = await Promise.all(
      [1, 2].map(() =>
        emitirFirma({ id_evento: id, tipo_mime: 'image/png', bytes: 100 }, idAdmin, 'admin'),
      ),
    );
    for (const f of firmas) fake.recibirSubida(f.campos, PNG_1X1);

    const resultados = await Promise.allSettled(
      firmas.map((f) =>
        registrarFoto({ public_id: f.public_id, texto_alt: 'Simultanea' }, idAdmin, 'admin'),
      ),
    );
    const ok = resultados.filter((r) => r.status === 'fulfilled');
    const fallos = resultados.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(ok).toHaveLength(1);
    expect(fallos).toHaveLength(1);
    expect(fallos[0].reason).toMatchObject({ code: 'LIMITE_FOTOS' });

    const total = await pool.query<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM media WHERE id_evento = $1 AND estado <> 'rechazada'`,
      [id],
    );
    expect(total.rows[0].n).toBe(MAX_FOTOS_POR_EVENTO);
    // El archivo de la que perdio se borra del proveedor.
    expect(firmas.filter((f) => fake.existe(f.public_id))).toHaveLength(1);
  });
});

// ─── Fotos: moderacion y retiro ────────────────────────────────────────────

describe('Fotos: transiciones de moderacion', () => {
  it('las transiciones permitidas son exactamente las acordadas', () => {
    expect(TRANSICIONES_MEDIA).toEqual({
      pendiente: ['aprobada', 'rechazada'],
      aprobada: ['retirada'],
      retirada: ['aprobada', 'rechazada'],
      rechazada: [],
    });
  });

  it('pendiente -> aprobada -> retirada -> aprobada (restaurar), con auditoria', async () => {
    const id = await eventoPublicado();
    const [idMedia] = await insertarFotos(id, 1, 'pendiente');
    await moderarFoto(idMedia, 'aprobar', idAdmin);
    await moderarFoto(idMedia, 'retirar', idAdmin, 'Pedido por correo');
    await moderarFoto(idMedia, 'aprobar', idAdmin);
    expect(await estadoDe(idMedia)).toBe('aprobada');

    const historial = await historialDe('media', idMedia);
    expect(historial.map((h) => h.estado_nuevo)).toEqual(['aprobada', 'retirada', 'aprobada']);
  });

  it('no permite saltos invalidos', async () => {
    const id = await eventoPublicado();
    const [aprobada] = await insertarFotos(id, 1, 'aprobada');
    await expect(moderarFoto(aprobada, 'rechazar', idAdmin)).rejects.toMatchObject({
      code: 'TRANSICION_INVALIDA',
    });
    const [rechazada] = await insertarFotos(id, 1, 'rechazada');
    await expect(moderarFoto(rechazada, 'aprobar', idAdmin)).rejects.toMatchObject({
      code: 'TRANSICION_INVALIDA',
    });
  });

  it('rechazar una retirada la borra del proveedor y le quita la portada al evento', async () => {
    const id = await eventoPublicado();
    const foto = await subirFoto(id);
    await actualizarEvento(id, {
      ...entrada({ titulo: 'TEST-Evento publicado' }),
      id_portada: foto.id_media,
    });
    await solicitarRetiro(foto.id_media, 'Aparezco yo', null);
    expect(fake.existe(foto.proveedor_id!)).toBe(true);

    await moderarFoto(foto.id_media, 'rechazar', idAdmin);
    expect(await estadoDe(foto.id_media)).toBe('rechazada');
    expect(fake.existe(foto.proveedor_id!)).toBe(false);
    const ev = await pool.query(`SELECT id_portada FROM eventos WHERE id_evento = $1`, [id]);
    expect(ev.rows[0].id_portada).toBeNull();
  });
});

describe('Fotos: solicitar retiro', () => {
  it('oculta la foto al instante y la deja en la cola, sin guardar quien (anonimo)', async () => {
    const id = await eventoPublicado('TEST-Galeria con retiro');
    const foto = await subirFoto(id);
    const antes = await obtenerEventoPublico('test-galeria-con-retiro');
    expect(antes.fotos.map((f) => f.id_media)).toContain(foto.id_media);

    await solicitarRetiro(foto.id_media, '  Soy yo en la foto  ', null);

    const despues = await obtenerEventoPublico('test-galeria-con-retiro');
    expect(despues.fotos.map((f) => f.id_media)).not.toContain(foto.id_media);
    expect(await estadoDe(foto.id_media)).toBe('retirada');

    const [ultimo] = await historialDe('media', foto.id_media);
    expect(ultimo).toMatchObject({
      estado_anterior: 'aprobada',
      estado_nuevo: 'retirada',
      id_usuario_accion: null,
      comentario: 'Solicitud de retiro: Soy yo en la foto',
    });
  });

  it('responde 404 para fotos que no estan a la vista', async () => {
    const id = await eventoPublicado();
    const [pendiente] = await insertarFotos(id, 1, 'pendiente');
    await expect(solicitarRetiro(pendiente, null, null)).rejects.toMatchObject({
      statusCode: 404,
    });
    const borrador = await crearEvento(entrada({ titulo: 'TEST-Borrador' }), idAdmin);
    const [enBorrador] = await insertarFotos(borrador.id_evento, 1, 'aprobada');
    await expect(solicitarRetiro(enBorrador, null, null)).rejects.toMatchObject({
      statusCode: 404,
    });
  });

  it('limita el motivo a 500 caracteres', async () => {
    const id = await eventoPublicado();
    const [idMedia] = await insertarFotos(id, 1, 'aprobada');
    await expect(solicitarRetiro(idMedia, 'x'.repeat(501), null)).rejects.toMatchObject({
      code: 'MOTIVO_DEMASIADO_LARGO',
    });
  });
});

// ─── Limpieza de huerfanas ─────────────────────────────────────────────────

describe('Limpieza de subidas huerfanas', () => {
  it('borra archivo y firma de las subidas vencidas que nunca se registraron', async () => {
    const id = await eventoPublicado();
    const firma = await emitirFirma(
      { id_evento: id, tipo_mime: 'image/png', bytes: 100 },
      idAdmin,
      'admin',
    );
    fake.recibirSubida(firma.campos, PNG_1X1);
    const registrada = await subirFoto(id);
    await pool.query(
      `UPDATE media_firmas SET expira_en = now() - interval '1 minute' WHERE id_evento = $1`,
      [id],
    );

    const r = await limpiarSubidasHuerfanas();
    expect(r.borradas).toBeGreaterThanOrEqual(1);
    expect(fake.existe(firma.public_id)).toBe(false);
    // La registrada no se toca.
    expect(fake.existe(registrada.proveedor_id!)).toBe(true);
    const quedan = await pool.query(`SELECT 1 FROM media_firmas WHERE public_id = $1`, [
      firma.public_id,
    ]);
    expect(quedan.rowCount).toBe(0);
  });
});

// ─── Sal del hash de IPs ───────────────────────────────────────────────────

describe('Sal del hash de IPs de los retiros', () => {
  it('en produccion es obligatoria y debe tener al menos 16 caracteres', () => {
    expect(() => salDeIp({ NODE_ENV: 'production' })).toThrow(/RETIRO_IP_SALT es obligatoria/);
    expect(() => salDeIp({ NODE_ENV: 'production', RETIRO_IP_SALT: 'corta' })).toThrow(
      /al menos 16/,
    );
    expect(salDeIp({ NODE_ENV: 'production', RETIRO_IP_SALT: 'x'.repeat(32) })).toBe(
      'x'.repeat(32),
    );
  });

  it('el hash no contiene la IP y cambia con la sal', () => {
    const a = hashDeIp('198.51.100.7', 's'.repeat(16));
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).toBe(hashDeIp('198.51.100.7', 's'.repeat(16)));
    expect(a).not.toBe(hashDeIp('198.51.100.7', 't'.repeat(16)));
  });
});

// ─── Proveedor de almacenamiento ───────────────────────────────────────────

describe('Configuracion del almacenamiento', () => {
  const cloudinary = {
    CLOUDINARY_CLOUD_NAME: 'demo',
    CLOUDINARY_API_KEY: 'key',
    CLOUDINARY_API_SECRET: 'secret',
  };

  it('en produccion se niega a usar el proveedor falso', () => {
    expect(() =>
      crearStorageProvider({ NODE_ENV: 'production', STORAGE_PROVIDER: 'fake', ...cloudinary }),
    ).toThrow(/STORAGE_PROVIDER debe ser "cloudinary"/);
  });

  it('en produccion dice exactamente que variables faltan', () => {
    expect(() =>
      crearStorageProvider({ NODE_ENV: 'production', CLOUDINARY_CLOUD_NAME: 'demo' }),
    ).toThrow(
      'Faltan variables de entorno de Cloudinary: CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET',
    );
  });

  it('con todo configurado usa Cloudinary; en desarrollo, el falso por defecto', () => {
    expect(crearStorageProvider({ NODE_ENV: 'production', ...cloudinary })).toBeInstanceOf(
      CloudinaryStorageProvider,
    );
    expect(crearStorageProvider({ NODE_ENV: 'development' })).toBeInstanceOf(FakeStorageProvider);
  });

  it('firma como documenta Cloudinary', () => {
    // Ejemplo de https://cloudinary.com/documentation/authentication_signatures
    expect(
      firmarParametrosCloudinary(
        {
          eager: 'w_400,h_300,c_pad|w_260,h_200,c_crop',
          public_id: 'sample_image',
          timestamp: '1315060510',
        },
        'abcd',
      ),
    ).toBe('bfd09f95f331f558cbd1320e67aa8d488770583e');
  });

  it('la firma de subida fija public_id, formatos y transformacion', () => {
    const p = new CloudinaryStorageProvider({ cloudName: 'demo', apiKey: 'k', apiSecret: 's' });
    const { url, campos } = p.firmarSubida('vitrina/eventos/1/abc');
    expect(url).toBe('https://api.cloudinary.com/v1_1/demo/image/upload');
    expect(campos).toMatchObject({
      public_id: 'vitrina/eventos/1/abc',
      allowed_formats: 'jpg,png,webp',
      tags: 'vitrina-pendiente',
      transformation: 'c_limit,w_2000,h_2000',
      api_key: 'k',
    });
    const { api_key: _k, signature, ...firmados } = campos;
    expect(signature).toBe(firmarParametrosCloudinary(firmados, 's'));
  });

  it('lee formato y dimensiones de PNG', () => {
    expect(leerInfoImagen(PNG_1X1)).toEqual({ formato: 'png', ancho: 1, alto: 1 });
    expect(leerInfoImagen(Buffer.from('no es imagen'))).toBeNull();
  });
});
