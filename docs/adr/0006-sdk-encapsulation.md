# ADR-0006: `@taimei-code/auth-client` は IdP の内部表現を一切露出しない

## Context

consumer app (taimei など) は、`packages/auth-client/` の SDK が持つ契約だけを通して taimei-auth と通信する。今の IdP は better-auth だが、将来は Go で自作した IdP などに差し替える可能性を残したい。SDK の interface に IdP の内部の形が漏れると、IdP を差し替える時に consumer のコードまで直すことになる。

## Decision

(2026-12-25 改訂 (#863): 前は cookie から token を取り出す helper と `SessionData` 型を SDK に置き、その形を狭く保つ決まりを書いていた。[ADR-0035](./0035-consumer-api-by-httpapi-and-named-entrypoint.md) でどちらも消えたので、今の契約の言葉で書き直した。決めたことは同じである)

1. **cookie の名前と session token は SDK に出さない**。consumer は受けた要求の `Cookie` header をそのまま consumer の API の `session` に渡し、答え (`SessionAnswer`) だけを読む。名前を知るのは **auth ホスト** だけである
2. **答えに IdP の内部表現を載せない**。session token、better-auth の型、cookie の名前は `SessionAnswer` にもほかの答えにも足さない。token は better-auth では中身の無い ID だが、自作の IdP では JWT になりうる。taimei-auth 自身のドメインの概念 (**現在の事業所**、role、メンバー) は載せてよい

## Why

SDK の interface は一度漏れた形を版を上げてしか消せない。最初から狭く作れば、IdP が token の形を変えても consumer は直さずに済む。

## Consequences

- consumer が「session token を直接見たい」と求めたら、必要な答えを consumer の API に足す。token は渡さない
- IdP を差し替える時に触るのは auth ホストの中だけで、SDK と consumer は変えない
