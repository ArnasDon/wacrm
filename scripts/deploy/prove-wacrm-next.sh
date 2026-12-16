#!/usr/bin/env bash
#
# Regenera los bundles de WACRM Next, los ensaya en bases desechables y
# falla a la primera diferencia. Repetir cada vez que cambie una
# migracion de la 059 en adelante.
#
# Necesita un stack de Supabase local PROPIO, vacio y sin migraciones
# (carpeta aparte, project_id "wacrm-release-proof", puerto de base
# 56322). Nunca apunta a otro: el nombre y el puerto van fijos.
#
#   ./scripts/deploy/prove-wacrm-next.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
BOX=supabase_db_wacrm-release-proof
URL=postgresql://postgres:postgres@127.0.0.1:56322
OLD=c0fbc4a
P=scripts/deploy/proof
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
docker port "$BOX" 5432/tcp | grep -q ':56322$' || { echo "El contenedor $BOX no publica el 56322" >&2; exit 1; }

admin() { docker exec -i "$BOX" env PGPASSWORD=postgres psql -h 127.0.0.1 -U supabase_admin -v ON_ERROR_STOP=1 -q -At -d "$@"; }
sql() { local db=$1; shift; psql "$URL/$db" -v ON_ERROR_STOP=1 -q -At "$@"; }
paste_ok() { echo "  pegar $2 -> $(node $P/paste.mjs "$URL/$1" "$2")"; }
paste_fails() { local out; if out=$(node $P/paste.mjs "$URL/$1" "$2"); then echo "FALLO: se esperaba un error al pegar $2" >&2; exit 1; fi; echo "  pegar $2 -> $out"; }
clone() { # clone ORIGEN DESTINO
  admin template1 -c "ALTER DATABASE $1 ALLOW_CONNECTIONS false" -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$1'" -c "SELECT pg_sleep(0.5)" >/dev/null
  admin template1 -c "DROP DATABASE IF EXISTS $2 WITH (FORCE)" -c "CREATE DATABASE $2 TEMPLATE $1 OWNER postgres" 2>/dev/null || { admin template1 -c "ALTER DATABASE $1 ALLOW_CONNECTIONS true"; echo "No se pudo clonar $1" >&2; exit 1; }
  admin template1 -c "ALTER DATABASE $1 ALLOW_CONNECTIONS true"
}
schema() { docker exec "$BOX" env PGPASSWORD=postgres pg_dump -h 127.0.0.1 -U supabase_admin --schema-only -n public "$1" | grep -v '^.\{0,3\}restrict ' | sed "s/’/'/g"; }
applied() { # todas las filas de check-applied.sql en APPLIED y registradas
  sql "$1" -f docs/deploy/check-applied.sql > "$TMP/applied" 2>/dev/null
  if [ "${2:-}" = puente ]; then
    [ "$(grep MISSING "$TMP/applied" | cut -d'|' -f1)" = '~ cierre de credenciales' ] || { grep MISSING "$TMP/applied" >&2; exit 1; }
    echo "  check-applied: solo queda pendiente el cierre de credenciales"; return
  fi
  if grep -q 'MISSING' "$TMP/applied"; then grep MISSING "$TMP/applied" >&2; exit 1; fi
  echo "  check-applied: $(grep -c '|APPLIED|' "$TMP/applied") filas APPLIED, $(sql "$1" -c 'SELECT count(*) FROM schema_release') migraciones registradas"
}
tests() { local f; for f in supabase/tests/*.sql; do
  # El esquema realtime pertenece a supabase_admin.
  admin "$1" < "$f" >/dev/null; echo "  $f -> pasa"; done; }
CLOSE_DEFAULTS="ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLES FROM anon, authenticated, service_role"

./scripts/deploy/build-wacrm-next.sh
git show $OLD:docs/deploy/full-install.sql > "$TMP/full-058.sql"
sql tpl_empty -c 'SELECT 1' >/dev/null 2>&1 || clone postgres tpl_empty
[ "$(sql tpl_empty -c "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'")" = 0 ] || { echo "tpl_empty no esta vacia" >&2; exit 1; }

echo "(a) instalacion completa desde cero"
clone tpl_empty p_full; paste_ok p_full docs/deploy/full-install.sql; applied p_full; sql p_full -f $P/security.sql; tests p_full
clone tpl_empty p_each; for f in supabase/migrations/*.sql; do sql p_each -1 -f "$f" >/dev/null 2>&1 || { echo "fallo $f" >&2; exit 1; }; done
schema p_full > "$TMP/full"; schema p_each > "$TMP/each"; diff "$TMP/full" "$TMP/each"; echo "  mismo esquema que las migraciones una a una"
paste_fails p_full docs/deploy/full-install.sql; schema p_full > "$TMP/again"; cmp "$TMP/full" "$TMP/again"; echo "  segunda vez: se detiene sin cambiar el esquema"
echo "(a2) lo mismo, sin permisos por defecto (proyecto nuevo de Supabase)"
clone tpl_empty p_full2; sql p_full2 -c "$CLOSE_DEFAULTS"; paste_ok p_full2 docs/deploy/full-install.sql; applied p_full2; sql p_full2 -f $P/security.sql; tests p_full2

OPEN=$(sql p_full2 -c "SELECT count(*) FROM pg_default_acl d, aclexplode(d.defaclacl) a WHERE d.defaclrole = 'postgres'::regrole AND d.defaclnamespace = 'public'::regnamespace AND d.defaclobjtype = 'r' AND a.privilege_type = 'SELECT' AND a.grantee <> 'postgres'::regrole")
[ "$OPEN" = 0 ] || { echo "FALLO: quedaron $OPEN permisos por defecto abiertos" >&2; exit 1; }
echo "  permisos por defecto devueltos a su estado"

echo "(b) actualizacion desde la 058 con datos"
clone tpl_empty tpl_058; paste_ok tpl_058 "$TMP/full-058.sql"; sql tpl_058 -f $P/seed-legacy-058.sql
clone tpl_058 p_up; sql p_up -f $P/snapshot-before.sql
paste_fails p_up docs/deploy/wacrm-next-2-main.sql
paste_ok p_up docs/deploy/wacrm-next-1-role.sql; paste_ok p_up docs/deploy/wacrm-next-1-role.sql
paste_ok p_up docs/deploy/wacrm-next-2-main.sql
sql p_up -f $P/compare-after.sql; applied p_up; sql p_up -f $P/security.sql
schema p_up > "$TMP/up"; diff "$TMP/up" "$TMP/full"; echo "  mismo esquema que la instalacion completa"

echo "(c) pegar dos veces"
schema p_up > "$TMP/s1"; paste_fails p_up docs/deploy/wacrm-next-2-main.sql; schema p_up > "$TMP/s2"
cmp "$TMP/s1" "$TMP/s2"; sql p_up -f $P/compare-after.sql 2>/dev/null; echo "  esquema y datos identicos tras el segundo intento"

echo "(d) supabase/tests sobre la base actualizada"; tests p_up
echo "(e) actualizacion sin permisos por defecto"
clone tpl_058 p_up2; sql p_up2 -c "$CLOSE_DEFAULTS"; sql p_up2 -f $P/snapshot-before.sql
paste_ok p_up2 docs/deploy/wacrm-next-1-role.sql; paste_ok p_up2 docs/deploy/wacrm-next-2-main.sql
sql p_up2 -f $P/compare-after.sql; applied p_up2; sql p_up2 -f $P/security.sql; tests p_up2
old_code_works() { sql "$1" -f $P/old-code.sql >/dev/null; echo "  consultas de $OLD -> funcionan"; }
same_as_up() { schema "$1" > "$TMP/x"; diff "$TMP/up" "$TMP/x"; echo "  mismo esquema que 059-069 sin puente"; }
echo "(e2) las migraciones a secas, sin permisos por defecto ni bundle"
clone tpl_058 p_raw; sql p_raw -c "$CLOSE_DEFAULTS"; sql p_raw -f $P/snapshot-before.sql
for f in supabase/migrations/059_*.sql supabase/migrations/06[0-9]_*.sql; do PGOPTIONS="-c client_min_messages=warning" sql p_raw -1 -f "$f" >/dev/null; done
sql p_raw -f $P/compare-after.sql 2>/dev/null; sql p_raw -f $P/security.sql; echo "  datos y permisos correctos"; tests p_raw

echo "(f) puente para $OLD: pegado junto al paso 2, y su cierre"
old_code_works tpl_058
if out=$(sql p_up -f $P/old-code.sql 2>&1); then echo "FALLO: sin puente deberia romper" >&2; exit 1; fi; echo "  sin puente -> $(grep -m1 ERROR <<<"$out" | sed 's/.*ERROR: *//')"
clone tpl_058 p_bridge; sql p_bridge -f $P/snapshot-before.sql; paste_ok p_bridge docs/deploy/wacrm-next-1-role.sql
cat docs/deploy/wacrm-next-2-main.sql docs/deploy/wacrm-next-3-compat-open.sql > "$TMP/2-y-3.sql"; paste_ok p_bridge "$TMP/2-y-3.sql"
sql p_bridge -f $P/compare-after.sql 2>/dev/null; applied p_bridge puente; old_code_works p_bridge
paste_ok p_bridge docs/deploy/wacrm-next-3-compat-open.sql
paste_ok p_bridge docs/deploy/wacrm-next-4-compat-close.sql; paste_ok p_bridge docs/deploy/wacrm-next-4-compat-close.sql
applied p_bridge; same_as_up p_bridge; tests p_bridge

echo "(g) vuelta atras con la entrega ya en uso, y regreso"
clone p_up p_back; sql p_back -f $P/use-next.sql; paste_ok p_back docs/deploy/wacrm-next-rollback.sql
sql p_back -f $P/after-rollback.sql; old_code_works p_back; paste_ok p_back docs/deploy/wacrm-next-rollback.sql
paste_ok p_back docs/deploy/wacrm-next-4-compat-close.sql; applied p_back; same_as_up p_back; tests p_back
echo "TODO PASA"
