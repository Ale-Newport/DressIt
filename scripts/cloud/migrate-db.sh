#!/usr/bin/env bash
# Moves DressIt's database to Supabase Postgres (docs/cloud.md, "Migración").
#
#   SOURCE_DB_URL=postgres://localhost:5432/dressit \
#   TARGET_DB_URL='postgres://postgres:<password>@db.<project>.supabase.co:5432/postgres' \
#   scripts/cloud/migrate-db.sh
#
# 1. Refuses a target that already holds DressIt users (it never overwrites).
# 2. Creates the schema on the target with the API's own migrations (services/api/migrations).
# 3. Copies every row in ONE transaction (all or nothing), foreign keys checked by the source already
#    (session_replication_role = replica, as Supabase's own restore guide does).
# 4. Compares every table, row by row, between source and target (db-manifest.sh).
# Run with the API stopped (the cutover in docs/cloud.md), after scripts/cloud/backup.sh.
#
# TARGET_DB_URL must be the direct connection (port 5432) as `postgres`; the dump file is deleted at the end.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
src="${SOURCE_DB_URL:-postgres://localhost:5432/dressit}"
dst="${TARGET_DB_URL:?TARGET_DB_URL: direct connection to the Supabase database as postgres}"
verify="${TARGET_VERIFY_URL:-$dst}"

work="$(mktemp -d)"
chmod 700 "$work"
trap 'rm -rf "$work"' EXIT

echo "→ comprobando el destino"
if ! has_users=$(psql "$dst" -XtAc "select to_regclass('public.users') is not null"); then
  echo "✗ no se puede conectar al destino" >&2
  exit 1
fi
existing=0
# users forces row-level security even for its owner: lifted inside a transaction that is rolled back.
[ "$has_users" = t ] && existing=$(psql "$dst" -XtA -v ON_ERROR_STOP=1 -c "begin" -c "alter table public.users no force row level security" -c "select count(*) from public.users" -c "rollback" | grep -E '^[0-9]+$' || echo "?")
if [ "$existing" != 0 ]; then
  echo "✗ el destino ya tiene $existing usuarios de DressIt: no se sobrescribe nada" >&2
  exit 1
fi

echo "→ esquema (migraciones de la API)"
(cd "$repo/services/api" && DATABASE_ADMIN_URL="$dst" node src/db/migrate.ts)

echo "→ datos"
pg_dump --data-only --no-owner --no-privileges --schema public --exclude-table public.schema_migrations --file "$work/data.sql" "$src"
# Tables that force row-level security apply it to their owner too: off while loading, back on in the same transaction.
cat > "$work/before.sql" <<'SQL'
set session_replication_role = replica;
create temporary table _forced on commit drop as
  select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r' and c.relforcerowsecurity;
do $$ declare t text; begin
  for t in select relname from _forced loop execute format('alter table public.%I no force row level security', t); end loop;
end $$;
SQL
cat > "$work/after.sql" <<'SQL'
do $$ declare t text; begin
  for t in select relname from _forced loop execute format('alter table public.%I force row level security', t); end loop;
end $$;
set session_replication_role = origin;
SQL
psql "$dst" -X -q --single-transaction -v ON_ERROR_STOP=1 -f "$work/before.sql" -f "$work/data.sql" -f "$work/after.sql" >/dev/null

echo "→ verificando fila a fila"
tables=()
while IFS= read -r t; do tables+=("$t"); done < <(psql "$src" -XtAc "select tablename from pg_tables where schemaname = 'public' and tablename <> 'schema_migrations' order by 1")
"$here/db-manifest.sh" "$src" "${tables[@]}" > "$work/source.tsv"
"$here/db-manifest.sh" "$verify" "${tables[@]}" > "$work/target.tsv"
if ! diff -u "$work/source.tsv" "$work/target.tsv"; then
  echo "✗ el destino no coincide con el origen (diferencias arriba)" >&2
  exit 1
fi
forced=$(psql "$verify" -XtAc "select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relforcerowsecurity")
rows=$(awk -F '\t' '{s += $2} END {print s + 0}' "$work/source.tsv")
echo "✓ ${#tables[@]} tablas y $rows filas idénticas en el destino; $forced tablas con RLS forzada"
