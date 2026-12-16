#!/usr/bin/env bash
#
# Regenera TODO lo que se pega en Supabase para la entrega WACRM Next.
# Ejecutar de nuevo si cambia cualquier migracion de la 059 en adelante.
#
#   ./scripts/deploy/build-wacrm-next.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
B=./scripts/deploy/bundle-migrations.sh

# 060 va sola: su valor de enum debe quedar confirmado antes de la 061.
TITLE="WACRM Next, paso 1 de 2: rol supervisor" $B docs/deploy/wacrm-next-1-role.sql 060
TITLE="WACRM Next, paso 2 de 2: llamadas, permisos, IA, push y posponer" \
  $B docs/deploy/wacrm-next-2-main.sql 059 061 062 063 064 065 066 067 068 069

ALL=()
for f in supabase/migrations/[0-9][0-9][0-9]_*.sql; do f=${f##*/}; ALL+=("${f%%_*}"); done
TITLE="full install (fresh deployment, all migrations)" $B docs/deploy/full-install.sql "${ALL[@]}"

# Puente para c0fbc4a, su cierre y la vuelta atras.
python3 scripts/deploy/build-compat.py
