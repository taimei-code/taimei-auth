#!/usr/bin/env bash
set -euo pipefail
port=$1; bin=$(ls -d /usr/lib/postgresql/*/bin | tail -1); data=/dev/shm/pg-$port
"$bin/initdb" -D "$data" -U postgres -A trust --no-sync >/dev/null
"$bin/pg_ctl" -D "$data" -w -l "/tmp/pg-$port.log" -o "-p $port -k /tmp -c fsync=off -c synchronous_commit=off -c full_page_writes=off -c max_connections=400" start >/dev/null
