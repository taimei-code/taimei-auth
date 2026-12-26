#!/usr/bin/env bash
set -euo pipefail

port=5432
data=/dev/shm/taimei-auth-postgres

if [[ -z "${CI:-}" ]]; then
  exec docker compose up -d --wait auth-postgres
fi

bin=$(dirname "$(find /usr/lib/postgresql -name initdb | sort -V | tail -1)")
"$bin/initdb" -D "$data" -U postgres -A trust -E UTF8 --locale=C.UTF-8 --no-sync >/dev/null
"$bin/pg_ctl" -D "$data" -l "$data/server.log" -w \
  -o "-p $port -k /tmp -c fsync=off -c synchronous_commit=off -c full_page_writes=off" start >/dev/null
"$bin/createdb" -h 127.0.0.1 -p "$port" -U postgres auth
