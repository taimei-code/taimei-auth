# ADR-0025: web の domain の境界を TypeScript の project references で型にする

## Status

Accepted (2026-11-09)。判断主体は maintainer。実装は taimei-code/taimei-auth#403 (親 #381)。[ADR-0015](./0015-web-domain-first-directory-structure.md) の「ドメイン間 import はファイルパス単位の allowlist で検査する」を置き換える。

## Context

ADR-0015 は web の domain をまたぐ import を、import する domain と相手の file の組の allowlist で検査していた。検査は source を走査する test だったので、違反は `bun test` を流すまで分からなかった。#403 ではこの規則を型にする (違反を書くと typecheck が落ちる) ことにした。

TypeScript の project references で確かめた振る舞いは次のとおりである (TypeScript 7.0.2)。

- 参照していない project の file を import すると TS6307 で落ちる
- 参照は推移的に通る。A が B を参照し、B が C を参照すると、A は C の file を import できる
- 参照の循環は `tsc -b` で TS6202 になる
- 参照される project は emit を止められない (`noEmit` は TS6310)
- domain の dir に `tsconfig.json` を置くと、bun の module の解決が変わり、`bun test` が落ちる
- 出力の cache が残っていると、`tsc -b` は参照先の project の `files` から外した file の import を検査しない。外した file の宣言が出力に残り、参照する側の project は、参照先の宣言が変わっていないと見て検査を飛ばす。`--force` を付けると TS6307 で落ちる (2026-12-07 に TypeScript 7.0.2+effect-tsgo.0.73.2 で確かめた)

## Decision

1. web の domain ごとに、domain の直下 (`web/domain-projects/<domain>.json`) と、page と test (`<domain>.pages.json`) の 2 つの project を置く。`shared`・`app`・web が使う `@core` の file (`core.json`) は 1 つずつにする。手で書くのは `base.json` と `core.json` だけで、残りは `scripts/web-domain-projects.ts` の依存の表から `bun run typecheck` が作り、git の対象から外す (2026-12-25 改訂: 前は 20 本を手で書いた。#863)。`index.json` が全体を束ね、root の `tsconfig.check.json` がそれを repo のほかの project と一緒に参照する。`bun run typecheck` は `tsc -b tsconfig.check.json --force` の 1 回で、全部を毎回検査し直す (2026-12-07 改訂: 前は `--force` を付けなかった。2026-12-26 改訂: 前は project ごとに `tsc` を起動した。#947)。`app` は、直下の file (`app.json`)、2 つの application (`app.auth.json`・`app.account.json`)、test (`app.tests.json`) の 4 つに分ける。2 つの application は互いを参照しない (2026-12-24 改訂: 前は 1 つだった。もう一方の application の route へ、document を読み直さずに移る code が型を通っていた。#801)
2. domain をまたぐ import は、その domain の project の `references` から (推移的に) 届く domain だけに許す。粒度は domain であり、相手の file までは絞らない
3. page の project を参照するのは `app` と、同じ domain の page と test の project だけである。`shared` は `core` のほかを参照しない
4. 規則「domain の import は循環しない」は「domain の project の参照は循環しない」と読む。page から直下への参照は module の循環を作らないので、page を含めた domain の単位の循環は見ない
5. 設定は `tsconfig.json` の名前にせず `web/domain-projects/` に集め、`tsc -b` だけが読む。`web/tsconfig.json` (Effect の language service の診断を含む型検査、lint、エディタが読む) は変えない。宣言の出力は `node_modules/.cache/web-domain-projects/` に出す

## Considered Options

| 案 | 選ばなかった理由 |
|---|---|
| 今の file の粒度の allowlist を test で続ける | 違反が型で落ちない |
| domain ごとに公開の project を分け、相手の file を絞る | 公開する file が同じ domain の file を import すると、その file も公開の側に入るか参照で通るので、絞れるのは auth の 2 file と account の 3 file だけだった。domain ごとに project が 1 つ増え、同じ file の一覧を 2 つの設定に書く |
| domain の dir に `tsconfig.json` を置く | `bun test` の解決が変わって落ちる。vite・lint・エディタも最寄りの `tsconfig.json` を読む |
| domain ごとに 1 つの project (page を分けない) | 参照した domain の page も import できるので、「他の domain の page は app だけ」を型で守れない |

## Consequences

- 参照から届く domain の file なら、どの file でも import できる (例: account から `mfa/copy-result.ts`)。ADR-0015 より緩い
- domain の依存を足すときは、`scripts/web-domain-projects.ts` の表に足す。足さずに import すると TS6307 になる
- 参照される project は宣言 (`.d.ts`) を出すので、export の推論された型が宣言に書けない時 (TS2742 など) は、`web/tsconfig.json` の検査が通っても domain の project の検査だけが落ちる。export に型の注記を書いて直す
- web が使う `@core` の module が新しい file を import すると、`core.json` の `files` に足すまで TS6307 になる
- tsc が Context に書いた cache の振る舞いを直すと `src/__tests__/web-domain-structure.test.ts` の「tsc -b は、出力の cache が残っていると…」の test が落ちる。その時は Decision 1 の `--force` とこの test を外せる (2026-12-07 改訂)
- 型検査の CPU 時間は `tsc` の検査器の数で増える。`--checkers 1 --builders 4` にすると、project ごとに `tsc` を起動した時の約 25.5 秒が約 15.6 秒になる (2026-12-26 に手元で 3 回ずつ測った値の中央)
- 依存の表が、禁じた向きの import を許していないことは、`src/__tests__/domain-boundaries.test.ts` が確かめる。project の `references` をたどり、届く project の file の一覧に相手の file が無いことを見る。一覧に無い file の import を `bun run typecheck` が TS6307 で落とすことは、`src/__tests__/web-domain-structure.test.ts` が小さい project で確かめる (2026-12-26 改訂: 前は境界ごとに `tsc -b` を起動した。#950)
- 型で守るようになった検査は `src/__tests__/web-domain-structure.test.ts` から消した。barrel・`lib`/`components`・`pages` の置き場・`@core` の specifier と同じ path の file を web に置かないこと・`web/src` 直下の file の検査は残る
