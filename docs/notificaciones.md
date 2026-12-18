# Notificaciones (Fase 1): campana y correos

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

Reglas: quien hace la acción no se notifica; un evento genera un solo aviso por
persona (llave única `tipo:evento:u<id>`, donde el evento es el `id_log` del
historial o el id de la solicitud); los avisos se crean **dentro** de la
transacción del cambio de estado, así que si se revierte no queda aviso ni
correo.

**Pendiente para la Fase 2:** cuando el mentor acepta una solicitud, las demás
solicitudes pendientes del proyecto pasan a `cancelada` y **no** generan aviso.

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
- **Preferencias:** sin fila = correo activo. Con el correo apagado, o sin
  dirección en `users`, la fila queda `omitido`; el aviso de la app sí se crea.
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

| Entorno            | `EMAIL_PROVIDER`             | Resultado                                                                                                                                                      |
| ------------------ | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Local, CI, pruebas | sin valor o `fake`           | proveedor falso: no sale ningún correo                                                                                                                         |
| Preview            | sin valor o `fake`           | proveedor falso (el Preview usa una copia de datos reales)                                                                                                     |
| Preview            | `gmail`                      | **el backend no arranca**                                                                                                                                      |
| Production         | `gmail` + todo completo      | envía                                                                                                                                                          |
| Production         | falta algo (o no es `gmail`) | **arranca**; los avisos funcionan y los correos quedan `pendiente` sin contar intentos; aviso en el log al arrancar y en cada ejecución del proceso programado |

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
-- Reintentar a mano un fallido
UPDATE correos_salida SET estado = 'pendiente', intentos = 0, siguiente_intento_en = now() WHERE id = <id>;
```

Para lanzar el proceso sin esperar: Vercel → proyecto del backend →
_Schedules_ → `correos-reintentos` → **Run Schedule** (manda el secreto solo).

## Aviso de privacidad

El párrafo sobre los correos de servicio está en
[`aviso-privacidad-correos.md`](aviso-privacidad-correos.md) (pendiente de
aprobación de la coordinación).
