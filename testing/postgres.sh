#!/usr/bin/env bash
set -euo pipefail

url="${DATABASE_URL:-postgres://postgres:password@127.0.0.1:5435/auth}"
port=$(bun -e 'console.log(new URL(process.argv[1]).port || 5432)' "$url")

answers() {
  bun -e '
    import { connect } from "node:net";
    const host = new URL(process.argv[1]).hostname.replace(/^\[|\]$/g, "");
    connect(Number(process.argv[2]), host)
      .on("connect", () => process.exit(0))
      .on("error", () => process.exit(1));
  ' "$url" "$port"
}

if answers; then exit 0; fi
initdb=$({ find /usr/lib/postgresql -name initdb 2>/dev/null || true; } | sort -V | tail -1)
if [[ -z "${CI:-}" || -z "$initdb" ]]; then
  docker compose up -d --wait auth-postgres
  answers || { echo "auth-postgres を起動したが、DATABASE_URL の server (port $port) は答えない" >&2; exit 1; }
  exit 0
fi

data=/dev/shm/taimei-auth-postgres
bin=$(dirname "$initdb")
"$bin/initdb" -D "$data" -U postgres -A trust -E UTF8 --locale=C.UTF-8 --no-sync >/dev/null
"$bin/pg_ctl" -D "$data" -l "$data/server.log" -w \
  -o "-p $port -k /tmp -c fsync=off -c synchronous_commit=off -c full_page_writes=off" start >/dev/null
"$bin/createdb" -h 127.0.0.1 -p "$port" -U postgres auth
