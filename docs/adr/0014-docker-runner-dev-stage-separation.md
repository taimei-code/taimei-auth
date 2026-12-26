# ADR-0014: root の Dockerfile は開発環境だけに使い、stage を分けない (当初は runner と dev に分け、既定 target を dev にした)

## Status

Accepted (2026-08-09)。`chore/prod-deps-separation` ブランチで実装した。

[ADR-0019](./0019-ttl-store-durable-objects.md) (2026-09-20) が runner stage と prod-deps stage を撤去した。
この ADR のうち撤回されたのはその 2 つの stage に関する部分 (prod-deps への分岐、runner を compose で常時使う項、
runner に無い dev ツールのための stage 選択) だけで、以下の本文は撤回後の形に書き換えてある。
Decision 1 の依存分類は「本番 runtime の契約」ではなくなり、「server コードが import してよい package を保つための衛生」
として残る (理由は ADR-0019 の Decision「runner stage を撤去」と Consequences に書いた)。
Context は当時の実測として残す。

[ADR-0020](./0020-consumer-testing-environment.md) (2026-10-19) で、consumer は試験用の image を Dockerfile から build せず、publish の workflow が出した image を pull する形に変える (同 ADR の Decision 2)。
これにより Context の「taimei 側の e2e はこの Dockerfile を build し」と、当初の Decision 3 (既定 target を dev にする) の理由だった、consumer の build との cross-repo 契約は前提ではなくなる。
位置契約 (既定 target は dev) は、この時点では残した。

(2026-12-26 追記 (#961)) 試験用の image を配るのをやめたので ([ADR-0020](./0020-consumer-testing-environment.md) の Decision 10)、root の `Dockerfile` は taimei-auth の開発環境だけの物になった。
stage を分けず、位置契約とその検査 (CI の docker job での build、`scripts/docker-smoke.sh`) を消した。以下の Decision と Consequences は、その後の形に書き換えてある。

## Context

PR #136 の /code-review で「`qrcode` を devDependencies へ移す」という提案が出た。しかし当時の Dockerfile は
runner へ node_modules を丸ごと COPY しており (`--production` での install をしていない)、package を移すだけでは
image から何も消えないため見送った。根本には 2 つの問題があった。

- `dependencies` セクションが「本番 runtime の契約」として不正確だった。web bundle にしか使われない
  package が 13 件混在しており、advisory 対応 (ADR-0009 の minimumReleaseAge 運用) のたびに
  「この依存はサーバで動くのか」を調べ直していた
- runner image が devDependencies を丸ごと含み、node_modules が 874MB、image が 1.03GB あった

前提として、この Docker image を使うのはローカルの compose と taimei 側の e2e
(`../taimei/docker-compose.e2e.yml`) の 2 つだけである。本番は wrangler bundle (ADR-0011) で、image は
本番には配布しない。それでも「本番相当の依存だけで server が動く」ことを常時検証できる場が
ローカルの compose しかないため、分類の正確さと image の中身の正確さには実利がある。

設計を制約した実測の事実は次のとおりである。

- **taimei 側の e2e はこの Dockerfile を build し、`bunx drizzle-kit migrate` を実行していた**
  (`docker-compose.e2e.yml` の `e2e-auth-service`)。taimei #533 で `target: dev` を pin 済みだが、
  位置契約 (既定 target が最終 stage であり、それが dev であること) は、pin を持たない consumer に対する
  多層防御として維持する (2026-12-26 にやめた。Status 参照)。2026-10-22 時点では、taimei は auth-client の
  compose の断片 (ADR-0020) で試験用 image を起動し、image の中で drizzle-kit を実行しない。本 repo の
  `db:migrate` も drizzle-kit を使わず、`db/migrate.ts` で migration を流す
- README の codegen の手順 (`db:generate` / `generate`) は drizzle-kit と @bufbuild/buf という
  devDependencies の binary を前提にする
- `bun install --frozen-lockfile --ignore-scripts --production` は**既存の full node_modules を
  prune しない** (deps stage 上で実測したところ lucide-react が残った)。そのため `FROM deps` から派生する prod stage は
  成立せず、`FROM base` からの独立した install が必要である
- `.dockerignore` の root-anchor なパターン (`**/` が前置されておらず、build context 直下にしか一致しない
  `node_modules` / `dist`) は `packages/auth-client/dist` に一致しない。そのため runner の `COPY . .` が、
  deps stage で build した新しい dist を host の古い dist で上書きしていた (5 月時点の
  産物が image に入っていたことを mtime で実測した)

## Decision

1. **依存の分類は「server の本番のコードが import してよい package」を表す** (当初は「本番 runtime の契約」だった。Status 参照)。
   server の本番のコードが使う package だけを dependencies に置き、画面の部品と build の道具は devDependencies に置く。
   lint の行 `taimei/server-imports-only-dependencies` が `package.json` の分類を読み、server から devDependencies の
   package を値で import した行を止める
2. **依存の install は、manifest だけを写した後に流す**。`package.json`・`bun.lock`・`patches`・workspace の package の `package.json` を先に写すと、source を 1 行直しても install の layer が作り直しにならない。
   workspace の package を増やす時は、ここへ COPY を 1 行足す (Docker の glob の COPY は path を平らにするので、1 つずつ書く)。足し忘れは `src/__tests__/dockerfile-contract.test.ts` が落とす
3. **source は install の後に `COPY . .` で全部を写し、build はその後に流す**。file ごとに写すと、web の build が読む file を足した時に写し忘れて落ちる (2 回起きた)
4. **`.dockerignore` は `**/node_modules` / `**/dist` を外す**。`COPY . .` が、image に install した `packages/*/node_modules` を host の物で上書きしない。`**/.env*` と `**/.dev.vars` も外し、手元の秘密を写さない。`src/__tests__/dockerfile-contract.test.ts` が固定する

## Consequences

- advisory 対応時の影響判定は「server コードが import しうる package か」で行う。server の本番コードが `dependencies` でない
  外部の package を値で import すると lint の行 (ADR-0026) が止めるので、advisory は package.json の dependencies
  セクションだけを見ればよい
- CI は開発環境の image を build しない。`Dockerfile` を壊しても merge の前には分からないが、困るのは手元の開発環境だけなので受け入れる
- deploy.yml は CI workflow の **run-level conclusion** を gate にしているため、本番 deploy
  (migration を含む) は CI のすべての job の成否に従属する。CI が赤いとき deploy は failure ではなく **skipped** になり、通知が出ない。
  そのため「main に merge したのに本番へ出ていない」を検知する手段は CI failure の GitHub 標準通知である。
  前の commit の CI の間に次を merge した時も skipped になり、次の commit と一緒に出る (ADR-0022 の Decision 17)。
  緊急時の逃げ道は deploy.yml の `workflow_dispatch` (CI の conclusion に依存せず起動する)
- codegen (`db:generate` / `generate`) は host の bun で実行する運用に確定した。コンテナ内で実行すると
  生成物が `--rm` で消え、読む schema も image 焼き込み時点のものになるためである (実測)。「原則 compose で
  完結」(README「compose での環境操作」) に対する明示的な例外で、working tree へ書き出す作業のみが対象である
