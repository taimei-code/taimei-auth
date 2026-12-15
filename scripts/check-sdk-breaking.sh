#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

base_ref="${1:?usage: check-sdk-breaking.sh <base ref, e.g. origin/main>}"
package_json=packages/auth-client/package.json

major_of() {
  node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).version.split(".")[0]))'
}

FOUND_BREAKING=100

buf_status=0
bunx @bufbuild/buf breaking --against ".git#ref=$base_ref" || buf_status=$?
if (( buf_status != 0 && buf_status != FOUND_BREAKING )); then
  echo "::error::buf breaking が判定の前に失敗した (exit $buf_status)。設定か $base_ref を確かめる" >&2
  exit "$buf_status"
fi

contract_status=0
bun packages/auth-client/checks/consumer-api-breaking.ts "$base_ref" || contract_status=$?
if (( contract_status != 0 && contract_status != FOUND_BREAKING )); then
  echo "::error::consumer の API 契約の検査が判定できなかった (exit $contract_status)。SDK の major を上げても通らない。理由は直前の行にある" >&2
  exit "$contract_status"
fi

if (( buf_status == 0 && contract_status == 0 )); then
  echo "buf breaking と consumer の API 契約: 破壊的変更なし"
  exit 0
fi

broken=()
(( buf_status == FOUND_BREAKING )) && broken+=("proto")
(( contract_status == FOUND_BREAKING )) && broken+=("consumer の API 契約")
broken_label=$(printf '%s と ' "${broken[@]}")
broken_label=${broken_label% と }

base_major=$(git show "$base_ref:$package_json" | major_of)
head_major=$(major_of < "$package_json")

if (( head_major > base_major )); then
  echo "::notice::破壊的変更がある ($broken_label)。SDK の major が $base_major から $head_major に上がっている"
  exit 0
fi

echo "::error::破壊的変更がある ($broken_label)。SDK の major を上げる ($package_json の version、$base_ref は major $base_major)" >&2
exit 1
