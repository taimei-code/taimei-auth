#!/usr/bin/env bash
set -euo pipefail

url="${DATABASE_URL:-postgres://postgres:password@127.0.0.1:5435/auth}"
[[ "$url" =~ @([^:/]+):([0-9]+)/ ]] || { echo "DATABASE_URL から host と port を読めない" >&2; exit 1; }
host="${BASH_REMATCH[1]}"
port="${BASH_REMATCH[2]}"

answers() { (exec 3<>"/dev/tcp/$host/$port") 2>/dev/null; }

if answers; then exit 0; fi
initdb=$({ find /usr/lib/postgresql -name initdb 2>/dev/null || true; } | sort -V | tail -1)
if [[ -z "${CI:-}" || -z "$initdb" ]]; then exec docker compose up -d --wait auth-postgres; fi

data=/dev/shm/taimei-auth-postgres
bin=$(dirname "$initdb")
"$bin/initdb" -D "$data" -U postgres -A trust -E UTF8 --locale=C.UTF-8 --no-sync >/dev/null
"$bin/pg_ctl" -D "$data" -l "$data/server.log" -w \
  -o "-p $port -k /tmp -c fsync=off -c synchronous_commit=off -c full_page_writes=off" start >/dev/null
"$bin/createdb" -h 127.0.0.1 -p "$port" -U postgres auth
