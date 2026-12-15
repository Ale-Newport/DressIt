#!/usr/bin/env bash
# Prints one line per table of the public schema: name, row count and a hash of every row's content
# (order-independent), so two databases can be compared after a backup restore or a migration.
#
#   scripts/cloud/db-manifest.sh <database-url> [table ...]
#
# The URL must be allowed to read every row (a superuser locally, `dressit_owner` on Neon): rows hidden by
# row-level security would make two equal databases look different.
set -euo pipefail
url="${1:?usage: db-manifest.sh <database-url> [table ...]}"
shift
# Same text for the same values on any server: UTC, ISO dates, exact floats.
export PGOPTIONS="-c timezone=UTC -c datestyle=ISO,YMD -c extra_float_digits=3 -c intervalstyle=postgres -c row_security=off"
if [ $# -gt 0 ]; then
  tables=("$@")
else
  tables=()
  while IFS= read -r t; do tables+=("$t"); done < <(psql "$url" -XtAc "select tablename from pg_tables where schemaname = 'public' order by 1")
fi
for t in "${tables[@]}"; do
  psql "$url" -XtA -F $'\t' -c "select '$t', count(*), coalesce(md5(string_agg(h, '' order by h)), '-') from (select md5(x::text) as h from public.\"$t\" x) s"
done
