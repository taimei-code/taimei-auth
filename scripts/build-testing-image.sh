#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

for image in $(sed -n 's/^FROM //p' testing/Dockerfile) "$(sed -n 's/^ *image: \(postgres:.*\)/\1/p' packages/auth-client-non-production/compose.template.yml)"; do
  docker pull -q "$image" &
done
bun run build:packages
bun run build:testing-server
wait
docker build -q -f testing/Dockerfile -t taimei-auth-testing packages/auth-client-non-production/server
