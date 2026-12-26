#!/usr/bin/env bash
export TAIMEI_AUTH_TREE_WITH_FRESH_SDK=$PWD; bin=$(ls -d /usr/lib/postgresql/*/bin | tail -1); pids=()
for i in 1 2 3 4; do "$bin/createdb" -h 127.0.0.1 -U postgres -T auth "w$i"; done
for i in 1 2 3 4; do DATABASE_URL=postgres://postgres:password@127.0.0.1:5432/w$i bun test --shard=$i/4 >"/tmp/s$i.log" 2>&1 & pids+=($!); done
rc=0; for p in "${pids[@]}"; do wait "$p" || rc=1; done
for i in 1 2 3 4; do grep -E '^Ran |^\(fail\)' "/tmp/s$i.log"; done; exit "$rc"
