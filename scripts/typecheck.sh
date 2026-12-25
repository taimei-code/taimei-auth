#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

bun run types
bun scripts/web-domain-projects.ts
bun run build:packages

# get-exe-path は非対応の TypeScript の版のエラーも stdout に出す
tsc=$(node_modules/.bin/effect-tsgo get-exe-path) || { echo "$tsc" >&2; exit 1; }
failed=0
for project in tsconfig.json testing/tsconfig.json web/tsconfig.json packages/auth-client/tsconfig.json packages/auth-client/checks/tsconfig.json; do
  "$tsc" --noEmit -p "$project" || failed=1
done
bash scripts/typecheck-web-domain-projects.sh "$tsc" web/domain-projects/index.json || failed=1
exit "$failed"
