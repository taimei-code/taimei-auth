#!/usr/bin/env bash
set -euo pipefail
docker run -d --name pg --tmpfs /var/lib/postgresql/data:rw,size=2g -e POSTGRES_DB=auth -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD=password -p "127.0.0.1:$1:5432" postgres:16.8-alpine3.21 -c fsync=off -c synchronous_commit=off -c full_page_writes=off -c max_connections=400 >/dev/null
for _ in $(seq 200); do docker exec pg pg_isready -q -h 127.0.0.1 -U postgres -d auth && exit 0; sleep 0.1; done; exit 1
