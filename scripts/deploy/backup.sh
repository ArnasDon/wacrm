#!/usr/bin/env bash
#
# Copia diaria de la base y de los archivos de Storage a otro proveedor.
# Corre fuera de la aplicación, en un contenedor con pg_dump 17 y rclone.
# Cómo montarlo y cómo restaurar: docs/operations/respaldo.md
#
# Variables:
#   PGHOST PGUSER PGDATABASE PGPASSWORD…  origen; un rol de solo lectura
#   BACKUP_REMOTE    destino de rclone, p. ej. destino:mi-bucket
#   STORAGE_REMOTE   origen de Storage, p. ej. origen:
#   STORAGE_BUCKETS  opcional; por defecto los de la aplicación
#   HEARTBEAT_URL    https://<tu-dominio>/api/backup/cron
#   AUTOMATION_CRON_SECRET
# Los remotos de rclone se definen con RCLONE_CONFIG_<NOMBRE>_*.
set -euo pipefail
umask 077

: "${BACKUP_REMOTE:?}" "${STORAGE_REMOTE:?}" "${HEARTBEAT_URL:?}" "${AUTOMATION_CRON_SECRET:?}"
BUCKETS=${STORAGE_BUCKETS:-"avatars flow-media chat-media brand-assets"}
NOW=${BACKUP_NOW:-$(date -u +%Y-%m-%dT%H%M%SZ)}
WORK=$(mktemp -d); trap 'rm -rf "$WORK"' EXIT
DUMP="$WORK/wacrm-$NOW.dump"

# 1. Base.
pg_dump --format=custom --no-large-objects --file="$DUMP"
pg_restore --list "$DUMP" > "$WORK/toc"
for table in 'public accounts' 'public contacts' 'public conversations' 'public messages' 'auth users' 'storage objects'; do
  grep -q "TABLE DATA $table " "$WORK/toc" || { echo "ERROR: la copia no trae $table" >&2; exit 1; }
done

# 2. Un destino por plazo. Lo que borra lo viejo es la regla de cada prefijo.
tiers="daily"
day=${NOW:0:10}
[ "$(date -u -d "$day" +%u 2>/dev/null || date -u -j -f %Y-%m-%d "$day" +%u)" = 7 ] && tiers="$tiers weekly"
[ "${day:8:2}" = 01 ] && tiers="$tiers monthly"
mkdir "$WORK/out"; mv "$DUMP" "$WORK/out/"
for tier in $tiers; do
  rclone copy "$WORK/out" "$BACKUP_REMOTE/postgres/$tier"
  rclone check --one-way "$WORK/out" "$BACKUP_REMOTE/postgres/$tier"
done

# 3. Archivos. Un borrado en la aplicación no llega a la copia, y de un archivo
#    reemplazado se guarda también la versión anterior.
for bucket in $BUCKETS; do
  rclone copy --backup-dir "$BACKUP_REMOTE/storage-replaced/$NOW/$bucket" \
    "$STORAGE_REMOTE$bucket" "$BACKUP_REMOTE/storage/$bucket"
done

# 4. Solo ahora cuenta como hecha. Sin esta llamada en 26 horas, salta la alarma.
curl --fail --silent --show-error --retry 3 --max-time 30 \
  -H "x-cron-secret: $AUTOMATION_CRON_SECRET" "$HEARTBEAT_URL" > /dev/null
echo "BACKUP_OK $NOW plazos: $tiers"
