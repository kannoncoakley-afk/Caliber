#!/usr/bin/env bash
# Spins up a throwaway Postgres, applies the migration with a Supabase auth shim, runs the RLS tests.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
bin="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)"
dir="$(mktemp -d)"
port=55432
trap '"$bin/pg_ctl" -D "$dir" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$dir"' EXIT
if [ "$(id -u)" = "0" ]; then run() { su postgres -s /bin/bash -c "$*"; }; chown postgres "$dir"; else run() { bash -c "$*"; }; fi
run "'$bin/initdb' -D '$dir' -A trust -U postgres >/dev/null"
run "'$bin/pg_ctl' -D '$dir' -o '-p $port -k /tmp' -l '$dir/log' start >/dev/null"
psql_() { psql -h /tmp -p $port -U postgres -v ON_ERROR_STOP=1 -q "$@"; }
psql_ -f "$here/local_shim.sql"
psql_ -f "$here/../migrations/0001_init.sql"
psql_ -f "$here/grants.sql"
psql_ -f "$here/rls_test.sql"
