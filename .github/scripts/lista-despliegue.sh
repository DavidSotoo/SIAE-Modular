#!/usr/bin/env bash
# Falla si el PR agrega migraciones y la descripción no tiene marcada la
# casilla "Migración aplicada en Neon" de la plantilla.
#
# Entradas (variables de entorno, nunca interpoladas en el script):
#   PR_BODY   descripción del PR
#   BASE_SHA  commit base del PR
#   HEAD_SHA  commit cabeza del PR
set -euo pipefail

nuevas=$(git diff --name-only --diff-filter=A "${BASE_SHA}...${HEAD_SHA}" -- database/migrations/)

if [ -z "$nuevas" ]; then
  echo "El PR no agrega migraciones: nada que revisar."
  exit 0
fi

echo "El PR agrega migraciones:"
printf '  %s\n' $nuevas

# "- [x] Migración aplicada en Neon", con x o X y viñeta - o *.
if printf '%s\n' "${PR_BODY:-}" | tr -d '\r' \
  | grep -Eiq '^[[:space:]]*[-*][[:space:]]+\[[xX]\][[:space:]]+Migración aplicada en Neon'; then
  echo "Casilla \"Migración aplicada en Neon\" marcada."
  exit 0
fi

echo "::error title=Lista de despliegue::El PR agrega migraciones y no tiene marcada la casilla \"Migración aplicada en Neon\". Aplícala en Neon (con respaldo previo en una branch) antes del merge y marca la casilla. Ver docs/despliegue.md, sección 7."
exit 1
