#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

bun run build:packages
bun run build:web:non-production
bash scripts/bundle-staging.sh
