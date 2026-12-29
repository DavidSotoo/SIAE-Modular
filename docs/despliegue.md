# Despliegue gratuito (Vercel + Neon)

Guía para poner SIAE-Modular en la web sin costo. La aplicación queda repartida
en tres piezas:

| Pieza         | Dónde                                            | Plan gratuito                       |
| ------------- | ------------------------------------------------ | ----------------------------------- |
| Base de datos | Neon (Postgres serverless)                       | 1 GB por proyecto, 100 CU-horas/mes |
| Backend       | Vercel, proyecto con _Root Directory_ `backend`  | Funciones serverless                |
| Frontend      | Vercel, proyecto con _Root Directory_ `frontend` | Estático                            |

Son **dos proyectos de Vercel sobre el mismo repositorio**. Es el patrón de
monorepo que Vercel soporta de forma nativa, y es para lo que el código ya
estaba escrito: `CORS_ORIGINS` existe precisamente porque la API y el frontend
viven en orígenes distintos.

---

## 1. Base de datos en Neon

1. Entrar a [neon.tech](https://neon.tech) con la cuenta de GitHub y crear un
   proyecto Postgres.
2. Copiar la cadena de conexión **pooled** (la que incluye `-pooler` en el host).
   Es la que conviene en serverless, donde cada instancia abre su propio pool.
3. Cargar el esquema y los catálogos, en este orden:

```bash
export DATABASE_URL='postgresql://...-pooler...neon.tech/neondb?sslmode=require'

for f in database/migrations/0*.sql; do
  echo "--- $f"
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$f"
done

psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/seeds/001_catalogs.sql
```

Las habilidades y las áreas de interés viven en `database/seeds/`, **no** en las
migraciones: `docker-compose.yml` solo monta `migrations/` como `initdb.d`, por
eso en local la siembra se corre aparte. Sin este último paso los selectores de
habilidades y áreas aparecen vacíos.

Comprobar que quedó bien:

```bash
psql "$DATABASE_URL" -c '\dt' -c 'SELECT COUNT(*) FROM skills;'
```

## 2. Backend en Vercel

Crear un proyecto nuevo importando el repositorio y poner **Root Directory** en
`backend`. El resto lo resuelve `backend/vercel.json`, que compila con `tsc` y
manda todas las rutas a la función de `backend/api/index.js`.

Variables de entorno del proyecto:

| Variable           | Valor                                                         |
| ------------------ | ------------------------------------------------------------- |
| `DATABASE_URL`     | la cadena _pooled_ de Neon                                    |
| `JWT_SECRET`       | uno nuevo, **no** el de local (`openssl rand -base64 32`)     |
| `CORS_ORIGINS`     | la URL del frontend, p. ej. `https://siae-modular.vercel.app` |
| `NODE_ENV`         | `production`                                                  |
| `ADMIN_EMAILS`     | correos de administrador, separados por coma                  |
| `GOOGLE_CLIENT_ID` | solo si no se usa el que ya trae el código por defecto        |

`CORS_ORIGINS` y `JWT_SECRET` son obligatorias: `app.ts` lanza un error al
arrancar si faltan en producción, a propósito, para que no haya un despliegue
silenciosamente inseguro. `JWT_SECRET` además debe medir 32+ caracteres y no
ser un valor de ejemplo; cómo generarlo y rotarlo, en la
[sección 9](#9-jwt_secret-generarlo-rotarlo-y-cuándo).

Comprobación:

```bash
curl https://<backend>.vercel.app/health   # {"status":"ok"}
```

## 3. Frontend en Vercel

Otro proyecto sobre el mismo repositorio, con **Root Directory** en `frontend`.
Vercel detecta Vite solo.

| Variable       | Valor                              |
| -------------- | ---------------------------------- |
| `VITE_API_URL` | `https://<backend>.vercel.app/api` |

Es un Secret de solo escritura y se queda como está, también en Preview: para
cambiar sus entornos habría que reescribir el valor. En Preview **se ignora**:
ahí el frontend llama a `/api` en su propio origen (ver
[sección 8](#la-api-en-preview-reenvío-por-el-mismo-origen)).

**Esta variable es de _build time_, no de ejecución.** `frontend/vite.config.ts`
la lee para meter el origen de la API en el `connect-src` de la Content Security
Policy. Si falta o está mal, el navegador bloqueará todas las llamadas a la API
y la aplicación cargará pero sin datos. Al cambiarla hay que **redesplegar**,
no basta con guardarla.

### Cabeceras de seguridad

`frontend/vercel.json` manda en todas las rutas:

| Cabecera                  | Valor                                      | Para qué                                                         |
| ------------------------- | ------------------------------------------ | ---------------------------------------------------------------- |
| `X-Frame-Options`         | `DENY`                                     | Ningún sitio puede meter la app en un iframe (clickjacking).     |
| `Content-Security-Policy` | `frame-ancestors 'none'`                   | Lo mismo, en su forma moderna. Solo esa directiva: ver abajo.    |
| `X-Content-Type-Options`  | `nosniff`                                  | El navegador no adivina tipos (un `.txt` no se ejecuta como JS). |
| `Referrer-Policy`         | `strict-origin-when-cross-origin`          | A otros sitios solo llega el origen, nunca la ruta con el hash.  |
| `Permissions-Policy`      | `camera=(), microphone=(), geolocation=()` | La app no usa esas APIs; ningún script puede pedirlas.           |

La CSP completa sigue en el `<meta>` que inyecta `vite.config.ts`. Un `<meta>`
**no** puede llevar `frame-ancestors` (el navegador la ignora ahí), por eso esa
directiva va en la cabecera. El navegador aplica las dos políticas a la vez.

`vite.config.ts` lee esas mismas cabeceras de `vercel.json` y las sirve en
`npm run dev` y en `vite preview`; las pruebas e2e (`e2e/cabeceras.spec.ts`)
comprueban que lleguen y que un iframe de otro sitio quede bloqueado.

El botón de Google no se ve afectado: es la app la que contiene el iframe de
`accounts.google.com`, no al revés, y `frame-ancestors`/`X-Frame-Options` solo
limitan quién puede enmarcar a la app.

**Comprobar en producción** (tras cada despliegue que toque `vercel.json`):

```bash
curl -sI https://siae-modular-front.vercel.app/ | grep -iE 'x-frame|content-security|nosniff|referrer|permissions'
curl -sI https://siae-modular-front.vercel.app/eventos | grep -i x-frame-options
```

Deben salir las cinco cabeceras en la primera y `X-Frame-Options: DENY` en la
segunda. También sirve DevTools → Network → el documento → Response Headers.
Después, abrir `#/login` y confirmar que aparece "Acceder con Google".

En local el botón real de Google no aparece: los orígenes `localhost` no están
autorizados en el cliente OAuth y Google responde "The given origin is not
allowed". Las pruebas e2e usan un cliente de Google falso.

## 4. Google OAuth

En la consola de Google Cloud (proyecto `siae-modular`, cliente OAuth
"SIAE-Modular Web"), añadir la URL del frontend a **Orígenes de JavaScript
autorizados**:

```
https://<frontend>.vercel.app
```

Sin esto el botón de "Acceder con Google" falla en producción, aunque funcione
en local.

## 5. Prueba de extremo a extremo

1. Abrir el frontend y entrar con una cuenta `@alumnos.udg.mx`.
2. Completar el perfil (código CUCEI) la primera vez.
3. Crear un proyecto y subir un protocolo PDF.
4. Entrar con una cuenta `@academicos.udg.mx`, abrir el protocolo y validarlo.
5. Entrar con un correo de `ADMIN_EMAILS` y emitir el folio.

## 6. Vitrina y Eventos (migración 009 + Cloudinary)

Eventos públicos (`/eventos`) con galería de fotos. Las fotos **no** se guardan
en Neon: el navegador las sube directo a Cloudinary con una firma de un solo uso
que emite el backend, y la base guarda solo la URL y los metadatos.

### Orden exacto para producción

**El orden importa:** el backend nuevo no arranca sin las variables de
Cloudinary (paso 3), y el frontend nuevo llama a rutas que solo existen en el
backend nuevo (paso 4).

**1) Respaldo de la base**

```bash
export DATABASE_URL='postgresql://...-pooler...neon.tech/neondb?sslmode=require'
pg_dump "$DATABASE_URL" -Fc -f respaldo-antes-009-$(date +%Y%m%d-%H%M).dump
```

`pg_dump` debe ser de la misma versión mayor que el Postgres de Neon o más
nueva. Alternativa equivalente: en la consola de Neon, crear una _branch_ de
respaldo antes de migrar (se restaura con un clic).

**2) Aplicar la migración 009**

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/migrations/009_vitrina_eventos.sql
psql "$DATABASE_URL" -c '\dt' # deben aparecer eventos, media, media_firmas, retiro_solicitudes, vitrina_auditoria
```

Solo crea tipos, tablas e índices nuevos: no toca ninguna tabla existente. Es
seguro aplicarla con la versión anterior del backend todavía en línea. **No**
correr `database/seeds/002_vitrina_eventos.sql` en producción: son datos de
ejemplo para local.

**3) Cloudinary y variables de entorno**

1. Crear una cuenta en [cloudinary.com](https://cloudinary.com) (plan gratuito).
2. En _Settings → API Keys_ copiar **Cloud name**, **API Key** y **API Secret**.
   No hace falta crear un _upload preset_: las subidas van firmadas por el
   backend.
3. En el proyecto **backend** de Vercel (_Settings → Environment Variables_),
   en los entornos _Production_ **y** _Preview_ (con una
   `DATABASE_URL` distinta en Preview, ver la sección 8):

| Variable                | Valor                                  |
| ----------------------- | -------------------------------------- |
| `STORAGE_PROVIDER`      | `cloudinary`                           |
| `CLOUDINARY_CLOUD_NAME` | el _Cloud name_                        |
| `CLOUDINARY_API_KEY`    | la _API Key_                           |
| `CLOUDINARY_API_SECRET` | el _API Secret_ (nunca en el frontend) |

El frontend **no** necesita variables nuevas: la CSP de `vite.config.ts` ya
permite `res.cloudinary.com` (imágenes) y `api.cloudinary.com` (subida).

Con `NODE_ENV=production`, el backend se niega a arrancar si
`STORAGE_PROVIDER` no es `cloudinary` o si falta alguna de las tres
credenciales, y el error dice exactamente qué falta (se ve en los _logs_ de la función en Vercel).

**4) Desplegar el backend** (redeploy del proyecto `backend`) y comprobar:

```bash
curl https://<backend>.vercel.app/health                 # {"status":"ok"}
curl https://<backend>.vercel.app/api/public/eventos     # {"eventos":[],...}
```

**5) Desplegar el frontend** (redeploy del proyecto `frontend`) y comprobar:

- `https://<frontend>.vercel.app/eventos` abre sin sesión.
- Con un correo de `ADMIN_EMAILS`: _Eventos_ en el menú → crear un evento,
  publicarlo, subir una foto (la barra de progreso avanza y la foto aparece en
  la galería). Abrir `/eventos/<slug>` en una ventana privada.

### Cómo revertir

1. Volver a desplegar la versión anterior del **frontend** y del **backend**
   (en Vercel: _Deployments_ → la anterior → _Promote to Production_).
2. Revertir la base:

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/rollbacks/009_vitrina_eventos_down.sql
```

El script hace `DROP` en orden inverso (`retiro_solicitudes`, `vitrina_auditoria`, `media_firmas`,
`media`, `eventos` y luego los tipos) dentro de una transacción. **Borra todos
los eventos, fotos registradas y su auditoría.** Las imágenes en Cloudinary no
se tocan: se pueden borrar desde su consola filtrando por la carpeta `vitrina/`.
Si se prefiere no perder nada, restaurar el respaldo del paso 1 en lugar de
correr el script.

### Limpieza de subidas huérfanas

Si alguien sube una foto a Cloudinary y nunca la registra (cerró la pestaña, se
cayó la red), el archivo se queda allá con la etiqueta `vitrina-pendiente`. La
limpieza borra el archivo y la firma de: (a) firmas vencidas (15 min) que nunca
se usaron, y (b) firmas usadas hace más de 1 hora sin foto registrada. De paso
borra las solicitudes de retiro públicas que quedaran de la versión anterior,
con su hash de IP (ver la sección 6 quinquies). Se corre
a mano cuando haga falta (p. ej. una vez por semana):

```bash
cd backend
DATABASE_URL='...' NODE_ENV=production STORAGE_PROVIDER=cloudinary CLOUDINARY_CLOUD_NAME='...' CLOUDINARY_API_KEY='...' CLOUDINARY_API_SECRET='...' npm run limpiar:huerfanas
# Limpieza terminada: N revisadas, N borradas, 0 con error. Solicitudes de retiro de más de 24 h borradas: N.
```

Como red extra, en la _Media Library_ de Cloudinary se pueden buscar los
archivos con la etiqueta `vitrina-pendiente`: las fotos registradas la pierden
al registrarse.

### En local

Sin configurar nada se usa el proveedor falso (`STORAGE_PROVIDER=fake` por
defecto fuera de producción): las fotos se guardan en la carpeta temporal del
sistema y las sirve el propio backend en `/api/media/fake/...`. Para tener datos
de ejemplo:

```bash
docker exec -i siae-modular-db-1 psql -U siae_admin -d siae_modular < database/migrations/009_vitrina_eventos.sql   # solo si el volumen ya existía
docker exec -i siae-modular-db-1 psql -U siae_admin -d siae_modular < database/seeds/002_vitrina_eventos.sql
```

## 6 bis. Vitrina de proyectos (migración 010)

Fichas públicas de proyectos, consentimiento del equipo, agenda de eventos y
buscador sin acentos. **No trae variables de entorno nuevas** y reutiliza
Cloudinary tal como quedó en la sección 6.

**Historial de consentimientos.** La 010 también crea `consentimiento_eventos`
(enum `accion_consentimiento`: `otorgado`, `revocado`). `consentimientos` es el
estado vigente; cada vez que alguien otorga o revoca, el backend inserta un
evento en la misma transacción. La tabla es **solo de inserción**: los triggers
`consentimiento_eventos_sin_cambios` (`BEFORE UPDATE OR DELETE`, por fila) y
`consentimiento_eventos_sin_truncate` (`BEFORE TRUNCATE`) lanzan
_"consentimiento_eventos es solo de inserción…"_. Guarda lo mínimo: usuario,
ficha, acción, versión del aviso y fecha (sin IP, user agent ni correo). Las FK
son `ON DELETE RESTRICT`: no se puede borrar un usuario ni una ficha con
historial. Solo la coordinación lo consulta, en
`GET /api/admin/fichas/:id/consentimientos` y en _Fichas de la vitrina →
Aprobaciones_.

**1) Verificar `unaccent` en la branch de Neon** (antes de migrar):

```bash
psql "$DATABASE_URL" -c "SELECT name, default_version FROM pg_available_extensions WHERE name = 'unaccent';"
```

Debe devolver una fila (Neon la ofrece en la versión 1.1). La migración hace
`CREATE EXTENSION IF NOT EXISTS unaccent`, y el envoltorio
`vitrina_unaccent()` califica el esquema y el diccionario
(`public.unaccent('public.unaccent'::regdictionary, …)`), así que no depende del
`search_path`.

**2) Respaldo y migración** (igual que en la sección 7: primero la branch de
respaldo en Neon). Aplicar con `psql -f` **sin** `--single-transaction`: el
`ALTER TYPE … ADD VALUE 'ficha'` va antes del `BEGIN` del archivo a propósito.

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/migrations/010_vitrina_fichas.sql
```

**3) Verificación posterior** (solo lectura: en producción no se escribe nada,
ni siquiera dentro de una transacción que se revierte; si alguien la corre sin
el `BEGIN` o con autocommit, se quedaría una fila falsa)

```bash
psql "$DATABASE_URL" -c "SELECT enum_range(NULL::entidad_auditoria);"   # {evento,media,ficha}
psql "$DATABASE_URL" -c "SELECT to_tsvector('spanish', vitrina_unaccent('Gestión')) @@ websearch_to_tsquery('spanish', vitrina_unaccent('gestion'));"   # t
psql "$DATABASE_URL" -c "SELECT to_regclass('public.consentimiento_eventos');"   # consentimiento_eventos (no NULL)
psql "$DATABASE_URL" -c "SELECT tgname, tgenabled FROM pg_trigger WHERE tgrelid = 'public.consentimiento_eventos'::regclass AND NOT tgisinternal;"   # consentimiento_eventos_sin_cambios y consentimiento_eventos_sin_truncate, tgenabled = O en ambos
psql "$DATABASE_URL" -c "SELECT 'public.consentimiento_eventos_inmutable()'::regprocedure;"   # consentimiento_eventos_inmutable() (si no existe, da error)
psql "$DATABASE_URL" -c "SELECT enum_range(NULL::accion_consentimiento);"   # {otorgado,revocado}
curl -s https://<backend>/api/public/fichas            # {"fichas":[],"pagina":1,...}
curl -s https://<backend>/api/public/destacados        # []
```

Que el trigger bloquea `UPDATE`, `DELETE` y `TRUNCATE` **no se prueba en
producción**: ya lo prueba el CI contra la misma migración
(`backend/tests/fichas-servicios.test.ts`, "UPDATE, DELETE y TRUNCATE directos
sobre consentimiento_eventos fallan"). En producción basta con confirmar, con
las consultas de arriba, que la tabla, los dos triggers (habilitados), la
función y el enum existen.

**Revertir:** `database/rollbacks/010_vitrina_fichas_down.sql`. **No borra
datos por su cuenta**: si ya hay historial de consentimientos
(`consentimiento_eventos`), fichas, fotos de fichas o auditoría de fichas,
aborta con un mensaje y hay que limpiarlas antes a mano (las fotos también en
Cloudinary, carpeta `vitrina/fichas/`). No borra la extensión `unaccent`.

En local, después de la 010: `database/seeds/003_vitrina_fichas.sql` siembra
cuatro fichas `TEST-` (una histórica publicada sin nombres), con el evento
`otorgado` de cada consentimiento sembrado. Es idempotente.

Las pruebas (backend y e2e) borran su propio historial con
`backend/tests/limpiezaHistorial.ts`, que apaga el trigger de filas dentro de
una sola transacción. Ese helper se niega a correr con `NODE_ENV=production` o
si el host de la base contiene `neon.tech`; nada en `backend/src` puede apagar
el trigger.

## 6 ter. Notificaciones (migración 011 + Gmail)

Avisos en la app (campana) y correos de servicio con la API de Gmail para los
eventos del protocolo y la asesoría. Detalle completo, Personal mode en Google
Cloud y el script del refresh token: [`notificaciones.md`](notificaciones.md).

**Orden para producción** (además de la sección 7):

1. **Google Cloud** (con la cuenta de Gmail dedicada): proyecto en Personal
   mode, cliente _Desktop app_, Gmail API activada, y `npm run gmail:token` en
   local para obtener el refresh token (solo sale en la terminal).
2. **Variables en Vercel, proyecto del backend:**

   | Variable                                                        | Production                                   | Preview  |
   | --------------------------------------------------------------- | -------------------------------------------- | -------- |
   | `EMAIL_PROVIDER`                                                | `gmail`                                      | `fake`   |
   | `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN` | las de la cuenta dedicada (Sensitive)        | —        |
   | `EMAIL_FROM`                                                    | `Avisos SIAE <la-cuenta-dedicada@gmail.com>` | —        |
   | `APP_URL`                                                       | la URL del frontend (`https://…`, sin ruta)  | la misma |
   | `CRON_SECRET`                                                   | `openssl rand -hex 32` (Sensitive)           | —        |

   Sin Gmail completo el backend de producción **sí arranca**: los avisos de la
   app funcionan y los correos esperan `pendiente` (sin contar intentos) hasta
   configurar y redesplegar; lo avisa en el log. En cambio, con
   `EMAIL_PROVIDER=gmail` en Preview **no arranca**: el Preview usa una copia de
   datos reales y nunca debe escribirle a nadie.

3. **Migración en la branch `preview` de Neon** y prueba en la vista previa del
   PR (campana y _Mi Perfil → Correos que recibo_; con `fake` no sale correo).
4. **Respaldo** de producción en Neon (`respaldo-antes-011`) y **migración en
   producción**:
   `psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/migrations/011_notificaciones.sql`.
   Solo agrega tipos, tablas y una columna que admite NULL: convive con el
   backend anterior.
5. Merge. Después: en Vercel → _Schedules_ debe aparecer `correos-reintentos`
   (activo en Production) y en _Cron Jobs_ `/api/interno/mantenimiento-diario`.
   Lanzar **Run Schedule** una vez y revisar que el log no diga "sin
   configurar". Verificación con un correo real: ver la lista del PR.

**Revertir:** `database/rollbacks/011_notificaciones_down.sql` (aborta si hay
avisos, correos, preferencias o solicitudes con alumno solicitante: respaldarlos
y borrarlos a mano antes). Para solo dejar de enviar correos basta con quitar
`EMAIL_PROVIDER` (o poner otro valor) y redesplegar.

## 6 quater. Consentimiento por contenido (migración 012)

El consentimiento vale solo para el contenido que la persona aceptó (#36,
detalle en [`notificaciones.md`](notificaciones.md#consentimiento-por-contenido-36)).
La 012 agrega `huella_contenido TEXT NULL` en `consentimientos` y
`consentimiento_eventos`, y `media.subida_por_coordinacion BOOLEAN NOT NULL
DEFAULT false` (en `true` para las fotos de fichas cuyo autor es admin al
aplicarla). Convive con el backend anterior: inserta sin las columnas, la
huella queda NULL (no vigente) y una foto sin la columna cuenta como del
equipo. El historial sigue siendo solo de inserción (no se tocan sus
triggers ni sus filas).

**Efecto al desplegar:** el aviso sube a `2026-12-v2` y ningún consentimiento
anterior tiene huella, así que **nadie tiene un consentimiento vigente**. Las
fichas publicadas siguen publicadas. Las que estén **en revisión** no se
pueden aprobar hasta que su equipo acepte de nuevo (pueden hacerlo sin
editar); no se envía ningún aviso automático. Antes del merge, contar las
fichas por estado (solo lectura):

```sql
SELECT estado_publicacion, count(*) AS fichas
FROM vitrina_fichas
WHERE NOT es_historico
GROUP BY estado_publicacion
ORDER BY estado_publicacion;
```

Si hay fichas `en_revision`, avisar a esos equipos (y a su mentor) que deben
entrar a Mi vitrina y aceptar la versión actual.

**Orden para producción** (además de la sección 7): migración en la branch
`preview` de Neon y prueba en la vista previa; respaldo de producción
(`respaldo-antes-012`); la consulta de arriba; migración en producción
(`psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/migrations/012_consentimiento_por_contenido.sql`);
merge.

**Revertir:** `database/rollbacks/012_consentimiento_por_contenido_down.sql`.
Aborta si ya hay huellas guardadas (en `consentimientos` o en el historial):
son la prueba de qué aceptó cada quien, y el historial es solo de inserción.
Antes de que exista la primera aceptación con el backend nuevo, revierte sin
perder nada (`subida_por_coordinacion` se reconstruye desde `users.rol`).

## 6 quinquies. Aprobación por mayoría y fin del retiro público (sin migración)

La ficha se publica con la mayoría del equipo (detalle en
[`notificaciones.md`](notificaciones.md#aprobación-del-equipo-por-mayoría)) y
los visitantes ya no piden el retiro de una foto desde la página: acuden a la
coordinación. **No trae migración ni variables nuevas.**

**1) Antes del merge: retiros de fotos sin decidir** (solo lectura):

```sql
SELECT m.id_media,
       CASE WHEN m.estado = 'aprobada' THEN 'visible, solicitud sin decidir'
            ELSE 'oculta, falta restaurar o rechazar' END AS situacion,
       e.titulo AS evento, m.retiro_solicitado_en, r.fecha AS pedida_en
FROM media m
LEFT JOIN eventos e ON e.id_evento = m.id_evento
LEFT JOIN LATERAL (
  SELECT a.comentario, a.fecha FROM vitrina_auditoria a
  WHERE a.entidad = 'media' AND a.id_entidad = m.id_media
    AND a.estado_nuevo IN ('retirada', 'retiro_solicitado')
  ORDER BY a.fecha DESC, a.id_auditoria DESC LIMIT 1
) r ON true
WHERE (m.estado = 'aprobada' AND m.retiro_solicitado_en IS NOT NULL)
   OR (m.estado = 'retirada' AND r.comentario LIKE 'Solicitud de retiro%')
ORDER BY 2, 1;
```

- _visible, solicitud sin decidir_: **decidirlas antes del merge** en
  _Moderación → Retiro solicitado_; esa pestaña desaparece.
- _oculta, falta restaurar o rechazar_: no urge. Siguen en _Retiradas_, con sus
  botones de siempre.

Repetir la consulta **después** del despliegue, por si entró una solicitud
entre medio. Una foto visible de esa lista se busca en _Aprobadas_ y se retira
ahí.

**2) Efecto del aviso `2026-12-v3`:** ninguna aprobación anterior cuenta. Las
fichas publicadas siguen publicadas, pero el primer retiro de una aprobación o
el primer integrante nuevo las devuelve a borrador. Las que estén **en
revisión** no se pueden publicar hasta que la mayoría apruebe la v3; no sale
ningún aviso automático. Contarlas con la consulta de la sección 6 quater y
avisar a esos equipos y a su mentor.

**3) Visto bueno de la coordinación al aviso v3:** no bloquea el merge, pero sí
la **primera ficha real**.

**4) `RETIRO_IP_SALT`:** el backend ya no la usa. Borrarla de Vercel
(Production y Preview) solo cuando ya no se piense revertir: **la versión
anterior no arranca sin ella**.

**5) Más de 24 h después del despliegue:** correr `npm run limpiar:huerfanas`
una vez para borrar los últimos hashes de IP de `retiro_solicitudes`.

**Revertir:** _Instant Rollback_ en Vercel de backend y frontend; la base no
cambia. La versión anterior exige a todo el equipo con el aviso v2, así que las
aprobaciones dadas con la v3 no le cuentan.

**Tablas que quedan sin uso** (no se borran en este cambio):
`retiro_solicitudes` y `media.retiro_solicitado_en`.

## 7. Orden obligatorio de despliegue (todo PR)

**Por qué:** el merge a `main` publica **solo** en producción, backend y
frontend a la vez. Con el PR #27 el código nuevo salió antes de que existieran
la migración 009 y las variables nuevas; el backend no arrancó y estuvo caído
unos 17 minutos. Desde entonces, la plantilla de PR
(`.github/pull_request_template.md`) trae la sección _Despliegue_ y este es el
orden:

**Antes del merge**

1. **¿Trae migración?** (archivos nuevos en `database/migrations/`)
   1. Respaldo: en la consola de Neon, _Branches → Create branch_ desde la
      rama de producción, con un nombre como `respaldo-antes-010`. Se crea al
      instante y se puede restaurar desde ahí. (Alternativa: `pg_dump`, ver la
      sección 6.)
   2. Aplicar la migración en producción:
      `psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/migrations/0NN_*.sql`.
      Toda migración debe poder convivir con el backend anterior (solo agregar
      tablas o columnas); si no, hay que partirla en dos PRs.
   3. Aplicarla también en la branch `preview` de Neon (sección 8).
   4. Marcar en el PR la casilla "Migración aplicada en Neon".
2. **¿Trae variables nuevas o cambiadas?** Agregarlas en el proyecto de Vercel
   que corresponda, en **Production y en Preview** (sección 8), y marcar la
   casilla. Una variable nueva solo la ve un despliegue hecho después de
   guardarla.
3. Con todo marcado y el CI en verde, hacer el merge.

**Después del merge** (Vercel despliega solo, 1–2 minutos)

```bash
curl -s https://siae-modular.vercel.app/health            # {"status":"ok"}
curl -s https://siae-modular.vercel.app/api/<ruta-nueva>  # la ruta que trae el PR
curl -sI https://siae-modular-front.vercel.app/ | head -1 # HTTP/1.1 200 OK
```

Si `/health` no responde, revisar _Deployments → (el último) → Logs_: el
backend dice al arrancar qué variable le falta.

**Check obligatorio en CI.** El workflow `.github/workflows/pr-despliegue.yml`
(job **"Lista de despliegue"**) falla si el PR agrega un archivo en
`database/migrations/` y la casilla "Migración aplicada en Neon" no está
marcada. Corre también al editar la descripción, así que basta con marcar la
casilla para que pase. Conviene hacerlo obligatorio en _Settings → Branches →
main → Require status checks → "Lista de despliegue"_.

### Instant Rollback en Vercel

Si producción falla después del merge, primero se regresa y luego se
investiga. _Instant Rollback_ vuelve a poner en producción un despliegue
anterior **sin reconstruirlo**, en segundos, con el código y las variables con
las que se construyó.

**Desde el panel** (en cada proyecto afectado, normalmente backend y frontend):

1. Abrir el proyecto → _Deployments_.
2. En el último despliegue de producción que funcionaba: menú `⋯` →
   _Instant Rollback_ (también está el botón _Instant Rollback_ en la
   página principal del proyecto).
3. Confirmar y comprobar `/health`.

**Desde la terminal:**

```bash
vercel rollback                       # al despliegue de producción anterior
vercel rollback <url-del-despliegue>  # a uno en concreto
vercel rollback status                # ver cómo va
```

A tener en cuenta:

- En el plan gratuito (Hobby) solo se puede volver al despliegue de
  producción **inmediatamente anterior**.
- Tras un rollback, Vercel **deja de publicar solo** los siguientes merges a
  `main` en producción. Cuando el arreglo esté listo, hay que promoverlo a
  mano (_Promote to Production_) o usar _Undo Rollback_.
- El rollback **no revierte la base de datos**. Una migración que solo agrega
  tablas o columnas no estorba al código anterior; si hay que deshacerla,
  usar su script de `database/rollbacks/` o restaurar la branch de respaldo.

## 8. Entorno Preview (vistas previas de los PR)

Vercel construye un despliegue _Preview_ del backend y del frontend por cada
rama y PR. Ese backend corre el código **todavía sin revisar** y debe estar
aislado de producción.

### Base de datos propia: branch `preview` de Neon

**Problema actual:** `DATABASE_URL` tiene el mismo valor en Production y en
Preview, así que cada vista previa lee y **escribe** en la base de
producción. Probar un PR en su vista previa (crear un evento, aprobar una
solicitud, subir una foto) cambia datos reales, y un PR con una migración
pendiente corre contra un esquema que no es el suyo.

**Cómo debe quedar:**

1. En Neon, _Branches → Create branch_ desde la rama de producción, con el
   nombre `preview`. Copiar su cadena de conexión **pooled**.
   - La branch nace con una copia de los datos de producción (incluidos datos
     personales de alumnos): tratarla con el mismo cuidado y no compartir su
     cadena de conexión.
   - Se puede reiniciar desde producción cuando haga falta (_Reset from
     parent_), pero eso descarta todo lo que se haya probado en ella.
2. Mantener la migración al día: toda migración nueva se aplica **primero** en
   `preview` (ahí se prueba con la vista previa del PR) y después en
   producción, antes del merge (sección 7).
3. En el proyecto **backend** de Vercel → _Settings → Environment Variables_:
   - editar la `DATABASE_URL` actual y dejarla **solo** en _Production_;
   - agregar otra `DATABASE_URL` **solo** en _Preview_ con la cadena de la
     branch `preview`.
4. Redesplegar una vista previa y comprobar en sus _logs_ o con un dato de
   prueba que no aparece en producción.

### Variables que deben existir también en Preview

| Variable                                                               | En Preview                             |
| ---------------------------------------------------------------------- | -------------------------------------- |
| `DATABASE_URL`                                                         | **distinta**: la branch `preview`      |
| `STORAGE_PROVIDER`                                                     | `cloudinary`                           |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | las mismas que en Production           |
| `JWT_SECRET`, `CORS_ORIGINS`, `NODE_ENV`, `ADMIN_EMAILS`               | como hoy                               |
| `EMAIL_PROVIDER`                                                       | `fake` (**nunca** `gmail`: no arranca) |
| `APP_URL`                                                              | la misma que en Production             |

**Por qué:** las vistas previas corren con `NODE_ENV=production`, igual que
producción, así que el backend aplica las mismas validaciones al arrancar:
con `STORAGE_PROVIDER` distinto de `cloudinary` o sin alguna de las tres credenciales de Cloudinary, **la
función no arranca** y la vista previa del PR queda caída (todas las rutas
responden 500). Es justo lo que pasó en producción con el PR #27; en Preview
se ve antes del merge, que es para lo que sirve.

Cloudinary puede ser la misma cuenta: los nombres de archivo llevan un UUID y
no chocan. Las fotos que se suban desde una vista previa quedan registradas en
la base `preview`, así que su limpieza de huérfanas se corre con la
`DATABASE_URL` de esa branch.

Las variables de Vercel solo llegan a los despliegues creados **después** de
guardarlas: tras cambiarlas, redesplegar la vista previa.

### La API en Preview: reenvío por el mismo origen

**Problema que resuelve:** el frontend de un Preview llamaba a la API de
producción (CORS la bloqueaba, y `/vitrina` mostraba "No pudimos cargar…"), y
el backend del Preview tiene Vercel Authentication, así que el navegador
tampoco podía llamarlo directo: la cookie de sesión de Vercel es del dominio
del frontend, y `vercel.app` cuenta cada subdominio como un sitio distinto.

**Cómo queda:**

```
navegador ──/api/...──▶ frontend Preview ──▶ api/reenvio.ts ──OIDC──▶ backend Preview (misma rama)
           (mismo origen, sesión de Vercel)                (Trusted Sources)
```

- Con `VERCEL_ENV=preview`, `vite.config.ts` compila el bundle con la API en
  `/api` (mismo origen) e **ignora `VITE_API_URL`** (`frontend/config/apiUrl.ts`).
  La CSP queda con `connect-src 'self'`, sin el origen de producción.
- `frontend/vercel.json` manda `/api/*` a la función `frontend/api/reenvio.ts`.
  Esta reenvía al **alias de rama del backend** que Vercel escribe en
  `VERCEL_RELATED_PROJECTS` (por `relatedProjects` en el mismo `vercel.json`).
  El destino nunca sale de la petición, y la función comprueba que sea un alias
  `siae-modular-git-…-angelstoodelgado-8481s-projects.vercel.app`.
- La función entra al backend con el token OIDC que Vercel le da en cada
  petición. El backend la acepta por **Trusted Sources** (frontend, Preview →
  Preview). No hay secreto compartido y nada de esto llega al navegador.
- En producción la función responde **404 sin tocar el backend**: ahí el
  frontend sigue llamando directo a `VITE_API_URL`, con el CORS de siempre.
  `CORS_ORIGINS` y el backend no cambian.

**Qué reenvía y qué no:**

| Pasa al backend                                   | No pasa                                                                         |
| ------------------------------------------------- | ------------------------------------------------------------------------------- |
| método, cuerpo, `Content-Type`, `Authorization`   | `Cookie`, `Host`, `X-Forwarded-*`, hop-by-hop, cualquier otra cabecera          |
| rutas que empiezan con `/api/` y su query         | rutas con `..`, `//`, `\`, `%2e`/`%2f`/`%5c`/`%25`/`%00`/`%3a`, `:` o `@` (400) |
| cuerpos JSON ≤ 100 KB, otros ≤ 4,5 MB (PDF: 4 MB) | más grandes: 413                                                                |
| respuesta del backend en ≤ 10 s                   | más lenta: 504 "La API de la vista previa tardó demasiado en responder"         |
| cabeceras de la respuesta                         | `Set-Cookie`, hop-by-hop; una redirección del backend se convierte en 502       |

Si `VERCEL_RELATED_PROJECTS` o el token OIDC faltan, responde 503 "La vista
previa no está configurada para llegar a la API" y deja en los logs de la
función **qué** falta (nunca el token).

**Efectos que hay que saber:**

- El backend del Preview ve todas las peticiones desde la IP de la función, no
  la del navegador. El límite por IP (`limitadorGeneral`) se comparte entre
  todos los que prueban ese Preview. En
  producción no cambia nada.
- Las fotos siguen subiendo directo del navegador a Cloudinary con la firma
  que da el backend: no pasan por la función.
- Ambos proyectos siguen con Vercel Authentication. Para abrir un Preview hay
  que tener sesión de Vercel con acceso al equipo.

**Configuración en Vercel (a mano, una vez):**

1. Backend → _Settings → Deployment Protection → Trusted Sources → Vercel
   Projects → Add_: el proyecto `siae-modular-front`, regla **solo Preview →
   Preview**.
2. Frontend → _Settings → Security_: _Secure Backend Access with OIDC
   Federation_ encendido (viene así por defecto).
3. Redesplegar el Preview del frontend.

`VITE_API_URL` no se toca: es un Secret de solo escritura y se queda en
Production y Preview. El Preview la ignora y usa `/api`.

**Comprobar** en el Preview de la rama (con sesión de Vercel):

- `/vitrina` carga datos de la base `preview`.
- `https://<frontend-preview>/api/public/fichas` responde JSON del backend por
  el mismo origen. En las DevTools, la pestaña _Network_ muestra las
  peticiones a `/api/...` del propio dominio del frontend, ninguna a
  `siae-modular.vercel.app`.
- En producción, `https://siae-modular-front.vercel.app/api/public/fichas`
  responde 404 (la función no existe fuera de Preview).

### Login con Google en Preview: no se prueba ahí

Google exige registrar cada origen exacto y no acepta comodines, y cada rama
genera un dominio distinto. Por eso **el botón de Google no funciona en los
Previews, a propósito**, y no existe ningún atajo de login para ellos.

- Los flujos **con sesión** (alumno, asesor, coordinación) se prueban en
  **local** y en las **pruebas e2e** (`npm run test:e2e`), que firman su
  propia sesión contra una base desechable.
- En el **Preview** se prueban solo las pantallas **públicas**: `/vitrina`,
  las fichas, los eventos y la galería.

---

## 9. `JWT_SECRET`: generarlo, rotarlo y cuándo

`JWT_SECRET` firma las sesiones. Quien lo conozca puede fabricar una sesión
válida de cualquier persona, incluida la coordinación. Por eso, con
`NODE_ENV=production` (Production **y** Preview), el backend **no arranca** si
el secreto:

- falta o está vacío;
- es un valor de ejemplo conocido del repositorio (`change_this_in_production`,
  `secret`, `secreto_solo_para_e2e`, `secreto_solo_para_ci`… la lista está en
  `backend/src/config/jwtSecret.ts`);
- mide menos de 32 caracteres.

El error dice cuál de las tres falla y nunca muestra el valor. Fuera de
producción (local, CI, e2e) solo se escribe un aviso en el log, también sin el
valor.

### Generarlo y dónde ponerlo

```bash
openssl rand -base64 32   # 44 caracteres aleatorios
```

Va en Vercel → proyecto del backend → _Settings → Environment Variables_ →
`JWT_SECRET`, con **un valor distinto** para Production y para Preview.

- **Nunca** se reutiliza el de local (`backend/.env`) ni ningún valor que haya
  pasado por un chat, un correo o un archivo.
- **Nunca** se versiona: no va en `.env.example`, en la documentación ni en un
  commit. `backend/.env` está en `.gitignore`.

### Cómo rotarlo

1. Generar un valor nuevo con `openssl rand -base64 32`.
2. En Vercel, reemplazar `JWT_SECRET` (Production) por el nuevo valor y
   guardar.
3. Redesplegar el backend (_Deployments_ → el último de producción →
   _Redeploy_): las variables solo llegan a los despliegues creados después de
   guardarlas.
4. Comprobar:

   ```bash
   curl https://<backend>.vercel.app/health   # {"status":"ok"}
   ```

   y luego un inicio de sesión con Google en el frontend. Si `/health` responde
   500, ver los logs de la función: el error dice qué falla del secreto.

**Efecto:** todas las sesiones abiertas se invalidan al instante. En su
siguiente acción, a cada persona la app la lleva al inicio de sesión con el
aviso de sesión expirada y vuelve a entrar con Google. No se pierden datos,
pero sí lo que alguien estuviera escribiendo sin guardar, así que conviene
rotarlo **fuera de horario** (salvo una filtración, que no espera).

### Cuándo rotarlo

- **De inmediato** si se filtró o hay sospecha (apareció en un log, un commit,
  una captura, un chat).
- Cuando alguien con acceso a las variables de Vercel **sale del equipo**.
- **Cada semestre**, entre ciclos, aunque no haya pasado nada.

---

## Límites que conviene tener presentes

- **Correos: unos 500 al día.** Es el cupo de envío de una cuenta de Gmail
  normal (ventana móvil de 24 h). Si se agota, los correos esperan 24 h sin
  contar intento; los avisos de la app no se afectan. El proceso programado
  corre cada 15 min de 7:00 a 23:00 (Guadalajara): unas 2 000 de las 5 000
  ejecuciones de Schedules que Hobby da por equipo al mes.

- **Subida máxima 4 MB.** Vercel corta los cuerpos de petición _y de respuesta_
  de sus funciones en 4,5 MB a nivel de infraestructura; no hay forma de
  subirlo. Por eso el límite de multer está en 4 MB. Si algún protocolo real lo
  supera, la salida sería Vercel Blob (1 GB gratis), que ya es otro servicio.
- **Arranque en frío.** Neon apaga el cómputo tras 5 minutos sin uso y las
  funciones de Vercel también duermen. La primera petición tras un rato de
  inactividad puede tardar unos segundos. Es lo normal en plan gratuito.
- **El límite por IP se relaja.** `express-rate-limit` guarda los contadores en
  memoria y en serverless cada instancia tiene la suya. Sigue frenando abuso
  básico, pero deja de ser un límite global exacto.
- **Los PDFs viven en la base.** Cuentan contra el 1 GB de Neon. A 4 MB por
  protocolo da de sobra para el uso previsto, pero no es almacenamiento
  ilimitado.
- **Fotos de la vitrina en Cloudinary.** El plan gratuito da 25 créditos al mes
  (almacenamiento + transferencia + transformaciones). Con fotos reducidas a
  2000 px en WebP (unos cientos de KB cada una) y 40 por evento, alcanza para
  muchos eventos. La verificación de cada foto usa la Admin API de Cloudinary,
  limitada a 500 llamadas por hora en el plan gratuito: de sobra para subir
  fotos a mano.
