# Notificaciones: campana y correos

Cada persona se entera de lo que le toca hacer sin entrar a revisar. Un mismo
evento genera un **aviso en la app** (campana de la barra lateral) y, si la
persona no lo apagó, un **correo** enviado desde una cuenta de Gmail dedicada
con la API de Gmail. Costo cero: sin dominio propio ni planes de pago.

## Eventos de la Fase 1

| #   | Evento (service · función)                                                   | Recibe                                                                            | Enlace                      |
| --- | ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | --------------------------- |
| 1   | El equipo envía su protocolo → pendiente (`projectState.submitProtocol`)     | el mentor asignado (si no hay, nadie)                                             | `#/mentor`                  |
| 2   | El mentor pide correcciones → corrección (`rejectProject`)                   | los integrantes, con el comentario (recortado a 500)                              | `#/proyecto`                |
| 3   | El mentor valida → validado (`validateProject`)                              | los integrantes y las cuentas de `ADMIN_EMAILS` que ya entraron al sistema        | `#/proyecto` · `#/admin`    |
| 4   | La coordinación registra y emite folio (`registerProject`)                   | los integrantes                                                                   | `#/proyecto`                |
| 5   | Un alumno solicita asesoría (`advisorRequest.createAdvisorRequestService`)   | el mentor solicitado                                                              | `#/mentor`                  |
| 6   | El mentor acepta o rechaza (`acceptAdvisorRequest` / `rejectAdvisorRequest`) | el alumno que la pidió; en solicitudes anteriores a la 011, todos los integrantes | `#/proyecto` · `#/asesores` |

Reglas (las dos fases): quien hace la acción no se notifica; un evento genera
un solo aviso por persona (llave única `tipo:evento:u<id>`, donde el evento es
el `id_log` del historial o el id de la solicitud); los avisos se crean
**dentro** de la transacción del cambio de estado, así que si se revierte no
queda aviso ni correo, y los correos se programan después del COMMIT.

## Eventos de la Fase 2 (vitrina y solicitudes canceladas)

| #     | Evento (service · función)                                                                                                                                                                                          | Recibe                                                                                                                                                                                                                                                                                                                   | Canal        | Enlace                                                |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------ | ----------------------------------------------------- |
| 7     | La ficha **ya completa** cambia (se guarda, o el equipo sube una foto) y faltan aprobaciones (`ficha.guardarMiFicha`, `media.registrarFoto`), o alguien se une a un equipo cuya ficha sigue en revisión o publicada | quien no ha respondido y quien aprobó otra versión (del contenido o del aviso), con su texto, **aunque ya haya mayoría**; **no** quien retiró su aprobación ni quien hizo el cambio; al unirse alguien, solo esa persona. Máximo uno por ficha y persona al día, salvo que la persona haya respondido después del último | correo + app | `#/mi-vitrina`                                        |
| 8     | El equipo envía la ficha a revisión (`enviarMiFicha`)                                                                                                                                                               | el mentor asignado (si no hay, nadie y queda en el log)                                                                                                                                                                                                                                                                  | correo + app | `#/revisiones-vitrina`                                |
| 9     | Se aprueba, por el mentor o la coordinación (`aprobarFicha`)                                                                                                                                                        | los integrantes, con el enlace público, que aparecen los nombres de todos y cómo cambiarla o quitarla (retirar aprobaciones hasta perder la mayoría)                                                                                                                                                                     | correo + app | `/vitrina/proyectos/:slug`                            |
| 10    | Se rechaza con motivo, por el mentor o la coordinación (`rechazarFicha`)                                                                                                                                            | los integrantes, con el motivo (recortado a 500 con el resto del texto)                                                                                                                                                                                                                                                  | correo + app | `#/mi-vitrina`                                        |
| 11    | El equipo **pierde la mayoría** y la ficha en revisión o publicada vuelve a borrador: alguien retiró su aprobación (`quitarConsentimiento`) o entró un integrante. Si la mayoría se conserva, no hay aviso          | el resto del equipo y el mentor; dice "un integrante" (o que cambió el número de integrantes), nunca quién, y cuántas aprobaciones se necesitan ahora                                                                                                                                                                    | solo app     | equipo `#/mi-vitrina` · mentor `#/revisiones-vitrina` |
| 12    | La coordinación retira la ficha (`accionCoordinacion('retirar')`); el equipo no puede retirarla                                                                                                                     | los integrantes, con el motivo solo si existe                                                                                                                                                                                                                                                                            | correo + app | `#/mi-vitrina`                                        |
| 13    | Entra una foto pendiente de moderación (`media.registrarFoto`, subida por el equipo)                                                                                                                                | las cuentas de `ADMIN_EMAILS`; máximo uno por ficha, persona y día                                                                                                                                                                                                                                                       | solo app     | `#/admin/moderacion`                                  |
| canc. | Al aceptar una asesoría, las demás solicitudes pendientes pasan a `cancelada` (`acceptAdvisorRequest`)                                                                                                              | cada mentor que la tenía en su bandeja (al alumno no: ya recibe el #6). Usa el tipo `asesoria_solicitada`                                                                                                                                                                                                                | solo app     | `#/mentor`                                            |

- **Llaves:** las transiciones de la ficha usan el `id_auditoria` de
  `vitrina_auditoria` (`ficha_publicada:f12:a345:u7`), porque una ficha puede
  pasar varias veces por el mismo estado. El #7 y el #13 llevan el día en
  America/Mexico_City (`…:f12:d2026-12-22:u7`), calculado en un solo lugar:
  `diaLocal()` de `config/notificaciones.ts`.
- **Llave del #7 (#36):** además del día lleva el id del último evento de
  aprobación de esa persona en la ficha (`…:f12:d2026-12-22:c45:u7`;
  `c0` si nunca respondió). Si B recibe el #7 a las 9:00, aprueba a las 10:00
  y A edita a las 11:00, el id cambió y B vuelve a recibirlo ese día; dos
  ediciones seguidas sin respuesta siguen dando uno solo. El patrón de
  superados (`tipo:f12:%` + `:u7`) sigue coincidiendo.
- **"Ficha completa"** para el #7 es la misma regla que exige el envío a
  revisión (`camposFaltantes` en `ficha.service`): resumen, problema,
  solución, área y ciclo.
- **A quién y con qué texto:** "no ha respondido" (sin fila en
  `consentimientos`) recibe "Tu equipo espera tu respuesta sobre su ficha".
  Quien aprobó una versión anterior recibe "La ficha cambió desde que la
  aprobaste"; si lo que cambió fue el aviso (o su huella es NULL y su versión
  vieja), "Cambió el aviso para publicar tu ficha": si hay varios motivos, gana
  el del aviso. Quien se une a un equipo con la ficha publicada recibe "Tu
  nombre aparece en la ficha de tu equipo". Todos llevan la versión del aviso y
  dicen que aparecerán los nombres de todos aunque alguien no la apruebe; caben
  en 500 caracteres porque se recorta el nombre de la ficha. Quien retiró su
  aprobación (`revocado_en` no nulo) ya decidió y no recibe el #7. La regla de
  "vigente" está en [Aprobación del equipo](#aprobación-del-equipo-por-mayoría).
- **Fichas históricas:** no tienen equipo con cuenta ni mentor; no generan
  avisos.
- **Tipos solo de app** (`ficha_revocada`, `foto_por_moderar`): nunca crean
  fila en `correos_salida` y no aparecen en "Correos que recibo"; la API de
  preferencias los rechaza con 400. La solicitud cancelada usa un tipo con
  correo pero se crea sin correo, así que el interruptor "Solicitud de
  asesoría" no le afecta.

### Correos superados

Cuando un cambio deja sin sentido un correo que todavía no sale, ese correo
pasa a `omitido` con `ultimo_error = 'superado'`, en la **misma transacción**
y **antes** de crear los avisos nuevos (así nunca toca el recién creado):

- La ficha cambia de estado (aprobar, rechazar, perder la mayoría, retirar la
  coordinación): los #8, #9 y #10 anteriores **de esa ficha**.
- El equipo la envía a revisión: los #10 ("necesita cambios") anteriores de
  esa ficha.
- La coordinación retira la ficha: además, los #7 de esa ficha.
- Una persona aprueba o retira su aprobación: **su propio** #7 de esa ficha.
- Una solicitud de asesoría se cancela: el #5 de ese mentor por esa solicitud.

Solo toca filas en `pendiente` (nunca en `enviando`, que ya van hacia el
proveedor). Se busca por la llave con `LIKE` y los `_` escapados; el prefijo
`tipo:f<id>:` termina en dos puntos, así la ficha 1 no alcanza a la 12. Los
avisos de la app no se tocan.

### Correos vencidos

Un correo `pendiente` creado hace **más de 7 días** pasa a `omitido` con
`ultimo_error = 'vencido'` al inicio de cada corrida de `procesarBandeja`
(cada 15 min y en el job diario), **antes** de revisar si hay proveedor: así
funciona también mientras producción no tenga Gmail. `tomarPendientes` nunca
toma uno de más de 7 días (también en el envío inmediato). El aviso de la app
no cambia.

## Cómo funciona

```
service del estado ──(misma transacción)──► notificacion.service
                                              ├─ INSERT notificaciones (llave única)
                                              └─ INSERT correos_salida: pendiente | omitido
COMMIT ──► programarEnvio(ids) ──waitUntil──► correo.service.enviarAhora (≤ 10 s)
Schedule cada 15 min ──► POST /api/interno/correos/procesar ──► procesarBandeja
Cron diario ──► GET /api/interno/mantenimiento-diario ──► bandeja + limpieza + token
```

- **Capas:** `notificacion.model` y `correoSalida.model` (todo el SQL),
  `notificacion.service` (quién recibe qué), `correo.service` (bandeja y
  reintentos), `email/` (`EmailProvider` con `gmail` y `fake`, elegido con
  `EMAIL_PROVIDER`, y las plantillas).
- **Envío inmediato:** después del commit, con `waitUntil` de
  `@vercel/functions` (funciona con este Express porque el runtime de Node de
  Vercel publica el contexto de la petición en un símbolo global). Tope de 10 s;
  lo que no alcance queda `pendiente`.
- **Reintentos:** espera de 15 min, 30 min, 1 h y 2 h; al quinto intento
  fallido, `fallido`. Una falla permanente (dirección rechazada) es `fallido` de
  inmediato. **Cuota agotada** (Gmail, ~500 al día en ventana móvil de 24 h):
  la fila vuelve a `pendiente` 24 h después **sin contar intento** y se detiene
  el lote. Las filas se toman con `FOR UPDATE SKIP LOCKED`: el envío inmediato y
  el proceso programado nunca toman la misma. Una fila que lleva más de 10 min
  en `enviando` (la función murió) cuenta un intento y vuelve a `pendiente`.
- **Preferencias:** 11 tipos con correo, en dos grupos de "Correos que
  recibo" (Protocolo y asesoría; Vitrina). Sin fila = correo activo. Con el
  correo apagado, o sin dirección en `users`, la fila queda `omitido`; el
  aviso de la app sí se crea. La sección pide revisar Spam y agregar el
  remitente a contactos; la dirección sale de `CORREO_CONTACTO`
  (`frontend/src/constants.ts`) y debe coincidir con `EMAIL_FROM`: si cambia
  la cuenta, se cambian las dos.
- **Limpieza diaria:** avisos leídos de más de 180 días; correos enviados,
  fallidos u omitidos de más de 90.
- **Privacidad:** la dirección no se guarda en `correos_salida` (se lee de
  `users` al enviar); títulos y cuerpos no llevan correos ni códigos de alumno;
  los logs solo llevan id, tipo y estado.

### Horario del proceso programado

`backend/vercel.json` (no admite comentarios; el cálculo está también en
`backend/src/routes/interno.routes.ts`):

- **Schedule `correos-reintentos`:** `*/15 7-22 * * *` con
  `timezone: America/Mexico_City` (Guadalajara: UTC-6 todo el año, sin horario
  de verano desde 2022). Corre de 7:00 a 22:45; en Hobby cada ejecución arranca
  dentro de una ventana de 15 min, así que la última termina a más tardar a las
  23:00. En UTC sería `*/15 13-23,0-4 * * *`. 64 ejecuciones al día × 31 =
  **1 984 al mes** de las 5 000 que Hobby permite por equipo. Los Schedules de
  Preview empiezan **inactivos**.
- **Cron Job diario:** `0 13 * * *` (UTC) = 7:00 en Guadalajara; en Hobby llega
  en cualquier minuto de esa hora. Solo corre en producción.
- Los dos mandan `Authorization: Bearer <CRON_SECRET>`; sin ese encabezado
  exacto (o sin `CRON_SECRET` configurado) los endpoints responden **401** con
  cualquier método. Schedules usa POST y el Cron Job GET.

### Qué pasa en cada entorno

| Entorno            | `EMAIL_PROVIDER`             | Resultado                                                                                                                                                                                                         |
| ------------------ | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Local, CI, pruebas | sin valor o `fake`           | proveedor falso: no sale ningún correo                                                                                                                                                                            |
| Preview            | sin valor o `fake`           | proveedor falso (el Preview usa una copia de datos reales)                                                                                                                                                        |
| Preview            | `gmail`                      | **el backend no arranca**                                                                                                                                                                                         |
| Production         | `gmail` + todo completo      | envía                                                                                                                                                                                                             |
| Production         | falta algo (o no es `gmail`) | **arranca**; los avisos funcionan y los correos quedan `pendiente` sin contar intentos (a los 7 días pasan a `omitido`, motivo `vencido`); aviso en el log al arrancar y en cada ejecución del proceso programado |

## Cuenta de Gmail y credenciales (una sola vez)

Todo con la **cuenta de Gmail dedicada** (p. ej. `avisos.siae…@gmail.com`),
nunca con una cuenta personal ni institucional.

### 1. Proyecto en Personal mode

En _Testing_ el refresh token de una app externa vence a los 7 días, y una app
externa publicada sin verificar muestra la pantalla de "app no verificada" y
tiene tope de usuarios. **Personal mode** no tiene ninguna de esas tres
restricciones ni pide verificación, y solo la cuenta que lo crea puede
autorizarlo (justo el caso: la app solo envía desde esa cuenta).

1. Inicia sesión en Google Cloud **con la cuenta dedicada** y abre
   <https://console.cloud.google.com/auth/overview/personal>.
2. Acepta los términos. Se crea un proyecto nuevo (por defecto
   `personal-mode-app`; puedes renombrarlo a `siae-correos`).
3. Tipo de cliente OAuth: **Desktop app**.
4. Copia el **Client ID** y el **Client secret** (el secret no se vuelve a
   mostrar) y guárdalos en tu gestor de contraseñas. **No** los pegues en
   ningún archivo del repositorio.
5. En _APIs y servicios → Biblioteca_, activa **Gmail API** en ese proyecto.

Personal mode es una decisión de una sola vez: el proyecto no se puede
compartir ni convertir después en External.

### 2. Refresh token

```bash
cd backend
npm run gmail:token
```

El script pide el Client ID y el secret en la terminal (el secret sin
mostrarse), abre un servidor de un solo uso en `127.0.0.1`, y te da un enlace.
Ábrelo, inicia sesión **con la cuenta dedicada** y acepta "Enviar correo
electrónico en tu nombre". Usa PKCE y un `state` aleatorio. El refresh token
**solo se imprime en la terminal**: el script no escribe ningún archivo.
Pégalo directo en Vercel (paso 3) y cierra la terminal.

Si Google responde `client_user_mismatch`, iniciaste sesión con otra cuenta. Si
no devuelve refresh token, quita el acceso de la app en
<https://myaccount.google.com/connections> (cuenta dedicada) y repite.

### 3. Variables en Vercel (proyecto del **backend**)

| Variable              | Production                                                          | Preview                         |
| --------------------- | ------------------------------------------------------------------- | ------------------------------- |
| `EMAIL_PROVIDER`      | `gmail`                                                             | `fake`                          |
| `GMAIL_CLIENT_ID`     | el Client ID                                                        | —                               |
| `GMAIL_CLIENT_SECRET` | el Client secret (Sensitive)                                        | —                               |
| `GMAIL_REFRESH_TOKEN` | el refresh token (Sensitive)                                        | —                               |
| `EMAIL_FROM`          | `Avisos SIAE <la-cuenta-dedicada@gmail.com>`                        | —                               |
| `APP_URL`             | la URL del frontend, p. ej. `https://siae-modular-front.vercel.app` | la misma (no se usa con `fake`) |
| `CRON_SECRET`         | `openssl rand -hex 32` (Sensitive, solo letras y dígitos)           | —                               |

`EMAIL_FROM` debe ser la misma cuenta que autorizó el token (Gmail reescribe el
remitente si no). `APP_URL` es solo el origen (`https://…`, sin ruta).

### Cuándo deja de servir el refresh token

Si revocas el acceso, si cambias la contraseña de la cuenta dedicada (con
permisos de Gmail eso invalida el token) o si pasa 6 meses sin usarse (el job
diario lo usa todos los días para evitarlo). El job diario lo deja en el log:
`[correo] Las credenciales de gmail no sirven (codigo=token_invalid_grant)`.
Mientras tanto los correos se reintentan y luego quedan `fallido`. Para
arreglarlo: repetir el paso 2, actualizar `GMAIL_REFRESH_TOKEN` y redesplegar.

## Operación

```sql
-- Estado de la bandeja
SELECT estado, count(*) FROM correos_salida GROUP BY estado;
-- Los que fallaron y por qué (sin datos personales)
SELECT id, intentos, ultimo_error, creado_en FROM correos_salida WHERE estado = 'fallido' ORDER BY id DESC LIMIT 20;
-- Omitidos por motivo: preferencia_apagada, sin_direccion, superado o vencido
SELECT ultimo_error, count(*) FROM correos_salida WHERE estado = 'omitido' GROUP BY ultimo_error;
-- Reintentar a mano un fallido (solo si se creó hace menos de 7 días: uno más
-- viejo se vuelve a marcar "vencido" en la siguiente corrida)
UPDATE correos_salida SET estado = 'pendiente', intentos = 0, siguiente_intento_en = now() WHERE id = <id>;
```

Para lanzar el proceso sin esperar: Vercel → proyecto del backend →
_Schedules_ → `correos-reintentos` → **Run Schedule** (manda el secreto solo).

## Aviso de privacidad

El párrafo sobre los correos de servicio está en
[`aviso-privacidad-correos.md`](aviso-privacidad-correos.md) (pendiente de
aprobación de la coordinación).

## Aprobación del equipo por mayoría

La ficha se envía a revisión y se publica con la aprobación de la **mayoría**
del equipo: más de la mitad de los integrantes actuales (1 de 1, 2 de 2, 2 de
3, 3 de 4, 3 de 5). Aparecen los nombres de **todos**, aunque alguien no la
apruebe; el aviso y los correos lo dicen antes. Después sigue haciendo falta
el visto bueno del mentor o de la coordinación.

En la base, las rutas y los códigos de error se conservan los nombres con los
que nació (`consentimientos`, `/consentimiento`…): el historial es solo de
inserción y renombrar no aporta nada. En la interfaz siempre es "aprobación".

- **Cuántas:** `services/aprobacionEquipo.service.ts` es la única definición.
  La usan el envío, la aprobación del mentor, el retiro de una aprobación, el
  cambio de integrantes, Mi vitrina y la vista del mentor. La API responde
  `aprobacion: { aprobadas, integrantes, necesarias, suficiente }`.
- **Cuáles cuentan (vigentes):** las de integrantes actuales, no retiradas, de
  la versión actual del aviso (`AVISO_CONSENTIMIENTO.version`, hoy
  `2026-12-v3`), con la huella del contenido actual y sin una foto del equipo
  posterior que cuente. Una sola consulta lo decide:
  `integrantesConConsentimiento` en `models/consentimiento.model.ts`.
- **Cuándo se revisa la mayoría** de una ficha en revisión o publicada: cuando
  alguien **retira su aprobación** y cuando **entra un integrante** (2 de 3
  pasa a 2 de 4). Si se pierde, vuelve a borrador en la misma transacción y
  sale el #11; si se conserva, no pasa nada ni hay aviso. Subir la versión del
  aviso no baja por sí solo las fichas publicadas, pero sus aprobaciones
  anteriores ya no cuentan: el primer retiro o ingreso las devuelve a borrador.
- **Quien se une lo sabe antes:** si la ficha está en revisión o publicada,
  aceptar la invitación o enviar una solicitud pide confirmar que su nombre
  completo aparecerá. Sin la confirmación, la API responde 409 y no lo une.
- **Orden de bloqueo:** proyecto → ficha → usuarios, en todos los flujos. Así
  retirar una aprobación, aprobar como mentor y aceptar a un integrante se
  serializan sin interbloqueos y nunca queda publicada una ficha sin mayoría.
- **Huella** (`services/huellaFicha.service.ts`, `huellaDeContenido`, la única
  función que la calcula): SHA-256 de un JSON canónico con `formato: 1` y los
  campos guardados nombre, resumen, problema, solución, `id_area`, ciclo,
  `demo_url`, `repo_url`, `video_url` y los ids de tecnologías sin repetir y
  ordenados. Guardar sin cambios reales (o con las tecnologías en otro orden)
  da la misma huella. Huella `NULL` (anteriores a la 012) nunca es vigente.
- **Fotos:** no entran en la huella. Cuenta una foto **del equipo**
  (`media.subida_por_coordinacion = false`, fijado al registrarla; no depende
  del rol actual) que esté `pendiente` o `aprobada` y con
  `created_at >= otorgado_en`. Las dos horas se toman con `clock_timestamp()`
  después de bloquear la fila de la ficha (no `now()`, que es la hora en que
  empezó la transacción); en un empate se invalida. Rechazar o retirar una
  foto nunca invalida, y entonces **la aprobación anterior vuelve a contar**:
  lo que se publicaría es lo que la persona aprobó (caso aceptado, con
  prueba). Restaurar una foto retirada la hace contar otra vez.
- **Aprobar lo que se vio:** `GET /vitrina/mi-ficha` arma todo en una sola
  foto de la base (`withSnapshot`) y devuelve `referencia_contenido`, que cubre
  la versión del aviso, la huella y las fotos que cuentan (la misma condición
  que la regla, definida una vez). `POST /vitrina/mi-ficha/consentimiento`
  exige `{ referencia }` (sin ella: 400 `REFERENCIA_REQUERIDA`) y la compara
  con la ficha **bloqueada**; si algo cambió: 409 `FICHA_CAMBIO_AL_ACEPTAR`,
  "La ficha o el aviso cambió mientras lo revisabas. Revísalo de nuevo antes de
  aprobar.", y no se guarda nada. La huella queda en `consentimientos` y en el
  evento del historial.
- **No hay aprobaciones automáticas**, tampoco de quien edita: después de
  guardar, Mi vitrina ofrece "Aprobar esta versión" ahí mismo. Con cambios sin
  guardar no se puede aprobar. Se puede aprobar con la ficha en revisión (sin
  editarla), para que el mentor pueda publicarla.
- **Cambiar o quitar una ficha en revisión o publicada:** el equipo retira
  aprobaciones hasta perder la mayoría y vuelve a borrador. Antes de confirmar,
  el diálogo dice si ese retiro la baja. No hay "retirar ficha" del equipo; la
  coordinación sí puede.
- **Quién ve qué:** la propia persona ve "Retiraste tu aprobación" y por qué la
  suya quedó desactualizada. Un compañero y el mentor ven "No ha aprobado",
  igual que quien no ha respondido: la API no les manda `revocado`, ni fecha ni
  motivos. El historial de la coordinación sí dice quién.
