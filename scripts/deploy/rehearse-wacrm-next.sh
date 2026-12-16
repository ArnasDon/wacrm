#!/usr/bin/env bash
#
# Restaura un respaldo REAL en el stack desechable de prove-wacrm-next.sh
# y ensaya sobre el los pasos 2 y 3 de la entrega. Responde a dos cosas:
# si el respaldo se puede restaurar, y si esta base en concreto se
# actualiza sin perder datos. No se conecta a produccion.
#
#   ./scripts/deploy/rehearse-wacrm-next.sh CARPETA
#
# CARPETA contiene auth-users.dump y public.dump (ver wacrm-next.md). Son
# datos de clientes: guardarlos cifrados y borrar la copia al terminar:
#   ./scripts/deploy/rehearse-wacrm-next.sh --clean
set -euo pipefail
cd "$(dirname "$0")/../.."
BOX=supabase_db_wacrm-release-proof
URL=postgresql://postgres:postgres@127.0.0.1:56322
docker port "$BOX" 5432/tcp | grep -q ':56322$' || { echo "El contenedor $BOX no publica el 56322" >&2; exit 1; }
box() { docker exec -i "$BOX" env PGPASSWORD=postgres "$@"; }
admin() { box psql -h 127.0.0.1 -U supabase_admin -v ON_ERROR_STOP=1 -q -At -d "$@"; }
sql() { psql "$URL/rehearsal" -v ON_ERROR_STOP=1 -q -At "$@"; }

admin template1 -c "DROP DATABASE IF EXISTS rehearsal WITH (FORCE)" 2>/dev/null
if [ "${1:-}" = --clean ]; then echo "Copia borrada"; exit 0; fi
DIR=${1:?indicar la carpeta con los dos respaldos}
admin template1 -c "CREATE DATABASE rehearsal TEMPLATE tpl_empty OWNER postgres"

echo "1. restaurar"
box pg_restore -h 127.0.0.1 -U supabase_admin -d rehearsal --data-only --exit-on-error < "$DIR/auth-users.dump"
# El volcado de un esquema no trae las extensiones: crear la de vectores
# donde la espera este respaldo (public o extensions).
VECTOR_SCHEMA=$(box pg_restore -f - --schema-only -t ai_knowledge_chunks < "$DIR/public.dump" | sed -n 's/.* \([a-z]*\)\.vector(.*/\1/p' | head -1)
admin rehearsal -c "CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA ${VECTOR_SCHEMA:-extensions}"
TOC=$(mktemp); TMP=$(mktemp); trap 'rm -f "$TOC" "$TMP"' EXIT
box pg_restore -l < "$DIR/public.dump" | grep -v ' SCHEMA - public ' > "$TOC"
docker cp -q "$TOC" "$BOX:/tmp/rehearsal.toc"
box pg_restore -h 127.0.0.1 -U supabase_admin -d rehearsal --exit-on-error -L /tmp/rehearsal.toc < "$DIR/public.dump"
for t in auth.users public.accounts public.contacts public.conversations public.messages; do
  echo "   $t: $(sql -c "SELECT count(*) FROM $t") filas"; done
[ "$(sql -c 'SELECT count(*) FROM public.accounts')" -gt 0 ] || { echo "El respaldo no trae empresas" >&2; exit 1; }

echo "2. actualizar"
sql -f scripts/deploy/proof/snapshot-before.sql
cat docs/deploy/wacrm-next-2-main.sql docs/deploy/wacrm-next-3-compat-open.sql > "$TMP"
node scripts/deploy/proof/paste.mjs "$URL/rehearsal" docs/deploy/wacrm-next-1-role.sql
time node scripts/deploy/proof/paste.mjs "$URL/rehearsal" "$TMP"

echo "3. comparar"
sql -f scripts/deploy/proof/compare-after.sql
echo "Ensayo correcto. Borrar la copia con --clean."
