#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

base=$(sed -n 's/^FROM //p' testing/Dockerfile)
database=$(sed -n 's/^ *image: \(postgres:.*\)/\1/p' packages/auth-client-non-production/compose.template.yml)
docker pull -q "$base" &
docker pull -q "$database"
wait $!
