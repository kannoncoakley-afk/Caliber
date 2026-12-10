#!/usr/bin/env bash
# Spins up a throwaway Postgres, applies the migration with a Supabase auth shim, runs the RLS tests.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
bin="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)"
dir="$(mktemp -d)"
port=55432
if [ "$(id -u)" = "0" ]; then run() { su postgres -s /bin/bash -c "$*"; }; chown postgres "$dir"; else run() { bash -c "$*"; }; fi
trap 'run "\"$bin/pg_ctl\" -D \"$dir\" -m immediate stop" >/dev/null 2>&1 || true; rm -rf "$dir"' EXIT
run "'$bin/initdb' -D '$dir' -A trust -U postgres >/dev/null"
run "'$bin/pg_ctl' -D '$dir' -o '-p $port -k /tmp' -l '$dir/log' start >/dev/null"
psql_() { psql -h /tmp -p $port -U postgres -v ON_ERROR_STOP=1 -q "$@"; }
psql_ -f "$here/local_shim.sql"
for m in "$here"/../migrations/*.sql; do psql_ -f "$m"; done
psql_ -f "$here/grants.sql"
for t in "$here"/test_*.sql; do echo "== $(basename "$t")"; psql_ -f "$t"; done
# Running an update a second time stops at its first step with a plain message.
for m in 0005_demo_stores 0006_bound_book 0007_import; do
  if out=$(psql_ -f "$here/../migrations/$m.sql" 2>&1); then echo "running $m twice should have stopped"; exit 1; fi
  grep -q "is already in this database" <<<"$out" || { echo "running $m twice gave: $out"; exit 1; }
done
echo "UPDATES RUN TWICE STOP WITH A PLAIN MESSAGE"
