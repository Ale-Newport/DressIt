#!/usr/bin/env bash
# Verifiable backup of DressIt's database and image files (docs/cloud.md, "Copias de seguridad").
#
#   scripts/cloud/backup.sh [out-dir]          # default ~/DressIt-backups/<UTC time>
#   STRICT=1 scripts/cloud/backup.sh           # cutover: the API is stopped, the copy must equal the live data
#
# Env: SOURCE_DB_URL  admin URL of the database      (default postgres://localhost:5432/dressit)
#      STORAGE_DIR    the API's local image folder   (default services/api/storage)
#      CHECK_ADMIN_URL server where the restore check runs (default: SOURCE_DB_URL's server, database postgres)
#
# Writes db.dump (pg_dump custom format), db-manifest.tsv (rows and a content hash per table),
# storage.tar + storage.sha256 (every file and its SHA-256) and SHA256SUMS. Then proves the backup:
# restores db.dump into a scratch database it creates and drops, compares every table with the manifest,
# and unpacks storage.tar to check every file's hash. The folder holds personal data: keep it private.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
src="${SOURCE_DB_URL:-postgres://localhost:5432/dressit}"
storage="${STORAGE_DIR:-$repo/services/api/storage}"
out="${1:-$HOME/DressIt-backups/$(date -u +%Y%m%dT%H%M%SZ)}"
server="${src%/*}"
check_admin="${CHECK_ADMIN_URL:-$server/postgres}"
check_db="dressit_backup_check_$(date -u +%s)_$$"

umask 077
mkdir -p "$out"
echo "→ copia en $out"

echo "→ base de datos"
pg_dump -Fc --file "$out/db.dump" "$src"
"$here/db-manifest.sh" "$src" > "$out/db-manifest.tsv"

echo "→ imágenes ($storage)"
if [ -d "$storage" ]; then
  (cd "$storage" && find . -type f ! -name '.DS_Store' -print0 | LC_ALL=C sort -z | xargs -0 shasum -a 256) > "$out/storage.sha256"
  tar -cf "$out/storage.tar" -C "$storage" --exclude .DS_Store .
else
  echo "  (no existe: copia sin imágenes)"
  : > "$out/storage.sha256"
fi
(cd "$out" && shasum -a 256 db.dump db-manifest.tsv storage.sha256 $( [ -f storage.tar ] && echo storage.tar ) > SHA256SUMS)

echo "→ comprobando: restauración en $check_db"
cleanup() {
  psql "$check_admin" -Xq -c "drop database if exists $check_db" >/dev/null 2>&1 || true
  [ -n "${unpack:-}" ] && rm -rf "$unpack"
}
trap cleanup EXIT
psql "$check_admin" -Xq -c "create database $check_db" >/dev/null
pg_restore --no-owner --exit-on-error --dbname "$server/$check_db" "$out/db.dump"
"$here/db-manifest.sh" "$server/$check_db" > "$out/restored-manifest.tsv"
if ! diff -u "$out/db-manifest.tsv" "$out/restored-manifest.tsv" > "$out/manifest.diff"; then
  if [ "${STRICT:-0}" = 1 ]; then
    echo "✗ la copia restaurada no coincide con la base de datos (ver $out/manifest.diff)" >&2
    exit 1
  fi
  echo "  aviso: la base cambió durante la copia (la API seguía en marcha); la copia es una instantánea coherente. Diferencias: $out/manifest.diff"
fi
rm -f "$out/restored-manifest.tsv"
[ -s "$out/manifest.diff" ] || rm -f "$out/manifest.diff"

if [ -f "$out/storage.tar" ]; then
  echo "→ comprobando: imágenes"
  unpack="$(mktemp -d)"
  tar -xf "$out/storage.tar" -C "$unpack"
  (cd "$unpack" && shasum -a 256 -c --quiet "$out/storage.sha256")
fi
(cd "$out" && shasum -a 256 -c --quiet SHA256SUMS)

tables=$(wc -l < "$out/db-manifest.tsv" | tr -d ' ')
rows=$(awk -F '\t' '{s += $2} END {print s + 0}' "$out/db-manifest.tsv")
files=$(wc -l < "$out/storage.sha256" | tr -d ' ')
size=$(du -sh "$out" | cut -f1)
echo "✓ copia verificada: $tables tablas, $rows filas, $files archivos, $size → $out"
