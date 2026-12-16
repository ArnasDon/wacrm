#!/usr/bin/env bash
#
# Regenera cada bundle de docs/deploy a partir de su propia cabecera y falla
# si el resultado difiere de lo versionado. Es el control de CI de OPS-004:
# lo que se pega en Supabase es lo que se probó.
#
#   ./scripts/deploy/check-bundles.sh
set -euo pipefail
cd "$(dirname "$0")/../.."

for f in docs/deploy/*.sql; do
  cmd=$(grep -m1 -E '^--   \./scripts/deploy/bundle-migrations\.sh ' "$f" | sed 's/^--   //' || true)
  [ -z "$cmd" ] && continue
  title=$(sed -n '2s/^-- CRM — //p' "$f")
  # shellcheck disable=SC2086
  TITLE="$title" bash $cmd >/dev/null
done
# Puente, cierre y vuelta atrás no pasan por bundle-migrations.sh.
python3 scripts/deploy/build-compat.py >/dev/null

if ! git diff --exit-code --stat -- docs/deploy; then
  echo "docs/deploy está desactualizado respecto a supabase/migrations." >&2
  echo "Ejecuta ./scripts/deploy/build-wacrm-next.sh y sube el resultado." >&2
  exit 1
fi
echo "docs/deploy coincide con las migraciones."
