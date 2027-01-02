# Bitácora de cambios técnicos — SIAE-Modular

Registro de mejoras de ingeniería (calidad, seguridad, rendimiento, accesibilidad).
Para decisiones de producto y de arquitectura ver `docs/bitacora-decisiones.md`.

Cada entrada responde: qué se identificó, por qué importaba, qué alternativas se
evaluaron, qué se decidió y qué resultado se midió.

---

## 2027-01-02 — Correo de contacto en fotos públicas y en "Correos que recibo"

**Rama:** `feat/correo-de-contacto` (desde `main`). Solo textos del frontend;
sin migración ni variables nuevas.

- **Qué se identificó:** para pedir que se quite una foto solo se ofrecía
  acudir a la coordinación, y nada decía qué hacer si los avisos caen en Spam.
- **Decisión:** la dirección vive en `CORREO_CONTACTO` (`constants.ts`), que
  debe coincidir con `EMAIL_FROM`. Bajo las fotos es un enlace `mailto`
  siempre subrayado; en Mi Perfil es texto, porque se agrega a contactos.
- **Pendiente, con la coordinación:** el aviso de la ficha
  (`ficha.service.ts`) sigue diciendo solo que se acuda a la coordinación.
- **Resultado:** 65 pruebas de frontend y 224 e2e en verde, con axe a 390 px en
  claro y oscuro.

## 2026-12-29 — La ficha se publica con la mayoría del equipo; fin del retiro público de fotos

**Rama:** `feat/aprobacion-por-mayoria` (desde `main`). **Sin migración.**
Detalle en `docs/notificaciones.md` («Aprobación del equipo por mayoría») y
`docs/despliegue.md` (6 quinquies).

- **Qué se identificó:** bastaba con que una persona no respondiera para que un
  equipo no pudiera publicar, y cualquier visitante podía ocultar una foto sin
  que nadie lo revisara antes.
- **Mayoría:** una sola función (`aprobacionEquipo.service`) cuenta las
  aprobaciones vigentes; la usan envío, mentor, retiro, ingreso de integrantes
  y las dos vistas. La ficha muestra a **todos**, aunque alguien no apruebe, y
  el aviso `2026-12-v3` lo dice. Retirar una aprobación solo la baja si se
  pierde la mayoría, y el diálogo lo avisa antes de confirmar.
- **«Retirar ficha» del equipo se quitó:** que una persona sola la retirara
  contradecía la mayoría. Para cambiarla, el equipo retira aprobaciones. La
  coordinación conserva su acción.
- **Integrantes nuevos:** quien se une a un equipo con ficha en revisión o
  publicada confirma antes que su nombre aparecerá (409 sin la confirmación).
  Al entrar se vuelve a contar la mayoría.
- **Concurrencia:** mismo orden de bloqueo en todos los flujos (proyecto →
  ficha → usuarios), con pruebas de dos retiros a la vez, retiro contra visto
  bueno del mentor, e ingreso contra ambos.
- **Fotos:** se quitaron el botón, el diálogo, la ruta (404) y los límites por
  IP y por evento. `RETIRO_IP_SALT` ya no se necesita. La galería dice a quién
  acudir (`CONTACTO_RETIRO_FOTO` en `constants.ts`). Moderación gana la pestaña
  Aprobadas con buscador, para encontrar la foto que alguien pida quitar.
- **Nombres internos:** tablas, rutas y códigos siguen diciendo
  "consentimiento": el historial es solo de inserción y renombrar arriesga sin
  aportar.
- **Sin uso, no se borran aquí:** la tabla `retiro_solicitudes` (solo la
  limpieza borra lo que quede) y la columna `media.retiro_solicitado_en`.
- **Resultado:** 475 pruebas de backend, 65 de frontend y 222 e2e en verde (el flujo
  completo con un equipo de tres, con axe, en escritorio y a 390 px).

## 2026-12-23 — Consentimiento por contenido (issue #36)

**Rama:** `feat/consentimiento-por-contenido` (desde `main`). **Migración 012**.

- **Qué se identificó:** un consentimiento seguía contando aunque la ficha
  cambiara después: alguien podía quedar "de acuerdo" con un contenido que
  nunca vio. Además, el aviso decía que tras revocar "todo el equipo vuelve a
  aceptar", pero el código solo se lo pedía a quien revocó.
- **Alternativas:** invalidar todos los consentimientos en cada guardado
  (pierde la información de "guardé sin cambios" y castiga ediciones nulas) o
  comparar `updated_at` (cambia aunque el contenido no). Se eligió una **huella**
  del contenido publicable (SHA-256 de JSON canónico con versión de formato),
  calculada solo en el backend. Las fotos van aparte, por fecha, para que
  rechazar una foto en moderación no invalide a todo el equipo.
- **Decisiones:** referencia de lo que se vio (aviso + huella + fotos) exigida
  al aceptar y comparada con la ficha bloqueada (409 en español, sin guardar
  nada); `clock_timestamp()` en `otorgado_en` y `media.created_at` (con `now()`
  una foto cuya transacción empezó antes de una aceptación quedaba "antes");
  `media.subida_por_coordinacion` fijada al registrar (el rol puede cambiar);
  "revocó" solo lo ve la propia persona, también en la API; aviso
  `2026-12-v2`; #7 a quien aceptó otra versión y con la llave del último
  evento de consentimiento.
- **Corrección en revisión (2026-12-26):** `GET mi-ficha` leía el nombre del
  área con `pool` dentro de `withSnapshot`: pedía una segunda conexión con la
  primera apartada y, con 10 peticiones a la vez, el pool se bloqueaba sin
  límite de tiempo. Ahora usa el client del snapshot, y el pool espera máximo
  10 s por una conexión (`ESPERA_CONEXION_MS`); al vencer responde el 500
  genérico. Se revisaron todas las transacciones del backend: era el único caso.
- **Resultado:** 461 pruebas de backend y 209 e2e en verde (incluye
  concurrencia con dos clientes reales y el flujo completo con axe en
  escritorio y a 390 px).

## 2026-12-22 — Notificaciones, Fase 2: avisos de la vitrina

**Rama:** `feat/notificaciones-fase2` (desde `main`). **Sin migración**: los 13
tipos ya existían desde la 011. Detalle en `docs/notificaciones.md`.

- **Qué:** avisos #7 a #13 de la vitrina (consentimiento pendiente, en
  revisión, publicada, cambios, revocada, retirada y foto por moderar) y aviso
  solo en la app a los mentores cuyas solicitudes de asesoría quedan
  canceladas cuando otro mentor acepta (se reutiliza `asesoria_solicitada`).
  "Correos que recibo" pasa a 11 interruptores en dos grupos (fieldset y
  legend); los tipos solo de app no aparecen y la API los rechaza con 400.
- **Llaves:** las transiciones usan el `id_auditoria`, porque una ficha pasa
  varias veces por el mismo estado. Para eso `insertarAuditoria` ahora
  devuelve el id, sin romper a quien lo ignora. El #7 y el #13 llevan el día
  de America/Mexico_City, calculado en un solo lugar (`diaLocal`) y probado a
  las 23:59 y a las 00:01 de Guadalajara.
- **#7 solo con la ficha completa:** misma regla que el envío a revisión
  (`camposFaltantes`, una sola lista). Avisar desde el primer guardado pediría
  aceptar un borrador vacío.
- **Correos superados:** si un cambio deja sin sentido un correo que aún no
  sale, pasa a `omitido` (`superado`) en la misma transacción y antes de crear
  el nuevo. Aplica a: #8/#9/#10 de la ficha que cambia de estado, el #7 propio
  al aceptar o revocar, y el #5 de una solicitud cancelada. Solo toca
  `pendiente`, nunca `enviando`. Se busca por llave con `LIKE` y los `_`
  escapados; el prefijo `tipo:f<id>:` evita que la ficha 1 alcance a la 12.
  Así, aprobar y revocar al mismo tiempo no deja salir un "tu ficha está
  publicada" de una ficha que terminó en borrador (las dos operaciones bloquean
  la fila de la ficha y se serializan).
- **Correos vencidos:** producción aún no tiene Gmail y los correos se
  acumulan. Un `pendiente` de más de 7 días pasa a `omitido` (`vencido`) al
  inicio de `procesarBandeja`, antes de revisar el proveedor, y
  `tomarPendientes` nunca toma uno así. La fase 1 se desplegó el 18 de
  diciembre: si esto se despliega antes del 25, la primera corrida no omite
  nada de la fase 1.
- **Campana:** los enlaces sin hash (`/vitrina/proyectos/:slug`) son una
  carga completa de página que cortaba el PATCH de "leído". Ahora el clic
  normal espera la marca hasta 1 s y navega aunque falle. Ctrl, Cmd, Shift y
  el clic central siguen abriendo otra pestaña (y también marcan leído).
- **Error que ya existía (corregido):** si la actualización de la campana
  llegaba con el foco de teclado en un aviso, el repintado destruía el enlace
  y el foco caía al `<body>`: Escape cerraba el cajón en vez del panel. Pasaba
  al abrir el panel con el servidor lento o con la actualización cada 60 s.
  Apareció como falla intermitente del e2e de teclado de la Fase 1. Ahora el
  foco vuelve al mismo aviso. Hay una prueba determinista que retiene la
  respuesta: falla sin el arreglo.
- **Pendientes:**
  - Las solicitudes de retiro de fotos de eventos también entran a moderación
    y **no** generan aviso en esta fase (decisión de producto; candidato a un
    tipo propio o a ampliar el #13).
  - [#36](https://github.com/DavidSotoo/SIAE-Modular/issues/36): el
    consentimiento sigue vigente aunque cambie el contenido de la ficha. Va en
    el siguiente PR y debe quedar resuelto antes de publicar la primera ficha
    real.
- **Verificación:**
  - Backend: 424 pruebas (378 antes). Son 46 nuevas: cada evento con
    destinatarios exactos, sin el actor, sin duplicados y con ROLLBACK;
    cambio de día en Guadalajara; los casos de superados; concurrencia
    aprobar/revocar; vencidos de 6 y 8 días con y sin proveedor;
    preferencias; capturas de asunto, HTML y texto de los 5 correos nuevos.
  - Frontend: 65 pruebas unitarias.
  - E2E: 197 (177 antes). Flujo enviar → mentor ve el aviso → aprueba → el
    equipo abre la ficha pública, con axe en escritorio y a 390 px; Ctrl+clic;
    aviso #9 viejo a "Proyecto no encontrado"; 11 interruptores; foco de la
    campana; plantillas a 600 y 390 px.
  - Capturas en `docs/notificaciones/capturas/`.

---

## 2026-12-17 — Notificaciones, Fase 1: campana y correos de servicio

**Rama:** `feat/notificaciones-fase1` (desde `main`). **Migración 011.** Detalle
en `docs/notificaciones.md`.

- **Qué:** aviso en la app y correo (API de Gmail, cuenta dedicada) para los 6
  eventos del protocolo y la asesoría. Los avisos se crean dentro de la
  transacción del cambio de estado; el correo sale después del commit con
  `waitUntil` y, si no alcanza, lo reintenta una bandeja de salida
  (`correos_salida`) que procesa un Schedule de Vercel cada 15 min.
- **Por qué Gmail en Personal mode:** sin dominio ni plan de pago, Gmail API
  es gratis; en _Testing_ el refresh token vence a los 7 días y una app
  externa sin verificar tiene pantalla de advertencia y tope de usuarios.
  Personal mode no tiene ninguna de las tres y basta porque solo autoriza la
  cuenta que envía. Se usa `fetch` directo (token y `messages.send`) en vez de
  `googleapis`.
- **Decisiones:** producción sin Gmail **arranca** y deja los correos
  pendientes sin contar intentos (las notificaciones no son críticas); Preview
  con `gmail` **no arranca** (copia de datos reales). Se decide con
  `VERCEL_ENV`, porque Preview también corre con `NODE_ENV=production`.
  `advisor_requests` no guardaba quién pidió la asesoría: se agregó
  `id_alumno_solicitante` (las anteriores avisan a todo el equipo).
- **Error que ya existía (corregido):** en móvil el fondo oscuro del cajón
  (`--z-backdrop: 90`) quedaba **encima** del cajón (`--z-drawer: 40`): un toque
  en un enlace del menú cerraba el cajón en vez de navegar. Ninguna prueba
  tocaba el cajón abierto. Ahora el cajón va por encima del fondo y cada ruta
  nueva lo cierra con su fondo.
- **Verificación:** backend 378 pruebas (61 nuevas: los 6 eventos, rollback,
  idempotencia, bandeja, cuota, concurrencia, preferencias, 401 del endpoint
  programado, arranque por entorno, plantillas y proveedor Gmail con `fetch`
  simulado); e2e 177 (40 nuevas: campana y "Correos que recibo" con axe en
  claro/oscuro, escritorio y 390 px; plantillas a 600 y 390 px con axe).
  Capturas en `docs/notificaciones/capturas/`.

---

## 2026-12-16 — Hallazgos abiertos de la auditoría QA (6, 7, 8, 9, 11 y 12)

**Rama:** `fix/auditoria-pendientes` (desde `main`). Sin migración.

### 6. Formulario "Nuevo evento"

- **Causa del desfase:** la regla global `.form-group + .form-group` metía
  margen arriba a la segunda columna de cada fila (Ciclo, Fin). Además, el
  select medía 2 px más que los inputs.
- **Qué se hizo:** el espaciado del formulario vive en `.form-evento`; los
  controles miden lo mismo (2.75 rem); Tipo/Ciclo piden 11 rem por columna y
  las fechas 16 rem, así que en celular se apilan en vez de recortarse
  ("Presentación final" y "a. m./p. m." se ven completos).
- **Fechas:** `min`/`max` del 1 de enero del año pasado al 31 de diciembre de
  dentro de dos años, y el validador del cliente rechaza años fuera de rango o
  de más de 4 dígitos. Al editar un evento más viejo, el rango se abre hasta
  sus fechas para no impedir guardar otros cambios. El backend ya exigía año de
  4 dígitos.
- **Verificación:** e2e en tema claro y oscuro, a 1280 y 390 px, en `es-MX`:
  alineación por posición, ancho de las fechas, select sin recorte, sin scroll
  lateral y axe sin violaciones.

### 7. Validación de `/api/public/eventos` y mensajes de zod

- `ciclo` usa la misma regla que `/public/fichas` (`^[0-9]{4}[AB]$`,
  normalizado a mayúsculas): 400 con "El ciclo debe tener el formato 2026A o
  2026B".
- **Página inexistente:** se eligió un 404 claro (`PAGINA_INEXISTENTE`, "La
  página 99999 no existe; hay 3 páginas") y no devolver la última página.
  Devolver otra página haría que `pagina` no coincida con lo pedido, duplicaría
  contenido en URLs distintas y escondería enlaces rotos. El frontend usa
  "Cargar más" y nunca pide una página que no existe. La página acepta hasta 9
  dígitos para que 99999 llegue al service; "abc", "0" o "1.5" siguen siendo
  400 ("la página debe ser un número entero mayor que 0").
- **Sin resultados:** `total_paginas = 1` y la página 1 responde 200 con la
  lista vacía, igual en eventos y fichas (`services/paginacion.service.ts`,
  compartido). Sin resultados no hay última página que rebasar, así que no hay 404.
- **zod en español:** `config/zodEspanol.ts` aplica `z.locales.es()` a toda la
  API (se importa al principio de `app.ts`) y traduce el "int" que el locale
  deja pasar. La subida falsa (solo pruebas) ya no reenvía el mensaje en inglés
  de multer.
- **Pruebas:** ciclo inválido y normalizado, página no numérica, página mayor
  que la última (eventos y fichas), consulta sin resultados, base vacía con los
  modelos simulados (`tests/paginacion-base-vacia.test.ts`) y un barrido de
  cuerpos y queries inválidos que falla si aparece una palabra en inglés.

### 8. Título de pestaña y un solo H1

- Los títulos de las vistas internas viven en `frontend/src/rutas.ts`, junto a
  la tabla de rutas, y el router los pone en cada cambio de vista (incluidos
  login, completar perfil y "Página no encontrada"). Se quitaron los
  `fijarTitulo` sueltos de cada página.
- e2e (`e2e/estructura.spec.ts`): recorre todas las rutas de cada rol,
  verifica "<Vista> · SIAE CUCEI" y un solo `h1`, y falla si `rutas.ts` gana
  una ruta que la lista de vistas no cubre.

### 9. Tablas

- Panel Admin, Panel de asesor y el esqueleto de carga: `caption` (oculto
  visualmente) y `scope="col"`. Eventos, agenda y fichas ya cumplían.
- e2e: en cada vista, toda tabla tiene `caption` con texto y todos sus `th`
  llevan `scope`; también la tabla de la agenda, que vive en un modal.
- A 390 px, axe marcó el título de la barra superior móvil fuera de toda
  región: la barra lleva `role="banner"` solo en las vistas internas (las
  públicas ya traen su propio `<header>`).

### 11. Eventos archivados

- `POST /api/admin/eventos/:id/eliminar` (coordinación; `requireRole('admin')`
  en el router y en la ruta). Solo si el evento **nunca se publicó**, y se
  exigen las dos señales: el estado actual no es `publicado` y la auditoría no
  tiene ninguna fila con `estado_nuevo = 'publicado'` (`eventos` no tiene
  columna de fecha de publicación). Si alguna falla, 409
  `EVENTO_PUBLICADO_ANTES`.
- En una transacción con el evento bloqueado: quita la portada, borra fotos y
  firmas (la agenda se va por cascada), borra el evento y deja la fila de
  auditoría `eliminado` con título y slug. `vitrina_auditoria` no tiene FK a
  `eventos`, así que el registro sobrevive. Los archivos del proveedor se borran
  después del commit, sin tumbar la respuesta si fallan.
- Interfaz: botón "Eliminar" solo en eventos que nunca se publicaron
  (`publicado_alguna_vez` en el listado), con confirmación en un modal; casilla
  "Mostrar archivados" apagada por defecto y un aviso de cuántos hay ocultos.
- No hay "desarchivar" (acordado).

### 12. `preferes-contrast`

- Cerrado como "no está en nuestro código": no aparece en el repositorio ni en
  su historial (`git log -S`), y tampoco hay ninguna regla `prefers-contrast`.
  Lo más probable es que viniera de un CSS de terceros cargado en producción.
  No se agregó ninguna regla.

### Conteos de #33

- En la entrada del 2026-12-15: 65 pruebas (no 64) y 18 rutas maliciosas más 3
  con `//` sin normalizar (no "20 rutas maliciosas").

---

## 2026-12-15 — Los Preview de Vercel sirven para probar

**Rama:** `fix/preview-vercel` (desde `main`)

### Qué se identificó

- El frontend de un Preview se compilaba con la `VITE_API_URL` de producción:
  llamaba a `siae-modular.vercel.app`, CORS lo bloqueaba y `/vitrina` mostraba
  "No pudimos cargar…". Además, si CORS lo hubiera dejado pasar, un Preview
  habría leído y escrito la base de **producción**.
- El backend del Preview tiene Vercel Authentication: fuera de una sesión de
  Vercel responde con la pantalla de Vercel. Una llamada directa del frontend
  no lleva esa sesión: la cookie es del dominio del frontend, y `vercel.app`
  está en la Public Suffix List, así que sería una cookie de terceros (Safari
  y Firefox la bloquean).
- El login con Google no funciona en las URLs de Preview (Google no acepta
  comodines en los orígenes autorizados).

### Alternativas evaluadas

- **Visitar antes el backend y usar `credentials: 'include'`:** depende de
  cookies de terceros. Descartada.
- **Apagar la protección del backend en Preview:** la base `preview` es una
  copia de datos reales de producción, y el Preview corre código sin revisar;
  un endpoint sin `auth` en un PR expondría datos de alumnos a cualquiera que
  adivine la URL (los alias siguen un patrón). Descartada mientras la base no
  esté anonimizada.
- **CORS por regex en el backend para orígenes de Preview:** el sufijo del
  equipo no es exclusivo (otro equipo podría tener un slug que termine igual)
  y la regla no hace falta si la API va por el mismo origen. Descartada: menos
  superficie, `CORS_ORIGINS` queda igual.
- **Token de bypass en el frontend:** nunca. Quedaría en el bundle.

### Qué se hizo

- **`frontend/api/reenvio.ts`:** función de Vercel que solo existe con
  `VERCEL_ENV=preview` (404 sin tocar el backend en cualquier otro entorno) y
  reenvía `/api/*` al alias de rama del backend leído de
  `VERCEL_RELATED_PROJECTS`. Entra al backend con el token OIDC de la función
  (Trusted Sources). Lista blanca de cabeceras (`Content-Type`,
  `Authorization`), sin `Set-Cookie` de vuelta, rutas validadas antes de
  normalizar, tope de cuerpo igual al del backend y 10 s de tiempo límite.
  El token nunca se registra ni vuelve al cliente.
- **`frontend/config/apiUrl.ts` + `vite.config.ts`:** en Preview el bundle y la
  CSP usan `/api` e ignoran `VITE_API_URL`; en producción, `VITE_API_URL` tal
  cual.
- **`frontend/vercel.json`:** `relatedProjects` con el backend y la regla
  `/api/(.*)` → la función, antes del comodín de la SPA.
- **Pruebas:** `frontend/tests/` con `node:test` (Vitest 5 exige Vite ≥ 6 y el
  frontend está en Vite 5). Corren dentro de `npm run build`, que es el paso que
  CI ya ejecuta para el frontend.
- **Login en Preview:** documentado que no se prueba ahí (`docs/despliegue.md`,
  sección 8). Sin atajos de login.

### Verificación

- 65 pruebas de `frontend/tests/`: entorno (404 en producción, desarrollo y sin
  `VERCEL_ENV`), destino (alias reales recortados aceptados; hosts de otro
  equipo, con sufijo extra, con puerto o de más de 63 caracteres rechazados;
  búsqueda por ID y no por nombre; Host, X-Forwarded-Host y query ignorados),
  18 rutas maliciosas con 400 (más 3 con `//` sin normalizar), cabeceras de ida y vuelta, topes de cuerpo
  (con y sin Content-Length, y un PDF de 4 MB que sí pasa), 504 y 502 en
  español, y el token ausente de logs, cuerpo y cabeceras en tres caminos de
  error.
- Build con `VERCEL_ENV=preview` y la `VITE_API_URL` de producción: el bundle
  usa `"/api"`, no contiene `siae-modular.vercel.app` y la CSP queda con
  `connect-src 'self' https://accounts.google.com/gsi/ https://api.cloudinary.com`.
- Build con `VERCEL_ENV=production`: el bundle apunta exactamente a
  `https://siae-modular.vercel.app/api` y la CSP lleva
  `https://siae-modular.vercel.app` en `connect-src`, igual que antes.

### Pendiente

- Probarlo en el Preview del propio PR (lista de despliegue del PR).
- Si algún día se quiere probar con sesión en un Preview: un alias fijo de
  staging dado de alta en Google, o anonimizar la base `preview`.

---

## 2026-12-03 — Hallazgos de la auditoría QA en producción (antes de la Fase 2)

**Rama:** `fix/auditoria-fase1` (desde `main`)

### 1. Login tapado por "Tu sesión expiró"

- **Qué se identificó:** con un token vencido guardado, abrir una ruta interna
  mostraba solo "Error · Tu sesión expiró", sin el botón de Google. Se
  reprodujo en producción con `#/admin`.
- **Causa:** `api.ts` mandaba al login ante el 401 y el login se pintaba en
  `#main-content`; después, el `catch` del panel anterior escribía su error en
  ese mismo contenedor, encima del login.
- **Alternativas:** revisar el `catch` de cada página (frágil: cualquier página
  nueva repetía el error) o aislar las vistas en el router.
- **Decisión:** cada ruta se pinta en un contenedor nuevo y el anterior sale
  del DOM. Sus lecturas en vuelo se cancelan con `AbortController`; las
  escrituras no, porque cortar un POST no deshace lo que el servidor ya hizo.
  Una respuesta abortada, o un 401 que ya mandó al login, no llega al `catch`:
  así no hay error pintado tarde ni un toast por cada petición. El login
  distingue "Inicia sesión para continuar" de "Tu sesión expiró". Al iniciar
  sesión regresa a la ruta pedida solo si es una ruta interna conocida y el rol
  tiene permiso (sin redirecciones abiertas). El cliente de Google se carga
  bajo demanda, espera hasta 8 s y ofrece "Reintentar".
- **Resultado:** 15 pruebas e2e nuevas (`e2e/sesion.spec.ts`), incluidas rutas
  de regreso manipuladas, varios 401 simultáneos (una sola redirección y cero
  toasts) y "Saltar al contenido", que antes cambiaba la ruta a
  `#main-content`.

### 2. Cabeceras de seguridad del frontend

- **Qué se identificó:** el frontend solo mandaba HSTS. La CSP iba en un
  `<meta>`, que no admite `frame-ancestors`, así que cualquier sitio podía
  meter la app en un iframe (clickjacking).
- **Decisión:** `frontend/vercel.json` manda `X-Frame-Options`,
  `frame-ancestors 'none'`, `nosniff`, `Referrer-Policy` y
  `Permissions-Policy`. `vite.config.ts` lee el mismo archivo para dev y
  `vite preview`, con una sola fuente.
- **Resultado:** las pruebas e2e verifican las cabeceras y el bloqueo del
  iframe. Con las cabeceras inyectadas sobre el origen de producción, el botón
  real de Google aparece y abre su ventana de acceso.

### 3 y 4. Lista de despliegue y entorno Preview

- **Qué se identificó:** el merge del PR #27 salió a producción antes de la
  migración y las variables, y el backend estuvo caído unos 17 min. Además,
  Preview usaba la misma `DATABASE_URL` que producción.
- **Decisión:**
  - plantilla de PR con la sección _Despliegue_;
  - check "Lista de despliegue", que falla si el PR agrega una migración sin
    marcar la casilla;
  - `docs/despliegue.md`, secciones 7 y 8: orden obligatorio, _Instant
    Rollback_ y una base propia para Preview.

---

## 2026-12-02 — Vitrina y Eventos, Fase 1 (eventos públicos y galería moderada)

**Rama:** `feat/vitrina-eventos-fase1` (desde `main`)

### Qué se construyó

Eventos públicos (presentaciones finales, ferias, demo days) en `/eventos` y
`/eventos/:slug`, sin sesión y con rutas sin hash para poder compartirlas. La
coordinación los crea, publica y archiva en `#/admin/eventos`, sube fotos con
barra de progreso y modera en `#/admin/moderacion`. Cualquier visitante puede
pedir el retiro de una foto donde aparece: se oculta al instante (salvo bajo el
freno por evento, ver abajo).

### Decisiones y por qué

- **Fotos fuera de Postgres.** Neon ya carga los PDF de protocolos (1 GB). El
  navegador sube directo a Cloudinary con una firma de un solo uso; la base
  guarda URL y metadatos. Interfaz `StorageProvider` con implementación de
  Cloudinary (REST + `crypto`, sin SDK) y una falsa para pruebas y local.
- **La firma no se puede reusar ni falsificar.** El `public_id` lo genera el
  backend; la firma se consume con un `UPDATE ... WHERE usada_en IS NULL AND
expira_en > now() RETURNING` atómico; la URL y las dimensiones salen de la
  API de Cloudinary, nunca del cliente.
- **Límite de 40 fotos sin carreras.** Se valida al emitir la firma y otra vez
  al registrar, con la fila del evento bloqueada (`FOR UPDATE`). Probado con
  dos registros simultáneos: entra uno, el otro recibe `LIMITE_FOTOS` y su
  archivo se borra.
- **Auditoría propia (`vitrina_auditoria`).** `state_logs` exige `id_proyecto`
  y el enum `project_state`; sin modificar tablas existentes no servía. La
  nueva es genérica (enum de entidad: `evento`, `media`; crecerá con `ficha` y
  `votacion`). No guarda IPs.
- **Privacidad de las fotos.** El navegador endereza la foto según su EXIF
  (`createImageBitmap(..., { imageOrientation: 'from-image' })`), la reduce a
  2000 px y la vuelve a codificar desde un canvas (WebP 0.85, PNG si tiene
  transparencia): el archivo subido ya no lleva EXIF ni GPS. La firma incluye
  una transformación de entrada en Cloudinary como segunda barrera.
- **Producción blindada.** Con `NODE_ENV=production` el backend no arranca si
  el proveedor no es Cloudinary o falta una credencial.
- **Límites de retiro en Postgres, no en memoria.** El primer borrador usaba
  `express-rate-limit` con su almacén en memoria; en Vercel cada instancia sin
  servidor lleva su propio contador y el límite de 5 cada 15 min no se
  cumplía. Ahora cada solicitud se registra en `retiro_solicitudes` con el
  HMAC-SHA-256 de la IP (sal `RETIRO_IP_SALT`), dentro de una transacción con
  candado consultivo por IP. Las filas se borran a las 24 h en la limpieza.
- **Freno global por evento.** Con más de 5 solicitudes en una hora en un
  mismo evento, las siguientes ya no ocultan la foto: quedan como "retiro
  solicitado" (`media.retiro_solicitado_en`) y la coordinación decide
  (retirar o mantener). Así ni rotando IPs se vacía una galería.
- **Fechas en hora de Guadalajara.** El formulario de eventos captura y
  muestra siempre en `America/Mexico_City` ("Hora de Guadalajara" junto al
  campo) y manda el instante con su offset explícito
  (`2027-03-20T10:00:00-06:00`); la API rechaza fechas sin zona.
- **Defensa en profundidad en la subida.** `requireRole('admin')` en las rutas
  de firma y registro, además de la validación del service. La Fase 2 abrirá
  la subida a alumnos cambiando ambos, a propósito.
- **CSP.** Vive en la `<meta>` que `vite.config.ts` inyecta en el
  `index.html` del build (Vercel no añade cabeceras). Se agregó
  `res.cloudinary.com`, `api.cloudinary.com` y `blob:`; verificado en
  `vite preview` sobre el build de producción.

### Resultado medido

- Backend: 178 pruebas en verde (67 nuevas: transiciones, firmas, límite
  concurrente, retiro, RBAC 403 en las 8 rutas de coordinación, rutas públicas
  sin correos, ids de usuario, borradores ni fotos no aprobadas).
- E2E: 9 pruebas nuevas (visitante, coordinación con proveedor falso,
  moderación con motivo escapado, orientación EXIF con muestra real).
- Accesibilidad (axe, WCAG 2.1 AA, tema claro y oscuro): 0 violaciones en
  `/eventos`, `/eventos/:slug`, visor abierto, `#/admin/eventos` y
  `#/admin/moderacion`.

---

## 2026-10-12 — Auditoría inicial y corrección de seguridad crítica

**Rama:** `angel/seguridad-critica` (desde `main`)

### Qué se identificó

Una auditoría del repositorio completo encontró 2 hallazgos críticos, 8 altos,
8 medios y 5 bajos. Los dos críticos se corrigieron en esta rama:

1. **XSS almacenado entre usuarios.** El helper `escapeHtml` existía pero solo se
   usaba en 3 de 8 vistas. La biografía, la URL de portafolio, los nombres de
   habilidades y los mensajes de solicitud se insertaban crudos con `innerHTML`.
   Cualquier alumno podía además crear habilidades sin restricción
   (`POST /api/skills` no exige rol) que se renderizan en las páginas de los demás.
2. **JWT firmado con un secreto por defecto.** `googleAuth.service.ts` usaba
   `process.env.JWT_SECRET || 'secret'`. El middleware de verificación sí
   abortaba si faltaba la variable, pero el firmado no.

### Por qué era necesario

El JWT de sesión se guarda en `localStorage`, accesible desde JavaScript. Un XSS
almacenado permitía robar la sesión de cualquier usuario que abriera la página
afectada, incluidos mentor y administrador: es decir, escalada de privilegios y
toma de cuenta. El fallback del JWT significaba que un despliegue sin
`JWT_SECRET` emitiría tokens firmados con la cadena pública `"secret"`,
trivialmente falsificables.

**Verificado de forma reproducible antes de corregir:** se guardó
`<img src=x onerror=window.__XSS__=1>` en la biografía de un alumno y se abrió
"Buscar Equipo" con la sesión de otro. Resultado: `window.__XSS__ === 1`, es
decir, ejecución de código en la sesión ajena.

### Alternativas evaluadas

- **Sanitizar en el backend al guardar** (p. ej. DOMPurify del lado servidor).
  Descartada como medida principal: destruye el dato original, no protege lo ya
  almacenado y falla en cuanto un dato llegue por otra vía. El escapado en el
  punto de salida es la defensa correcta.
- **Migrar las vistas a `textContent` / `createElement`.** Más seguro por
  construcción, pero obligaba a reescribir ocho vistas completas y rompía el
  acuerdo de no tocar la lógica ya validada.
- **Elegida:** escapar en todos los puntos de interpolación, más un helper
  `safeUrl()` para `href`/`src`, porque escapar no basta ahí: `javascript:alert(1)`
  no contiene ningún carácter especial y se ejecutaría igual.

### Qué se decidió

| Hallazgo             | Corrección                                                                                                                                                                                                                                     |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1 XSS almacenado    | `escapeHtml()` en los 21 puntos de interpolación de datos de usuario, en 7 archivos; nuevo `safeUrl()` para URL de portafolio y foto de perfil; iniciales del avatar movidas a un `data-attribute` en vez de interpolarse dentro del `onerror` |
| C2 JWT con fallback  | Eliminado el fallback: el backend ahora falla al emitir tokens si `JWT_SECRET` no está configurado                                                                                                                                             |
| A1 CORS abierto      | `cors()` restringido por `CORS_ORIGINS`; obligatoria en producción, puertos locales de Vite por defecto en desarrollo                                                                                                                          |
| A3 Sin cabeceras     | `helmet()` añadido; límite de 100 kb en el cuerpo JSON                                                                                                                                                                                         |
| A4 PDF sin verificar | Validación por cabecera real (`%PDF-`) además del `mimetype` declarado por el cliente                                                                                                                                                          |
| A6 Dependencias      | `bcrypt` eliminado (código muerto desde el login con Google) y `npm audit fix`                                                                                                                                                                 |
| — Build roto         | `searchStudents` no seleccionaba `foto_url` pese a exigirlo el tipo: `tsc` del backend fallaba en `main`                                                                                                                                       |

### Resultado medido

| Métrica                   | Antes                                | Después                                                                       |
| ------------------------- | ------------------------------------ | ----------------------------------------------------------------------------- |
| XSS entre usuarios        | **Ejecuta** (`window.__XSS__ === 1`) | **Neutralizado**: 0 elementos inyectados, la carga útil se muestra como texto |
| Vulnerabilidades backend  | 2 críticas, 3 altas, 5 moderadas     | **0 críticas, 0 altas**, 2 moderadas                                          |
| Vulnerabilidades frontend | 3 altas, 1 moderada                  | 1 alta, 1 moderada                                                            |
| `tsc` backend             | **Falla** (TS2322)                   | Limpio                                                                        |
| Cabeceras de seguridad    | Ninguna                              | CSP, HSTS, X-Frame-Options, nosniff, Referrer-Policy                          |
| CORS                      | Cualquier origen                     | Solo orígenes en lista blanca                                                 |
| Pruebas de API            | 108/108                              | **108/108** (sin regresión)                                                   |
| Bundle (gzip)             | 21.88 kB                             | 21.97 kB (+0.09 kB)                                                           |

Los 7 invariantes de negocio se verificaron intactos con la suite de 108 pruebas
de API tras los cambios.

### Deuda que queda abierta

- **A2:** sin rate limiting en ningún endpoint, incluido el login.
- **A5:** parámetros de ruta sin validar; un `:id` no numérico produce HTTP 500
  en vez de 400 (verificado: error `22P02` de Postgres).
- **A7:** cero pruebas versionadas en el repositorio y sin CI. La suite de 108
  pruebas usada aquí vive fuera del repo.
- **Vite** mantiene una vulnerabilidad alta que solo se corrige con un salto de
  versión mayor. Solo afecta al servidor de desarrollo, no al bundle de producción.
- Los manejadores `onerror` en línea del avatar impedirán una CSP estricta sin
  `unsafe-inline`; conviene moverlos a listeners cuando se aborde la CSP.

---

## 2026-10-12 — Pruebas automatizadas, validación de entrada y CI

**Rama:** `angel/validacion-y-pruebas` (apilada sobre `angel/seguridad-critica`)

### Qué se identificó

1. **Sin red de seguridad (A7).** El repositorio no tenía ninguna prueba
   versionada ni framework de pruebas instalado, ni integración continua. El
   PR #5 afirmaba "94/94 pruebas de API", pero ese script nunca se commiteó:
   la afirmación no era reproducible por nadie del equipo.
2. **Entrada sin validar (A5).** Ningún endpoint validaba los parámetros de
   ruta. Un `:id_proyecto` no numérico se convertía en `NaN`, llegaba hasta
   Postgres y devolvía HTTP 500 con el error `22P02`, además de gastar una
   consulta por cada petición basura.

### Por qué era necesario

Sin pruebas, nada impedía que la siguiente mejora de diseño rompiera el motor
de estados sin que nadie se enterara: justamente el riesgo que corre un
proyecto con 5 etapas ya validadas y varias personas tocando el mismo código.
De hecho la auditoría encontró que `npm run build` del backend llevaba una
semana roto en `main` sin que nadie lo notara, porque no había CI que lo
ejecutara.

### Alternativas evaluadas

- **Pruebas contra un servidor levantado** (como el script externo original,
  que usaba `fetch` contra `localhost:4000`). Descartada: obliga a orquestar
  un servidor en CI y vuelve las pruebas sensibles a puertos y tiempos.
- **Elegida: Supertest montando la app en proceso.** No abre puerto y corre
  igual en local y en CI. Obligó a extraer la app a `src/app.ts` dejando
  `index.ts` solo como arranque, que además es la estructura habitual.
- **Base de datos:** se evaluó mockear `pg`. Descartado: las pruebas deben
  ejercitar las transacciones y los `SELECT ... FOR UPDATE` reales, que son
  justamente donde vivían los errores de IMF-05. Se usa Postgres de verdad y
  los datos se aíslan con el prefijo `99` en `codigo_cucei`.
- **Validación:** se evaluó validar a mano en cada controlador. Se eligió zod
  con un middleware reutilizable, dejando las reglas de negocio (20 palabras,
  100 palabras) en los servicios, donde ya estaban documentadas y probadas.

### Resultado medido

| Métrica                    | Antes                              | Después                                    |
| -------------------------- | ---------------------------------- | ------------------------------------------ |
| Pruebas versionadas        | **0**                              | **105** en 6 suites                        |
| Framework de pruebas       | Ninguno                            | Vitest + Supertest                         |
| Integración continua       | Ninguna                            | GitHub Actions (typecheck, pruebas, build) |
| `:id` no numérico          | **HTTP 500** (`22P02` de Postgres) | **HTTP 400** `VALIDATION_ERROR`            |
| Rutas con params validados | 0 de 13                            | **13 de 13**                               |

Verificado además simulando el entorno de CI en local: base de datos creada
desde cero, las 7 migraciones aplicadas en orden sin errores, `npm ci` en
ambos paquetes y la suite completa en verde (105/105) contra esa base limpia.

### Deuda que queda abierta

- **A2 (rate limiting)** sigue pendiente; es lo siguiente en la lista.
- Sin ESLint, Prettier ni husky: el CI corre typecheck y pruebas, pero no
  estilo. Corresponde a la fase de calidad.
- Sin pruebas de frontend (unitarias ni e2e con Playwright).
- Las pruebas comparten una base de datos y corren en serie
  (`fileParallelism: false`). Es suficiente a esta escala, pero si la suite
  crece conviene una base por worker.
- `tsconfig.json` solo incluye `src`, así que `npm run typecheck` no cubre los
  archivos de prueba; los valida Vitest al ejecutarlos.

---

## 2026-10-17 — Límite de peticiones y herramientas de calidad

**Rama:** `angel/rate-limiting-y-calidad` (apilada sobre `angel/validacion-y-pruebas`)

### Qué se identificó

1. **Sin límite de peticiones (A2).** Ningún endpoint lo tenía, incluido
   `/auth/google`, que es el más caro de abusar porque verifica cada token
   contra un servicio externo de Google.
2. **Sin linter ni formateador.** El estilo dependía de cada persona y los
   errores tontos (imports sin usar, `==` en vez de `===`) solo se detectaban
   leyendo el diff a mano. Tampoco había nada que los frenara antes de un
   commit.

### Alternativas evaluadas

- **Limitador y pruebas.** El limitador rompería la suite, que lanza cientos
  de peticiones desde la misma IP. Se evaluó subir los topes en el entorno de
  prueba, pero eso deja el comportamiento real sin cubrir. Se optó por
  desactivarlo bajo `NODE_ENV=test` y cubrirlo aparte montando una app mínima
  con un tope bajo, que es determinista y no depende de temporizadores.
- **`trust proxy`.** Confiar en todos los saltos es lo más sencillo, pero
  permite falsificar `X-Forwarded-For` y esquivar el límite. Se confía en
  exactamente uno, que es el proxy de Vercel.
- **Adopción de Prettier.** Se evaluó reformatear el repositorio completo de
  una vez, lo que da una base limpia pero genera un diff enorme y conflictos
  con las ramas que el equipo tenga abiertas. Se eligió la adopción gradual
  por archivo al tocarlo, vía lint-staged.
- **Hook de pre-commit.** Husky propone `npm test` por defecto. Se descartó:
  sería lento y exigiría Postgres levantado para poder commitear. Se usa
  lint-staged, y la suite completa queda en CI.

### Resultado medido

| Métrica              | Antes   | Después                                       |
| -------------------- | ------- | --------------------------------------------- |
| Endpoints con límite | 0       | API completa (300/15 min) y login (20/15 min) |
| Linter / formateador | Ninguno | ESLint 9 + Prettier                           |
| Errores de ESLint    | 12      | **0** (37 avisos por `any` heredados)         |
| Hook de pre-commit   | Ninguno | lint-staged (verificado que bloquea)          |
| Jobs de CI           | 2       | 3 (se añade lint)                             |
| Pruebas              | 105     | **109**                                       |

Verificado en ejecución real: 25 intentos de login seguidos dan 20 respuestas
y luego 429, con `Retry-After` y cabeceras `RateLimit`. El hook se probó
commiteando a propósito un archivo con `==` y una variable sin usar: lo
rechazó.

### Deuda que queda abierta

- Los 37 `any` siguen ahí, como avisos. El job de lint usa
  `--max-warnings 50`: conviene bajar ese número a medida que se limpien.
- El límite se guarda en memoria del proceso. Con varias instancias en Vercel
  cada una llevaría su propio contador; si eso importa, habría que moverlo a
  un almacén compartido.
- No hay `format:check` en CI, porque el repositorio aún no está formateado
  por completo y fallaría en los archivos heredados.
- Los commits que tocan un archivo por primera vez lo reformatean entero, así
  que conviene revisarlos ignorando espacios en blanco.

---

## 2026-10-17 — Diseño y experiencia (Fase 1)

**Rama:** `angel/diseno-y-experiencia` (apilada sobre `angel/rate-limiting-y-calidad`)

### Qué se identificó

1. **La aplicación era inusable en móvil.** La media query ocultaba el menú
   con `display: none`, pero `main.ts` le ponía `display: block` en línea, que
   gana sobre la hoja de estilos. A 375px quedaba un menú fijo de 256px
   tapando el contenido, sin forma de cerrarlo ni de navegar.
2. **Las vistas mostraban códigos crudos del motor de estados** ("pendiente",
   "correccion") y el historial decía "Cambio de N/A a pendiente".
3. **Solo Perfil tenía siluetas de carga**; el resto usaba un spinner con
   texto, que no reserva espacio y hace saltar el layout.
4. **Las tablas no cabían en móvil**: 4 y 6 columnas con `nowrap` dejaban un
   scroll horizontal con casi todo fuera de vista.
5. **Los formularios solo avisaban al enviar.**
6. Faltaban por completo `prefers-reduced-motion`, `:focus-visible` y
   skip-link, y los z-index eran números sueltos repartidos por el archivo.

### Alternativas evaluadas

- **Menú en móvil.** Se evaluó dejarlo oculto y mover la navegación a una
  barra inferior. Se eligió el cajón lateral porque conserva la misma
  estructura y el mismo código en ambos tamaños, sin duplicar la navegación.
- **Tablas en móvil.** Dejar el scroll horizontal es lo más barato, pero
  esconde columnas. Se eligió apilar cada fila como tarjeta con `data-label`,
  ocultando el `thead` solo visualmente para no perder la semántica de tabla.
- **Validación inline.** Validar en cada pulsación regaña por un campo que
  apenas se empezó a llenar. Se muestra el error al salir del campo y, a
  partir de ahí, se actualiza en vivo.
- **Bloqueo del botón.** La primera versión dejaba que cada campo tocara el
  botón por su cuenta; se detectó al probar que el último en evaluarse lo
  habilitaba aunque otro siguiera mal. Se añadió un coordinador.

### Resultado medido

| Métrica                       | Antes                        | Después                           |
| ----------------------------- | ---------------------------- | --------------------------------- |
| Navegación en móvil           | **Imposible** (menú tapando) | Cajón con 3 formas de cierre      |
| Scroll horizontal a 375px     | Sí, en las tablas            | **No** (medido con `scrollWidth`) |
| Vistas con skeleton           | 1 de 6                       | **6 de 6**                        |
| Etiquetas de estado           | Código crudo                 | Legibles, con icono y explicación |
| `prefers-reduced-motion`      | 0                            | 1                                 |
| Reglas `:focus-visible`       | 0                            | Global                            |
| Formularios con aviso en vivo | 0                            | 3 (onboarding, perfil, proyecto)  |

### Bugs encontrados al probar

- **Buscar Equipo dejaba una rejilla vacía sin explicación.** La comprobación
  de "sin resultados" miraba el total devuelto por la API, pero el renderizado
  descarta después al propio usuario; si el único resultado eras tú, no
  entraba al estado vacío. Ahora se filtra primero y el mensaje distingue los
  dos casos.

### Deuda que queda abierta

- **i18n sin resolver**: los textos siguen incrustados en las vistas. Falta
  decidir si se centraliza solo es-MX o si en-US entra en el alcance.
- Los `onerror` en línea del avatar siguen impidiendo una CSP estricta.
- Sin pruebas de interfaz: todo lo anterior se verificó a mano en el
  navegador. Playwright sigue pendiente.

---

## 2026-10-18 — Accesibilidad (Fase 2), primera parte

**Rama:** `angel/accesibilidad` (desde `main`)

### Qué se identificó

Se midió el estado con **axe-core 4.10.2** (el verificador estándar de WCAG)
en todas las vistas, más pruebas manuales de teclado que axe no cubre.
Resultado de la línea base:

| Vista                                       | Violaciones axe                             | Gravedad               |
| ------------------------------------------- | ------------------------------------------- | ---------------------- |
| Login                                       | 3 (landmarks)                               | moderate               |
| Alumno (perfil, equipo, asesores, proyecto) | 1 `region` c/u                              | moderate               |
| Admin / Mentor                              | `region` + `scrollable-region-focusable`    | moderate + **serious** |
| Modal (prueba manual de teclado)            | foco no entra, sin trampa, Escape no cierra | —                      |

### Por qué importaba

- **El modal era una trampa para quien usa teclado o lector de pantalla:** al
  abrirlo el foco se quedaba detrás, se podía tabular hacia el contenido de
  fondo (que debería estar inerte) y no había forma de cerrarlo con Escape.
- La **tabla con scroll** (serious) no se podía alcanzar con teclado: quien no
  usa mouse no podía desplazarla.
- Los **landmarks** mal puestos desorientan a un lector de pantalla, que los
  usa como índice para saltar entre secciones de la página.

### Qué se hizo

- **Modal (`Modal.ts`):** al abrir, el foco entra al diálogo y se recuerda
  quién lo tenía; Tab y Shift+Tab circulan dentro (trampa de foco); Escape lo
  cierra; al cerrar, el foco vuelve al elemento que lo abrió.
- **`scrollable-region-focusable`:** las tablas de admin y mentor reciben
  `tabindex="0"`, `role="region"` y `aria-label`, para ser alcanzables por
  teclado y anunciadas.
- **`region`:** el contenedor del sidebar pasa a ser el landmark de navegación
  (`role="navigation"` + `aria-label`), para que el logo y el pie (tema,
  cerrar sesión) dejen de quedar sueltos fuera de todo landmark. El menú
  interno deja de ser `<nav>` para no anidar dos landmarks de navegación.
- **Landmarks del login:** el login metía un `<main>` dentro del `<main>` del
  layout. El interno pasa a `<div>`; queda un solo main.

### Resultado medido

|                   | Antes                  | Después                                   |
| ----------------- | ---------------------- | ----------------------------------------- |
| Login             | 3 violaciones          | **0**                                     |
| Alumno (×4)       | 1 c/u                  | **0**                                     |
| Admin / Mentor    | 2 c/u (1 serious)      | **0**                                     |
| Modal con teclado | foco fuera, sin Escape | foco entra, trampa, Escape, foco devuelto |

Verificado con axe-core en las 7 vistas (todas en 0) y con pruebas manuales
de teclado sobre el modal. Las 109 pruebas de backend siguen pasando (no se
tocó backend).

### Verificación con Lighthouse

Se corrió **Lighthouse** (categoría accesibilidad) sobre las 5 vistas
principales, con Chrome real; las autenticadas se midieron sembrando la
sesión con Puppeteer antes de auditar.

| Vista                | Lighthouse a11y |
| -------------------- | --------------- |
| Login                | 100/100         |
| Perfil (alumno)      | 100/100         |
| Mi Proyecto (alumno) | 100/100         |
| Panel admin          | 100/100         |
| Panel asesor         | 100/100         |

**Matiz importante y honesto:** Lighthouse daba **100/100 también antes** de
estos cambios. Su puntaje usa un subconjunto curado de reglas de axe, más
laxo que el verificador completo; las violaciones que sí detectó axe
(landmarks, tabla no alcanzable por teclado) no entran en el número de
Lighthouse. Es decir: **el 100 de Lighthouse confirma que se cumple ese
umbral, pero la mejora real de esta fase se ve en axe (de hasta 3
violaciones por vista a 0) y en la navegación por teclado del modal, que
ninguna de las dos herramientas detecta de forma automática.** Para el
informe conviene citar las tres evidencias, no solo el 100.

### Cierre: toasts anunciados y contraste en modo oscuro

- **Toasts:** el contenedor `#toast-container` pasa a ser una región live
  persistente (`aria-live="polite"`), que existe desde el arranque — así el
  lector de pantalla anuncia de forma fiable los avisos insertados, cosa que
  un `role` en un nodo recién creado no siempre logra. Los errores conservan
  `role="alert"` (interrumpen); los avisos normales los anuncia el contenedor
  sin duplicar la lectura. Verificado en el DOM.
- **Contraste en modo oscuro:** se corrió axe con la regla `color-contrast`
  forzando el tema oscuro, en las vistas de alumno y en el panel admin
  (incluidas las insignias de estado de colores). **0 fallos.**

Con esto la Fase 2 queda cerrada.

---

## 2026-10-22 — Pruebas de interfaz (e2e) con Playwright y axe

### Qué se identificó

El frontend no tenía ninguna prueba. Todo lo logrado en las fases de diseño
y accesibilidad se había verificado a mano en el navegador, así que una
regresión (un modal que pierde el foco, una vista que vuelve a tener
violaciones de axe) podía llegar a `main` sin que nadie lo notara.

### Alternativas evaluadas

- **Simular la API con `page.route`.** Más rápido y sin base de datos, pero
  prueba un backend imaginario: no detectaría que el frontend y la API dejen
  de entenderse, que es justo el tipo de fallo que más cuesta ver a mano.
- **Elegida: stack real.** Playwright levanta su propio backend (puerto 4100)
  y su propio Vite (5188) contra Postgres, con un `JWT_SECRET` fijo. La
  siembra crea usuarios con código `98…` y nombre `E2E-` (aislados de los
  datos reales y de las pruebas de backend, que usan `99…`) y firma un JWT por
  usuario, que se inyecta en `localStorage` igual que lo haría el login con
  Google. El botón de Google se bloquea en las pruebas para no depender de la red.

### Qué cubre (29 pruebas, `npm run test:e2e`)

- **Accesibilidad:** axe (WCAG 2.1 A/AA + buenas prácticas) en las 8 vistas,
  en tema claro y oscuro. Exige cero violaciones.
- **Navegación por rol:** redirección al login sin sesión, página de inicio de
  cada rol, rutas prohibidas, menú lateral por rol, ruta inexistente, cerrar
  sesión y el onboarding completo (capturar el código CUCEI).
- **Flujo entre roles:** la alumna solicita asesoría desde el modal, el mentor
  la ve y la acepta, y la alumna ya no puede pedir otro asesor. Incluye el
  modal manejado solo con teclado (foco inicial, trampa de Tab, Escape y foco
  devuelto).

Corre en CI como un job nuevo, `E2E (Playwright + axe)`, que sube el reporte
y las trazas si algo falla. Se corrió 4 veces seguidas en local sin fallos
intermitentes.

### Bugs que encontraron las pruebas

1. **El modal no ponía el foco en el primer campo** (lo prometía la Fase 2).
   `'.modal__body ' + FOCUSABLE` solo aplicaba el prefijo al primer selector de
   la lista separada por comas, así que `button:not([disabled])` encontraba
   antes la ✕ del encabezado. Se busca ahora dentro de `bodyEl`.
2. **El botón de tema incumplía WCAG 2.5.3** (`label-content-name-mismatch`):
   se veía "Modo claro" pero su nombre accesible era "Cambiar tema", así que
   no se podía activar por voz diciendo lo que se ve. Ahora es
   "Modo claro, cambiar tema" y se actualiza al alternar.
3. **Completar perfil no tenía `h1`** (`page-has-heading-one`): es la única vista
   sin menú lateral, que es donde vive el `h1` "SIAE".

Las tres se habían escapado de la verificación manual de la Fase 2, que usaba
un subconjunto de reglas de axe y probó el modal sin revisar qué elemento
recibía el foco.

### Deuda que queda abierta

- Solo Chromium. Firefox y WebKit se pueden agregar como proyectos de
  Playwright si se vuelve necesario.
- La suite comparte la base con desarrollo en local (los datos `98…` se
  borran y se vuelven a sembrar en cada corrida).

---

## 2026-10-22 — Cero `any` y lint sin tolerancia a avisos

### Qué se identificó

Quedaban 36 `any` (deuda abierta desde la fase de calidad del 17 de octubre),
y el CI toleraba hasta 50 avisos de lint. Con ese margen, un `any` nuevo
entraba sin que nadie lo notara.

### Qué se hizo

- **30 de los 36 eran `catch (err: any)`** para leer `err.code` y `err.status`.
  Se reemplazaron por un helper tipado, `mensajeDeError(err: unknown)` en
  `services/errorMessages.ts`, que reconoce `ApiRequestError` y si no cae en el
  mensaje genérico. Antes, un error que no viniera de la API (un `TypeError`,
  por ejemplo) se leía como si tuviera `code`; ahora el tipo obliga a comprobarlo.
- **Login:** la comprobación de `DOMAIN_NOT_ALLOWED` pasa por
  `err instanceof ApiRequestError`.
- **Filtros de búsqueda:** `params: any` pasa a `StudentSearchParams` y
  `{ area?: number }`.
- **Perfil:** los valores del formulario se tipan como `DisponibilidadTipo` y
  `EstadoBusqueda`.
- **Backend:** `req.user as any` pasa a `req.user!` (como en el resto de los
  controladores) y los valores de la consulta SQL a `unknown[]`. Al tiparlo
  apareció que `codigo_cucei` puede ser `null`; se comprobó que ambas rutas
  pasan por `requireOnboarded`, así que no era un bug, y se usa la misma
  aserción que los demás controladores.

### Resultado medido

|                        | Antes | Después   |
| ---------------------- | ----- | --------- |
| `any` en el código     | 36    | **0**     |
| `no-explicit-any`      | aviso | **error** |
| Avisos tolerados en CI | 50    | **0**     |

Siguen pasando las 109 pruebas de backend y las 29 de e2e.

---

## 2026-10-22 — Content Security Policy estricta para scripts

### Qué se identificó

El frontend no tenía ninguna CSP: no existía `vercel.json` y la CSP de helmet
solo protege las respuestas de la API, no el HTML de la SPA. Además, dos
manejadores `onerror` en línea (el avatar de Perfil y la mascota de la página
de error) y un `<script>` en línea en `index.html` impedían activar una política
estricta. La bitácora del 12 de octubre ya lo marcaba como deuda.

### Por qué importaba

Las vistas pintan HTML con `innerHTML`. Todo pasa por `escapeHtml`, pero basta
un descuido para que un dato del usuario se convierta en un XSS. Una CSP sin
`'unsafe-inline'` en `script-src` es la segunda línea de defensa: aunque se
inyecte HTML, el navegador se niega a ejecutar scripts y manejadores en línea.

### Alternativas evaluadas

- **Cabecera en `vercel.json`.** Es lo canónico, pero solo aplica en Vercel: en
  desarrollo y en las pruebas e2e no habría CSP, y una violación se
  descubriría hasta producción.
- **Elegida: `<meta http-equiv>` generada por un plugin de Vite**
  (`frontend/vite.config.ts`). Aplica igual en desarrollo, en e2e y en el build,
  y calcula el origen de la API a partir de `VITE_API_URL`. Su límite es que una
  meta no admite `frame-ancestors`; si hace falta protección contra
  clickjacking, se agrega como cabecera en el hosting.

### Qué se hizo

- **CSP:** `script-src 'self' https://accounts.google.com/gsi/client`, sin
  `'unsafe-inline'` ni `'unsafe-eval'`; `object-src 'none'`, `base-uri` y
  `form-action` limitados a `'self'`. También se declaran los orígenes de Google
  Identity, Google Fonts y las fotos de `googleusercontent.com`.
- **`onerror` en línea →** `utils/respaldoImagenes.ts`, un solo listener en
  fase de captura que atiende `data-respaldo="iniciales"` y
  `data-respaldo="siguiente"`, incluidas las imágenes insertadas después.
- **Script del tema →** `public/tema-inicial.js`: sigue siendo síncrono en el
  `<head>`, así que no reaparece el parpadeo.
- `style-src` conserva `'unsafe-inline'` (ver deuda).

### Resultado medido

- 4 pruebas e2e nuevas (33 en total): la CSP existe y no permite scripts en
  línea; un `<img onerror>` y un `<script>` inyectados **no se ejecutan**
  (el navegador reporta 2 violaciones de `script-src`); los dos respaldos de
  imagen siguen funcionando.
- **Vigilante en todas las pruebas:** cualquier violación de la CSP hace fallar
  la prueba en la que ocurre, así que una vista nueva con un script en línea no
  pasa el CI. Se excluyen las descargas que hace axe de Google Fonts para
  auditar, porque la app nunca las pide con `fetch`.
- Verificado a mano que el botón real de Google se dibuja con la CSP activa,
  sin violaciones.

### Deuda que queda abierta

- **`style-src 'unsafe-inline'`:** quedan ~49 atributos `style=` en las vistas y
  un `<style>` en el login. Quitarlo exige moverlos a clases; el riesgo de
  estilos en línea es mucho menor que el de scripts.
- **El origen `http://localhost:5199`** (puerto de desarrollo actual) no está
  autorizado en el Client ID de Google: el botón carga, pero Google responde 403.
  Se agrega en Google Cloud Console (ver `docs/setup-google-oauth.md`). No tiene
  relación con la CSP.

---

## 2026-10-22 — Repositorio formateado y `format:check` en CI

### Qué se identificó

38 archivos heredados no seguían el estilo de Prettier. Por eso el CI no podía
correr `format:check`, y cada commit que tocaba uno de esos archivos lo
reformateaba entero y mezclaba ruido con el cambio real (deuda anotada el
17 de octubre).

### Qué se hizo

- **Un commit de solo formato** (`style: formatear con Prettier...`): 38 archivos,
  sin cambios de comportamiento. Se verificó con lint, las 109 pruebas de
  backend, el build y las 33 de e2e.
- **`.git-blame-ignore-revs`** con ese commit: GitHub lo lee solo, así que
  `git blame` sigue mostrando al autor real de cada línea. En local se activa
  con `git config blame.ignoreRevsFile .git-blame-ignore-revs`.
- **Paso `Prettier` en el job de Lint** del CI (`npm run format:check`). Un
  archivo sin formatear rompe el build; el hook de commit (lint-staged) ya lo
  formatea solo, así que en la práctica solo lo atrapa si alguien se salta el hook.
- `format` y `format:check` cubren también `frontend/vite.config.ts`.

### Importante al mergear

Este PR debe mergearse con **merge commit** (como los anteriores), no con
squash ni rebase: esos cambian el hash del commit de formato y
`.git-blame-ignore-revs` dejaría de encontrarlo.

## 2026-10-26 — Los protocolos PDF pasan del disco a la base de datos

### Qué se identificó

El proyecto solo corría en local y no tenía ninguna configuración de despliegue.
Al preparar el primer deploy gratuito apareció un bloqueante de fondo: los
protocolos se guardaban en el sistema de archivos.

- `project.routes.ts` usaba `multer.diskStorage` escribiendo en
  `process.cwd()/uploads/protocolos`, y `projectState.controller.ts` los servía
  con `res.download(path)`.
- En Vercel —y en cualquier hosting gratuito— el sistema de archivos es efímero:
  cada despliegue habría borrado todos los protocolos subidos.
- Peor: el módulo hacía `mkdirSync` al cargarse, y en serverless el directorio de
  trabajo es de solo lectura. La función habría reventado al arrancar, no al
  subir un archivo.

### Qué se hizo

- **Migración `008_pdf_en_base.sql`**: `projects` gana `pdf_contenido BYTEA` y
  `pdf_nombre`, y pierde `pdf_path`. No había nada que migrar: ninguna fila
  tenía ruta y el directorio de subidas estaba vacío.
- **`multer.memoryStorage()`**: el PDF viaja en memoria y entra en la base dentro
  de la **misma transacción** que el cambio de estado. Como efecto secundario
  desaparece el manejo de archivos huérfanos (SM-62): si la subida se rechaza por
  permisos o por estado, no queda nada que limpiar.
- **Validación de la cabecera `%PDF-`** sobre el buffer, en lugar de abrir un
  descriptor del archivo ya escrito. Mismo invariante, sin tocar disco.
- **Las consultas enumeran columnas** en vez de `SELECT p.*`. El `bytea` nunca
  entra en el JSON de un proyecto; en su lugar va `tiene_pdf`, calculado como
  `pdf_contenido IS NOT NULL`. El frontend ya usaba `pdf_path` solo como
  bandera (`!!project.pdf_path`), así que el cambio fue de nombre, no de lógica.
- **Límite de subida: 10 MB → 4 MB.** Vercel corta los cuerpos de petición y de
  respuesta de sus funciones en 4,5 MB a nivel de infraestructura, sin opción de
  configurarlo. Con el tope en 4 MB el usuario recibe el error claro de multer en
  vez de un 413 opaco del proxy.

### Verificación

Las 109 pruebas de integración ya ejercitaban todo el flujo por HTTP con
supertest y **ninguna tocaba el disco**, así que cubrieron el refactor sin
escribir pruebas nuevas: siguen en verde, incluidas las que fijan el IMF-03
(`pdf_visualizado` vuelve a false al resubir; no se puede validar sin abrir el
PDF). Además se probó a mano contra la base local: subida de un PDF real,
descarga byte a byte idéntica al original, rechazo de un archivo que no es PDF,
y el JSON del proyecto devolviendo `tiene_pdf` sin rastro del binario.

### Pendiente

El límite de peticiones por IP (`express-rate-limit`) usa memoria por instancia.
En serverless cada instancia lleva su propio contador, así que deja de ser un
límite global exacto. Sigue frenando abuso básico; si llega a importar, la salida
es un store en Postgres.
