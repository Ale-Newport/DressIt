#!/usr/bin/env bash
# Runs bench variants one after another on the GPU: queue.sh <variant>[:id,id,...] ...
cd "$(dirname "$0")/../../api" || exit 1
R=../../bench-data/alta29/runs
for spec in "$@"; do
  v=${spec%%:*}; ids=""; [ "$spec" != "$v" ] && ids=$(echo "${spec#*:}" | tr ',' ' ')
  node --env-file=../../.env scripts/bench-variants.ts ../imagegen/bench/variants/$v.json $ids < /dev/null > $R/$v.log 2>&1
  echo "$(date +%H:%M) $(tail -1 $R/$v.log)"
done
