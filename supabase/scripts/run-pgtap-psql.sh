#!/usr/bin/env bash
set -euo pipefail

# Apply all migrations via psql and run pgTAP via pg_prove -j N against a raw supabase/postgres DB.
# Usage: bash supabase/scripts/run-pgtap-psql.sh <db-url> [jobs] [shard-index/shard-count]
DB_URL="${1:?Usage: run-pgtap-psql.sh <db-url> [jobs] [shard/count]}"
JOBS="${2:-4}"
SHARD="${3:-}"

t0=$(date +%s)
for i in $(seq 1 30); do
  if psql "$DB_URL" -v ON_ERROR_STOP=1 -c "select 1" >/dev/null 2>&1; then
    break
  fi
  sleep 0.5
done
psql "$DB_URL" -v ON_ERROR_STOP=1 -c "select 1" >/dev/null

# Ensure extensions, roles, and auto_expose_new_tables=false defaults exist.
psql "$DB_URL" -v ON_ERROR_STOP=1 -q -f supabase/scripts/bootstrap-pg.sql

# Apply all migrations in sorted order in a single pipelined psql session with ON_ERROR_STOP.
node supabase/scripts/strip-migration-bom.mjs
{
  echo "\\set ON_ERROR_STOP on"
  echo "SET client_min_messages = warning;"
  for f in $(find supabase/migrations -maxdepth 1 -type f -name '*.sql' | sort); do
    echo "\\echo 'Applying $(basename "$f")'"
    cat "$f"
    echo ""
  done
} | psql "$DB_URL" -v ON_ERROR_STOP=1 -q >/dev/null
echo "timing: psql bootstrap+migrations=$(( $(date +%s) - t0 ))s"

# Select tests (optionally sharded by balanced recorded file weights).
mapfile -d '' all_tests < <(find supabase/tests -type f -name '*.test.sql' -print0 | sort -z)
test "${#all_tests[@]}" -gt 0

if [ -n "$SHARD" ]; then
  mapfile -t tests < <(node supabase/scripts/select-pgtap-shard.mjs "$SHARD" "${all_tests[@]}")
else
  tests=("${all_tests[@]}")
fi
test "${#tests[@]}" -gt 0
echo "Running ${#tests[@]} of ${#all_tests[@]} pgTAP test files (jobs=$JOBS, shard=${SHARD:-all})"

t1=$(date +%s)
if command -v pg_prove >/dev/null 2>&1; then
  pg_prove -j "$JOBS" -d "$DB_URL" "${tests[@]}"
else
  echo "::warning::pg_prove not installed; running via parallel psql fallback"
  printf '%s\0' "${tests[@]}" | xargs -0 -P "$JOBS" -I{} psql "$DB_URL" -v ON_ERROR_STOP=1 -q -f {}
fi
echo "timing: pgTAP=$(( $(date +%s) - t1 ))s"
