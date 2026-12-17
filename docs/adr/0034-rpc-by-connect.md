# ADR-0034: consumer 向けの RPC を Connect で提供し、契約を `.proto` に置く

## Status

Accepted (2026-03-21)。判断主体は maintainer。導入は commit `eb7e524e4` と `96d00d497`。判断の理由は残っていなかったので、2026-12-09 に maintainer に確かめて書き起こした。[ADR-0001](./0001-rpc-proxy-content-length.md)・[ADR-0011](./0011-cloudflare-workers-migration.md)・[ADR-0028](./0028-sdk-public-interface.md) の前提である。

(2026-12-10 追記) この ADR は [ADR-0035](./0035-consumer-api-by-httpapi-and-named-entrypoint.md) が置き換えた。移行の間はこの ADR の Connect と `/rpc` が動き続ける (ADR-0035 の Status)。

(2026-12-17 追記) Connect と `/rpc` は #698 で、`.proto` と生成したコードは #700 で消した。

## Context

consumer のバックエンドは、taimei-auth に session の検証や user の取得を問い合わせる。consumer は TypeScript とは限らない。SDK (`@taimei-code/auth-client`) は TypeScript だけで提供する。

## Decision

1. consumer 向けの RPC (`AuthService`・`UserService`・`CompanyService`) を Connect で提供する。契約は `proto/auth/v1/auth.proto` に置き、buf でコードを生成する
2. Connect の RPC は、画面や HTTP API と同じ HTTP の server に載せる。path は `AUTH_RPC_PATH` (`/rpc`) の下である。RPC のためにポートを足さない
3. TypeScript 以外の consumer には SDK を提供しない。consumer は次のどちらかで呼ぶ
   - `auth.proto` にその言語の Connect の plugin をかけ、型付きの client を生成する。taimei-auth 側の変更は要らない
   - 素の HTTP と JSON で呼ぶ。例: `POST /rpc/auth.v1.AuthService/VerifySession` に `Content-Type: application/json` で送る
4. 言語に依存しないのは、契約 (`.proto`) と生成したコードまでである。SDK の cookie・guard・URL builder (`packages/auth-client/src/`) は TypeScript だけにあり、ほかの言語の consumer は自分で書く

## Considered Options

| 案 | 選ばなかった理由 |
|---|---|
| gRPC | HTTP/2 を要し、Hono の HTTP の server とは別に server とポートを立てることになる。browser からは直接呼べず、gRPC-Web の proxy が要る。`.proto` から各言語の client を生成できる点は Connect と同じで、差にならない |
| tRPC | 契約が server の TypeScript の型の中にしかない。TypeScript 以外の言語では型付きの client を生成できず、request と response の形を手で合わせることになる。URL と JSON の形は tRPC 独自で、ほかの言語の公式の client も無い。型を共有するには SDK が server の router の型を import することになり、ADR-0028 の Decision 1 と相容れない。互換性の壊れを `buf breaking` のように機械で検出できない |

## Consequences

- RPC の形を変える時は `auth.proto` を変え、`bun run generate` で `src/gen/` と `packages/auth-client/src/gen/` を作り直す。互換性は CI が確かめる。CI は `scripts/check-sdk-breaking.sh` で `buf breaking` を走らせ、壊れていて SDK の major が上がっていなければ落ちる。壊れた変更は SDK の CHANGELOG に書く
- Bun で動かしていた頃は、Connect を内部ポート (`RPC_INTERNAL_PORT`) で立て、Hono から proxy していた (ADR-0001)。Decision 2 の形になったのは、Workers に移り、Connect を fetch handler として Hono に載せてからである (ADR-0011)
- TypeScript 以外の consumer が増えたら、SDK の手書きの部分 (Decision 4) をその言語で書くかどうかを、その時に決める
