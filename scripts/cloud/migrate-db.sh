#!/usr/bin/env bash
# Moves DressIt's database to Neon Postgres (docs/neon.md). Works against any Postgres where the target role owns
# the tables; it needs no superuser (Neon gives none).
#
#   SOURCE_DB_URL=postgres://localhost:5432/dressit \
#   TARGET_DB_URL="$(security find-generic-password -s dressit-staging -a neon-db-owner -w)" \
#   scripts/cloud/migrate-db.sh
#
# 1. Refuses a target that already holds DressIt users (it never overwrites).
# 2. Creates the schema on the target with the API's own migrations (services/api/migrations).
# 3. Copies every row in ONE transaction (all or nothing). Foreign keys are dropped while loading (garments and
#    garment_images point at each other, and only a superuser can defer the system triggers) and created again
#    at the end of the same transaction, which checks every row against them. User triggers (updated_at,
#    search text) are off while loading so every value arrives exactly as in the source.
# 4. Compares every table, row by row, between source and target (db-manifest.sh).
# Run with the API stopped (the cutover in docs/cloud.md), after scripts/cloud/backup.sh.
#
# TARGET_DB_URL: direct (not pooled) connection as the tables' owner (dressit_owner on Neon); the dump file is deleted at the end.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
src="${SOURCE_DB_URL:-postgres://localhost:5432/dressit}"
dst="${TARGET_DB_URL:?TARGET_DB_URL: direct connection to the target database as the tables owner}"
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
pg_dump --data-only --no-owner --no-privileges --schema public --exclude-table public.schema_migrations --exclude-table public.password_reset_codes --file "$work/data.sql" "$src"
# Tables that force row-level security apply it to their owner too: off while loading, back on in the same transaction.
cat > "$work/before.sql" <<'SQL'
create temporary table _fks on commit drop as
  select format('%I.%I', n.nspname, t.relname) as tbl, c.conname, pg_get_constraintdef(c.oid) as def
  from pg_constraint c join pg_namespace n on n.oid = c.connamespace join pg_class t on t.oid = c.conrelid where n.nspname = 'public' and c.contype = 'f';
do $$ declare r record; begin
  for r in select * from _fks loop execute format('alter table %s drop constraint %I', r.tbl, r.conname); end loop;
end $$;
create temporary table _forced on commit drop as
  select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r' and c.relforcerowsecurity;
do $$ declare t text; begin
  for t in select relname from _forced loop execute format('alter table public.%I no force row level security', t); end loop;
  for t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' loop
    execute format('alter table public.%I disable trigger user', t);
  end loop;
end $$;
SQL
cat > "$work/after.sql" <<'SQL'
-- pg_dump's data file empties search_path; the saved definitions name tables as the schema does (public).
select pg_catalog.set_config('search_path', 'public', true);
do $$ declare r record; begin
  for r in select * from _fks loop execute format('alter table %s add constraint %I %s', r.tbl, r.conname, r.def); end loop;
end $$;
do $$ declare t text; begin
  for t in select relname from _forced loop execute format('alter table public.%I force row level security', t); end loop;
  for t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' loop
    execute format('alter table public.%I enable trigger user', t);
  end loop;
end $$;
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
