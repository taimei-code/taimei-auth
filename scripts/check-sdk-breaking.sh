#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

base_ref="${1:?usage: check-sdk-breaking.sh <base ref, e.g. origin/main>}"
package_json=packages/auth-client/package.json

major_of() {
  node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).version.split(".")[0]))'
}

FOUND_BREAKING=100

cannot_judge_hint="SDK の major を上げても通らない。理由は直前の行にある"

join_labels() {
  local joined
  joined=$(printf "%s$1" "${@:2}")
  echo "${joined%"$1"}"
}

labels=()
broken=()
run_check() {
  local label=$1 hint=$2 status=0
  shift 2
  labels+=("$label")
  "$@" || status=$?
  if (( status == FOUND_BREAKING )); then
    broken+=("$label")
  elif (( status != 0 )); then
    echo "::error::$label の検査が判定できなかった (exit $status)。$hint" >&2
    exit "$status"
  fi
}

run_check "proto" "設定か $base_ref を確かめる" \
  bunx @bufbuild/buf breaking --against ".git#ref=$base_ref"
run_check "consumer の API 契約" "$cannot_judge_hint" \
  bun packages/auth-client/checks/consumer-api-breaking.ts "$base_ref"
run_check "SDK の export" "$cannot_judge_hint" \
  bun packages/auth-client/checks/export-surface-breaking.ts "$base_ref"

if (( ${#broken[@]} == 0 )); then
  echo "$(join_labels "、" "${labels[@]}"): 破壊的変更なし"
  exit 0
fi

broken_label=$(join_labels " と " "${broken[@]}")

base_major=$(git show "$base_ref:$package_json" | major_of)
head_major=$(major_of < "$package_json")

if (( head_major > base_major )); then
  echo "::notice::破壊的変更がある ($broken_label)。SDK の major が $base_major から $head_major に上がっている"
  exit 0
fi

echo "::error::破壊的変更がある ($broken_label)。SDK の major を上げる ($package_json の version、$base_ref は major $base_major)" >&2
exit 1
