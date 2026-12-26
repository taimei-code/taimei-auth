#!/usr/bin/env bash
t() { bash .poc/timed.sh "$@"; }
t "wrangler types" bun run types >/tmp/o1; grep POC-TIME /tmp/o1
t "web-domain-projects" bun scripts/web-domain-projects.ts
t "build:packages" bun run build:packages
tsc=$(node_modules/.bin/effect-tsgo get-exe-path)
for p in tsconfig.json testing/tsconfig.json web/tsconfig.json packages/auth-client/tsconfig.json packages/auth-client/checks/tsconfig.json; do t "tsc $p" "$tsc" --noEmit -p "$p"; done
t "tsc -b web domains --force" bash scripts/typecheck-web-domain-projects.sh "$tsc" web/domain-projects/index.json
t "oxlint type-aware" node_modules/.bin/oxlint --type-aware --disable-nested-config --deny-warnings --report-unused-disable-directives
t "oxlint without type-aware" node_modules/.bin/oxlint --disable-nested-config --deny-warnings
t "biome format" node_modules/.bin/biome format
t "fallow dead-code" node_modules/.bin/fallow dead-code >/dev/null
rm -f tsconfig.tsbuildinfo
s=$(date +%s%N); pids=(); for p in tsconfig.json testing/tsconfig.json web/tsconfig.json; do "$tsc" --noEmit -p "$p" & pids+=($!); done; bash scripts/typecheck-web-domain-projects.sh "$tsc" web/domain-projects/index.json & pids+=($!); for p in "${pids[@]}"; do wait "$p" || echo "failed $p"; done
echo "POC-TIME $(awk "BEGIN{printf \"%.2f\", ($(date +%s%N)-$s)/1e9}")	4 typechecks in parallel"
