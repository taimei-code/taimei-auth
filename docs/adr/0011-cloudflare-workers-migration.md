# ADR-0011: taimei-auth を Bun / Cloudflare Workers の dual-runtime にする

## Status

Accepted。**本番稼働中** である (`auth.taimei-code.com` / Cloudflare Workers + Durable Objects + Hyperdrive·Neon + Resend)。
TTL store の backend (当初は Redis) は [ADR-0019](./0019-ttl-store-durable-objects.md) が、consumer 向けの RPC (当初は fetch handler で配信する Connect) は
[ADR-0035](./0035-consumer-api-by-httpapi-and-named-entrypoint.md) が置き換えた。

## Context

taimei-auth を $0 でホスティングしたい (taimei 本体は Vercel のままで、課金はドメインだけ許容する)。
consumer (taimei、`app.taimei-code.com`) との session Cookie の共有は、cookie domain `.taimei-code.com`
で発行されるためホストが別でも成立する (ADR-0004)。そのため auth を別ホストに置ける。

Hono 自体はランタイムに依存せず、移植の費用は Hono 以外の Bun / Node 依存に集中する。Cloudflare Workers
(workerd) は per-request 実行で、ポートを listen できず、TCP の常駐接続も持てない。「DB を Postgres のまま接続層だけ
差し替える」案が、Hyperdrive で interactive tx と advisory lock まで含めて通ることを実機で確認できたのが着手の決め手である。

## Decision

Bun と Cloudflare Workers (本番) の **dual-runtime** にする。両 runtime は `src/app.ts` の `buildApp` を共有し、
entry (Workers は `src/worker.ts`、本番以外の Bun の server は `testing/`) が runtime 固有の部分だけを渡す。

- **init は request の時に行う**: Workers の binding は `env` 引数でしか届かないので、module のロード時には読まず、
  初回の request で 1 度だけ init する。workerd では request をまたいで I/O resource を再利用できないので、`db` は
  単一のまま、中の Pool を request ごとに差し替える
- **DB は Postgres のまま Hyperdrive を挟む**: drizzle の `node-postgres` ドライバを両 runtime で共有し、接続文字列だけを
  変える (Bun は `DATABASE_URL`、Workers は Hyperdrive binding)。interactive tx、`pg_advisory_xact_lock`、
  `SELECT ... FOR UPDATE` が Hyperdrive 越しでも保たれる (race の直列化が正しさに関わるため必須)
- **静的配信は Workers Static Assets**: `run_worker_first: true` と `not_found_handling: single-page-application` で配信し、
  worker を常に先に走らせ、`/` の loginShortcut などより先に静的な index.html が返らないようにする。vite の `base=/auth/` に
  対し、worker は `/auth` を剥がしてから `env.ASSETS.fetch` へ委譲する。剥がさないと `/auth/assets/*` が index.html を
  JS として返し、画面が白くなる
- **背景タスクは `ctx.waitUntil`**: `src/background.ts` が `AsyncLocalStorage` で per-request に結び付ける。await されない
  promise を workerd は response の後に "hung" として扱うためである
- **Sentry は facade と backend の注入にする**: `src/sentry.ts` は SDK に依存せず、entry が backend を注入する。Bun 専用の
  SDK が Workers の bundle に混ざらないためである
- **request body は 1 度だけ読む**: `c.req.raw.clone().json()` は workerd で body の二重読みになり "hung" になる。Hono の
  body cache で読み、`auth.handler` も同じ cache から作った Request を受ける
- **DB の verification は使わない**: DB の token の消費は workerd で完走しないので、`storeInDatabase` は既定の false にする

## Why

- **Postgres のままにすることが正しさを守る**: 削除、除名、orphan の cascade は tx の原子性に依存する。D1 / Turso /
  Neon-HTTP はこの型の interactive tx を扱えず、書き換えると正しさに関わる経路を作り直すことになる。
  Hyperdrive なら接続層の差し替えで済む。
- **capability で選ぶ (runtime の判別を避ける)**: TTL store の backend は DO binding の有無で選ぶ。

## 検討した代替案 (不採用) と再評価のきっかけ

| # | 案 | 不採用理由 | 再評価のきっかけ |
|---|---|---|---|
| A | auth も Vercel | 常駐の proxy と常駐接続が serverless と非互換で、再設計コストが大きい | なし |
| B | Cloud Run | Dockerfile 無改修で動くが、課金アカウントの有効化が必要で cold start もある。$0 の厳守と Workers の edge との親和性で見送り | Workers の無料枠を超過した時 / Docker 資産を活かしたい時 |
| C | DB を Cloudflare D1 | interactive tx 非対応 (batch のみ)。tx を多用する経路を書き換えることになる | better-auth / アプリが batch tx 設計になった時 |
| D | DB を Turso (libSQL) | interactive tx は可能だが、pg から sqlite への方言変更と migration の全書き換えが要る | 外部 Postgres への依存を消し、完全に edge native にしたい時 (別 ADR) |
| E | DB を Neon HTTP ドライバ | interactive tx 非対応。Hyperdrive または neon-serverless が必要 | なし |
| F | rate-limit を Cloudflare KV | 結果整合のためカウンタがずれる。atomic な INCR ができない | 強整合が要らない用途のみ |
| G | Bun を捨て Workers 専用 | テスト / compose / fallback を失う。dual の方が安全 | Workers の運用が安定し、Bun の維持コストが上回った時 |
| H | DB を Cloudflare ネイティブ Postgres | 2026-06 時点で存在しない。Cloudflare の Postgres 窓口は Hyperdrive (接続層) と PlanetScale 提携 ($5/月〜、無料枠なし) だけで、D1 は SQLite。$0 を破るうえ、接続層は結局 Hyperdrive で Neon と同じ | Cloudflare が無料枠付きの自社 Postgres を出した時 (blog.cloudflare.com の tag/postgres を監視) |

## Consequences

- **dual-runtime の維持コスト**: 2 runtime 分の init 経路と backend の実装を持つ。
- **Hyperdrive の query caching は無効にする**: Hyperdrive は既定で parameterized な SELECT の結果を
  max_age 60s / stale-while-revalidate 15s で cache する (tx 内の読み取りと mutation は対象外)。membership の読み取り
  (`findActiveMembershipsByUserId`) が cache の対象になるため、事業所作成の直後に `/api/account/memberships` が作成前の
  空の結果を返し、SessionGuard が `/auth/signup/company` へ戻す (2026-09-03 に本番で再現)。認証と membership の読み取りは
  stale を許容できないため、`wrangler hyperdrive update <id> --caching-disabled` で cache を切り、
  `wrangler hyperdrive get <id>` の `caching.disabled: true` を確認する。config を作り直す時は `--caching-disabled` を付ける。
  回帰確認は QA-MR-10。
- **`storeInDatabase` の根本原因は未追跡**: 本番では通らない経路なので深追いしない。再評価のきっかけは better-auth が
  Workers 対応の DB verification 版を出した時とする。
- **$0 は無料枠内で成立する**: Workers / Durable Objects / Neon / Hyperdrive。日本単一・個人運用の低トラフィックを
  前提とする。
- migration は CI から `db/migrate.ts` で流す (Worker 内では実行しない)。

## Sources / Related

- ADR-0002 (SPA routing) / ADR-0004 (cross-subdomain cookie) は静的配信と Cookie の前提
