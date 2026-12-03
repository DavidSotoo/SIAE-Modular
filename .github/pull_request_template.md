## Resumen

<!-- Qué cambia y por qué. -->

## Pruebas

<!-- Suites corridas (backend, e2e, accesibilidad) y pruebas manuales. -->

## Despliegue

> El merge a `main` publica **solo** en producción (backend y frontend). Todo lo
> de "Antes del merge" se hace **antes** de pulsar _Merge_. Guía completa:
> `docs/despliegue.md`, sección 7.

**¿Trae migración?** (archivos nuevos en `database/migrations/`)

- [ ] No trae migración
- [ ] Respaldo previo: branch de Neon creada desde producción antes de migrar
- [ ] Migración aplicada en Neon (producción) antes del merge
- [ ] Migración aplicada también en la branch `preview` de Neon

**¿Trae variables de entorno nuevas o cambiadas?**

- [ ] No trae variables
- [ ] Variables agregadas en Vercel en **Production** y en **Preview** antes del merge
- [ ] Preview usa una base distinta a producción

**Después del merge**

- [ ] `GET /health` del backend responde `{"status":"ok"}`
- [ ] La ruta nueva responde (cuál: )
- [ ] Si algo falla: _Instant Rollback_ en Vercel (backend y frontend) y avisar
