# ADR-0017: Effect v4 を全面採用する (Repository の drizzle だけ Promise のまま残す)

## Status

Accepted (2026-09-04、設計レビュー完了)。判断主体は maintainer。Stage 1〜4 を `feat/effect-v4-stage1` で実装した (Stage 2〜4 は同日、同じ branch)。(2026-10-11 改訂) 共通画面 SPA (`web/`) を対象に加えた (「web への拡大」節)。(2026-10-11 再改訂) SPA が呼ぶ API の契約を Effect HttpApi で書く (「SPA の API 契約」節)。

(2026-12-17 追記) RPC 面 (`/rpc/*`、Connect、`X-Service-Key`) は #698 で消した ([ADR-0035](./0035-consumer-api-by-httpapi-and-named-entrypoint.md))。以下の RPC 面の記述は当時の設計として読む。

関連: ADR-0009 (supply chain、§C `trustedDependencies`、§H `minimumReleaseAge`)、ADR-0011 (Workers dual-runtime)、ADR-0012 (4 層と membership guard)、`docs/qa/manual-regression.md` の QA-MR-03 / QA-MR-11。

## Context

taimei-auth は Bun + Hono + better-auth + drizzle/pg + ConnectRPC で、Workers (workerd) と Bun の 2 つの runtime で動く。

失敗の表現は 4 系統に分かれていた。Guard は Result object、Use-case は `{ ok, reason }`、MFA は `MfaFailure`、RPC は `ConnectError` の throw である。しかも Hono には `onError` が無い。handler の未捕捉例外は Hono が飲み込んで 500 にし、Sentry には届いていなかった (`hono-base.js` の `errorHandler` は rethrow しない)。

Effect v4 は 2026-09-04 時点で stable 未リリースである。npm の `latest` は 3.22.1、`rc` は 4.0.0-rc.112 で、stable の目標は Q3/Q4 2026 とされている。事前調査 (2026-09-03) は反対点を 7 つ挙げた。

- RC 採用者は「検証役」になる
- ADR-0009 の 7 日規則と RC の周期 (2〜5 日) が衝突する
- http / sql / rpc / observability は `effect/unstable/*` にあり、stable 後も semver の外にある
- workerd には module-level の `ManagedRuntime` を dispose する契機が無い
- DB 境界は better-auth の drizzleAdapter の要求で Promise のまま閉じる
- 1 人体制で手動 QA が多い
- v3 は feature freeze で、巻き戻しは退行方向になる

それでも採用した。理由は 3 つある。

- maintainer が「依存注入とエラー・副作用の構造化を Effect に可能な限り寄せる」「中途半端な採用はしない」を明示した
- PoC (draft PR #165) が local の workerd と Bun で必須条件 9 項目 (request ごとの ALS store が Effect の scheduler を越えて保持されること、per-request Pool と module-level runtime の共存、tx、`waitUntil`、bundle 上限 等) を満たした
- Guard 層の prototype (draft PR #166。Guard の内側だけを Effect 化し、公開 API は Promise のままにした形) で、配置、責務、依存方向、契約、テスト方法、慣習の適合を確認できた

remote の workerd と本番 bundle の起動は local の観測で足りると判断し、本番前の確認は QA-MR-11 に置いた。

## Decision

**物理的に Effect にできない境界を除き、`src/` と `management/` はすべて Effect 様式 (Context.Service / Layer / ManagedRuntime / Data.TaggedError) で書く。1 つの層の中に新旧 2 様式を残さない (Stage 完了時)。**

物理的な境界は 3 つあり、それに pool の request scope を加えて 4 つになる。

| 境界 | 理由 | 扱い |
|---|---|---|
| Repository (`db/`、drizzle) | better-auth が drizzleAdapter (Promise instance) を要求する | `db/` は Promise のまま無変更。Effect face は `src/<domain>/ports.ts` (Context.Service) + `wiring.ts` (live Layer) |
| Hono / ConnectRPC の handler signature | `(c) => Promise<Response>` / Connect の handler 契約 | adapter `runRoute` (`src/handlers/run-route.ts`) / `runMiddleware` (同) / `runRpc` (`src/rpc/run-rpc.ts`) が Effect を run し、failure を wire の形に、boundary error と defect を Sentry + 500 に変換する唯一の点。(2026-10-11 再改訂) SPA の API は adapter を通らない (「SPA の API 契約」節) |
| better-auth の hook / callback | `throw ctx.redirect()` / `APIError` の例外規約 | 本体は Effect で書き、境界で `runPromise` して throw に戻す (Stage 4) |
| pool の request scope | better-auth が同じ `db` (RoutingPool) 経由で query する | `db/client.ts` の ALS のまま。Effect Context に Pool を入れない。`src/background.ts` の ALS も carrier として残す |

構成:

- runtime: `src/runtime.ts` の `getRuntime()` (lazy accessor。isolate / process に 1 つ)。`AppLayer` は I/O resource を持たない (pool は ALS、TTL store の backend は `initRedis()` が持つ)。生成は最初の `getRuntime()` まで遅延し、Bun / Workers とも最初の adapter または hook の呼び出しで作る。`initAuth()` との順序 assert は置かない (`AuthApiLive` は `auth` を呼び出し時に読む)。(2026-09-05 追記) 当初は Workers の `bootstrap(env)` で `initAuth()` の後、app を memo する前に 1 回呼んで fail-fast にする構成だった。rc.112 の `ManagedRuntime.make` は Layer を構築せず初回 run で構築するため、この fail-fast は成立しない。呼び出しは削除した。AppLayer が `Layer.succeed` のみである間は構築失敗の経路が無く、lint の `taimei/no-failing-layer-constructor-in-src` が Layer constructor を `succeed` / `mergeAll` に限って固定する。構築で失敗しうる Layer が要るときは、その rule を外すと同時に `bootstrap(env)` で `getRuntime()` を呼んで Layer を先に構築する形へ戻す。(2026-10-01 追記) TTL store の backend は値で渡すようにした。runtime は最初の `initRuntime(ttlStore)` が `appLayer(ttlStore)` から作り、以後の呼び出しは同じ runtime を返す。runtime と better-auth に同じ backend を渡すのは `src/boot.ts` の `boot(ttlStore)` だけで、entry (`src/worker.ts` の `bootstrap`、`src/index.ts`、`management/*.ts`、テストの preload) はそれを呼ぶ。`getRuntime()` は lazy に作らず、未初期化なら throw する。上の「`initAuth()` との順序 assert は置かない」は、起動処理 (`boot`) が runtime を値で `initAuth` に渡すようになったので、assert でなく型で順序が決まる。(2026-10-11 再改訂) SPA の API を Hono に載せる module (`src/handlers/spa-http-api.ts`) は `Layer.effect` と `Layer.effectContext` を使うが、どちらも context を読むだけで構築に失敗しないので、`taimei/no-failing-layer-constructor-in-src` の検査から外す。(2026-12-13 追記) `Layer.effectContext` を呼ぶ `runtimeServices` は、consumer の API の handler も使うので、HttpApi の handler が共に使う `src/handlers/request-http-api.ts` に移した。検査から外す file と式は `lint/oxlint-plugin.mts` の `no-failing-layer-constructor-in-src` の `allowedMatches` に書いてある
- failure: すべて `Data.TaggedError` にする。各 class が wire code `error` と `status` を持つ (catalog は分散し、domain をまたぐ分は `src/failures.ts` に定義する)。`Schema.TaggedError` にしないのは、failure を decode / encode する経路が無く、Schema を持ち込むと Workers bundle が gzip で約 90 KB 増えるためである。(2026-10-11 再改訂) SPA の API が返す失敗の class (guard、membership、company、invitation、MFA) は、HttpApi が応答に encode するので `Schema.TaggedError` にする。この時点では `error` と `status` を残した (2026-10-12 改訂で消した。「SPA の API 契約」節の「失敗の宣言」)。bundle の増加は「SPA の API 契約」節の費用に含む
- boundary error: サードパーティ境界の失敗は `DbError` / `AuthApiError` / `RedisError` / `EmailError` (`cause: unknown`) で表し、unknown の catch を許容する。producer (`tryDb` / `tryAuthApi` / `tryRedis` / `tryEmail`) の無い class は置かない
- Sentry: adapter は `cause` そのものを渡して grouping を保つ。boundary error は `level: "warning"`、defect は `level: "error"` にする。未認証 route (`/api/mfa/challenge`、`/auth/*`) の障害が連続した時に error quota を使い切らないための区別で、Hono の既定が出していた `console.error` も adapter が残す。(2026-09-05 追記) better-auth の router が受け止める throw は `src/auth.ts` の `onAPIError.onError` が `captureThrown` (同じ `settleCause`) で Sentry へ送る。4xx の APIError は送らない。`onRequest` 段 (rate limiter の Redis 読み) の throw は router が onError に渡さず `auth.handler` の reject にするため、`src/app.ts` の mount が拾って同じ `captureThrown` に送る。endpoint 内で throw した APIError は 5xx でも dispatch が Response に変換するので onError に来ず、Sentry に出ない。`redisStorage` は生の driver Error を投げて boundary error に該当しないため error level になり、Redis 断のときは未認証 route から error が連続する (観測後に `redisStorage` の RedisError 化を再判断する)
- defect: E に含まれない throw はバグのみとする。adapter が `runPromiseExit` で Die も拾う。Cause の reasons は全て走査し、defect を全部報告してから wire failure があればそれを返す。catalog 外の形の failure (`error` / `status` を持たない) は 200 にせず 500 にする。(2026-10-29 追記) effect 4.0.6 から、runtime は Die と同居する Fail も Die に変える。そのため defect を含む Cause は、client-facing の失敗があっても 500 になり、その失敗も defect として報告する。`Effect.catch` も、Die を含む Cause からは回復しない
- tx: `Transaction` service (Stage 2)。tx 内の failure は常に rollback する (sentinel throw を service 内に隠す)。tx 後の副作用は `tapError` で外に置く
- 依存注入: deps factory と repository の named import を全廃し、Context.Service を `yield*` する。時刻は `Clock`、ID は `IdGenerator` から取る。テストは test Layer (`Layer.succeed`) で差し替え、`mock.module` と `@effect/vitest` は使わない
- テストの DB 接触: seed (前提状態の書き込み) / 観測 (事後状態の読み取り) / cleanup の実体は `db/testing/*` (Promise、db/ が所有) に置き、src のテストはそれを `liftAll` で持ち上げた `TestDb` service (`src/__tests__/test-db.ts`) を `yield*` する。理由は 3 つある。db/ は effect を持てない (この ADR の境界表 1 行目)、schema と drizzle は db/ の所有物である (lint の行 `db-import-only-in-db`)、テスト本体を 1 つの `Effect.gen` にして production と同じ idiom (Promise module → `liftAll` → `Context.Service`) にするためである。テストは repository と drizzle を直接呼ばない (lint の `taimei/db-import-in-src-tests-only-in-test-db` が止める)。e2e は Effect の範囲外で、`e2e/fixtures.ts` が同じ module を Promise のまま使う。(2026-10-20 改訂) e2e のモックの path と、契約で宣言した失敗の応答は、契約の表 (`src/spa-contract-table.ts`) を import する `e2e/contract-mock.ts` が作る
- 非同期: `Effect.all` / `Effect.timeout` / `Effect.retry` を使う。timeout は境界 service に既定値を置く (Redis 2s、email 10s)。retry は冪等な境界 (Redis 読み取り系) にだけ `src/redis-service.ts` の policy (`withRedisRetry`) で宣言し、再試行 3 回、backoff の合計 1s 未満とする (attempt ごとの timeout は別。帰結は Consequences)
- zod (2026-11-26 再改訂で直接の依存から外した。経緯は以下): 400 の `details` が zod v4 の message 文字列 (`"Invalid email address"` 等) を wire として含むため、Effect Schema では byte-invariant を保てない。`parseZodBody` が zod の `safeParse` を `Effect<T, InvalidArgument>` に持ち上げる。(2026-10-11 再改訂) SPA の API は `details` を返さないことにし、body の検査を契約の Effect Schema に移す。`parseZodBody` は廃止する。zod は他の入力 (sign-in の query など) に残る。(2026-11-26 再改訂、#521) 残りの入力 (sign-in の query、招待の受諾の search、`checkMemberships` の request、TTL store の値) も Effect Schema に移し、package.json の直接の依存から zod を外した。zod は better-auth の依存として node_modules に残るが、この repo のコードからの import は lint の行が止める
- 対象外: SDK `packages/auth-client` (2.0.0 で effect への依存を外した。(2026-12-10 改訂) taimei-code/taimei-auth#685 から再び `effect` に依存する。理由は [ADR-0035](./0035-consumer-api-by-httpapi-and-named-entrypoint.md) の Decision 5)、`db/`。`@core` 共有 module は当初 effect-free を維持するとして対象外にしていたが、2026-11-26 の再改訂 (#521) からは、入力の検査の Schema を web と共有するので `effect` を使う (依存は `web-shared-core-runtime-free.test.ts` の allowlist に閉じる)。`web/` は当初ここに含めていたが、2026-10-11 に対象へ加えた (「web への拡大」節)。(2026-10-11 再改訂) SPA の API の契約は例外 (「SPA の API 契約」節)

Stage は層単位で進める。Stage の途中では main に 2 様式が共存してよい。完了 PR で旧様式ゼロを `src/handlers/__tests__/no-transport-tx.test.ts` (Stage 1) と `src/__tests__/effect-boundary.test.ts` (Stage 2〜4 のゲート) に累積する invariant で固定する。(2026-11-09 改訂) 2 つの test の検査は lint の rule に移した (ADR-0026)。

| Stage | 範囲 | 完了ゲート |
|---|---|---|
| 0 prototype | runtime + `runRoute` + Guard + 2 route を `wrangler dev --remote` で確認 | QA-MR-11 |
| 1 Transport + Guard | runtime / adapter 3 つ / Guard 全 entry (Effect-only、ports) / error class / handlers 20 route + RPC + middleware の切替 / この ADR / QA-MR-11 追加。use-case は `fromResult` (`WireFailure` への橋渡し) で暫定的に包む | handlers から旧 API 呼び出しゼロ、fixture 40 件 pass、e2e pass、QA-MR-03 + 11 |
| 2 Use-case | account / company / invitation / membership の 4 domain、`Transaction`、ports の残り、domain error class、`Clock` / `IdGenerator`、`AuditLog` service | `src/` から `runInTransaction` の直呼びゼロ、repository の runtime import ゼロ (`db/repositories` / `db/transaction` の runtime import は `src/*/wiring.ts`、`src/id-generator.ts`、`src/transaction.ts`、`src/auth.ts` のみ。型 import は可) |
| 3 MFA | `src/mfa/` の error class 化、ports の Context.Service 化、`WireFailure` 削除 | `MfaFailure` / `WireFailure` ゼロ |
| 4 seam・runtime primitive | hook / `auth.ts` callback / `Background` / `SentryService` / `Redis` (`src/redis-service.ts`、読み取りだけ retry、timeout 2s) / rate-limit middleware / `EmailSender` (`src/email/*` を Effect 化、timeout 10s、retry なし) / `Effect.all` / entries / CLI | `Promise.all` / `runBackground` (`src/background.ts` 以外) / `Sentry.capture*` の直呼び (`src/sentry.ts` と adapter 以外) ゼロ |

依存: `effect` は exact pin する。Dependabot の更新の `cooldown` と security advisory は ADR-0009 §H に従う。`@effect/platform-bun` / `@effect/vitest` / `@effect/opentelemetry` は追加しない (RC package を増やさず、`management/` CLI は `getRuntime().runPromise` で走らせる)。root 以外の `effect/*` は lint (`lint/oxlint-plugin.mts` の行) で全域 import 禁止とし (`effect/http` などの area module は `@stability unstable`)、`db/` と `web/src` からの `effect` import は lint (`taimei/no-effect-in-db` と `.oxlintrc.json` の web の禁止) で禁止する。(2026-10-11 改訂) `web/src` の禁止は外し、`effect/reactivity` を `web/src` に限って例外にする (「web への拡大」節)。(2026-10-11 再改訂) `effect/http-api` と `effect/http` も、使う場所を名指しして例外にする (「SPA の API 契約」節)。(2026-10-20 改訂) 契約の endpoint を列挙する `src/spa-contract-table.ts` も、契約と同じく `effect/http-api` を使ってよい。(2026-12-17 改訂) consumer の API 契約の endpoint と応答を試験に配る `src/__tests__/consumer-contract-samples.ts` も、`effect/http-api` を使ってよい (契約が宣言した応答の status を `HttpApi.reflect` で読む)。`e2e/` は `effect` を直接 import せず (`lint/oxlint-plugin.mts` の行)、契約の表を経由する。(2026-10-31 改訂) `@effect/platform-bun` と `@effect/platform-node` は、alchemy が読む peer に限って devDependency として入れる (ADR-0022 の Decision 1)。platform-bun は CLI が Bun で起動する時に、platform-node は `@alchemy.run/cloudflare` の Worker の資源が読む。どちらも安定版で、app の code からは import しない。

## 実装の機構 (2026-09-10 追記)

Decision の各項が「何を選んだか」を言い、この節は「その形でないと壊れる理由」を module ごとに置く。書き方は `node_modules/effect/AGENTS.md` に、配置と依存の規則は `lint/oxlint-plugin.mts` の表の message と `src/CLAUDE.md`「Effect様式」に従い、ここには再掲しない。(2026-10-08 追記) tracer を入れていないので、AGENTS.md の基準に従い Effect を返す関数はすべて `Effect.fnUntraced` にした。代わりに span と `Cause.pretty` の関数名 frame は出ない。tracer を入れる時は、span が要る関数を `Effect.fn("name")` に戻す。

この ADR の「wire」(client が受け取る応答の byte 列と、そこに含まれる failure) は 2026-09 に code 上 `ClientFacingError` 系へ改名した (`src/handlers/wire-error.ts` → `client-facing-error.ts`、`src/mfa/wire-contracts.ts` → `client-facing-contracts.ts`)。本文の「wire」は旧名として読む。client-facing は中身を client に開示する失敗 (失敗の class の `httpApiStatus` を status に、`_tag` を body にする。2026-10-12 から adapter を通る route も同じ形) で、対比は internal (BoundaryError / defect。Sentry に送り、500 の固定文を返す) である。線引きは 4xx / 5xx ではなく開示の有無で決まる (`ServiceKeyMisconfigured` は 503 だが client-facing)。

- 境界 producer (`src/errors.ts`): `Effect.tryPromise` は thunk の同期 throw も E に含めるため、旧 guard の「`Promise.resolve().then()` で包む」という fail-open 回避は要らない。`liftAll` は型では Promise を返す関数だけを変換し、実行時は全関数を包む (戻り値は実行前に判定できず、型に無い key には到達できない)。`Effect.timeout` の `TimeoutError` は各境界の error (`RedisError` / `EmailError`) にまとめ、呼び出し側は境界 1 種だけを catch する
- Transaction (`src/transaction.ts`): drizzle は callback が throw した時だけ rollback するため、program の Exit が失敗なら `RollbackSignal` を throw して rollback を起こし、callback の外で元の Exit に復元する。それ以外の throw (drizzle / pg) は `DbError` にする (別の root fiber になる帰結は Consequences)
- Background (`src/background.ts`): `Effect.forkDetach` は scope に付かない fiber を作る (親の interrupt で止まらない) が context は継承するため、program の requirement (R) はそのまま呼び出し側に課される。detach した fiber の完了 Promise を ALS carrier (`runBackground`) に登録し、`Fiber.await` は失敗しない (Exit を返す)。effect 自身の失敗は渡す前に呼び出し側が catch する (`Background.run` の型は、失敗し得る effect を受けない)
- hook (`src/auth-plugins/mfa-challenge.ts`。`sign-in-observer.ts` は E channel を `Effect.catch` で受け止めるだけで、以下の 2 つを持たない): 本体は E = never の program で、失敗時の扱いを全て program 内で決める (境界は Decision の境界表 3 行目)。観測自体の失敗 (Sentry backend の throw、つまり defect) で hook を落とさないために `Effect.ignoreCause` を使う (`Effect.ignore` は E channel だけを受け止める)。module-level の最終通知時刻は `Ref.modify` で読みと更新を 1 手にする。hook 側の try/catch は runtime の `runPromise` が defect で reject した時の最後の砦で、Effect の外にしか置けない。kill switch は runtime に依存させない (止めている間は一次認証だけで session が立つ)
- adapter (`src/handlers/client-facing-error.ts` の `settleCause` / `captureThrown`): catalog 外の failure を実行時にも形で見るのは `status: undefined` が 200 になる fail-open を防ぐためである (Sentry level と `console.error` は Decision の Sentry 項)。観測自体の失敗 (Sentry backend の throw) は `send` が受け止める (元の error は send が先に `console.error` する)。受け止めるのは、`captureThrown` では better-call が `onError` の throw を `auth.handler` の reject にし、better-auth が組んだ 500 応答と Set-Cookie の合流を失わせるため、`settleCause` では adapter が選んだ応答を Sentry の throw で別の失敗に変えず、Effect の `ErrorReporter` (reporter の throw を受けない) の経路にも漏らさないためである。この try/catch は 2026-12 に `captureThrown` から `send` に移した
- `ParseBody` (`src/handlers/parse-body.ts` / `src/membership/guard/core.ts`): Effect 値は `yield*` まで実行されないため、guard が 401 / 403 を先に判定した request では body を読まない。zod を残す理由は Decision の zod 項。(2026-10-11 再改訂) SPA の API を契約に移すので、`ParseBody` は廃止する (「SPA の API 契約」節の判定順)
- Redis retry (`src/redis-service.ts`): retry は冪等な呼び出しに限る (対象と値は Decision の非同期項)。INCR 系と `getAndDelete` は再送が二重計上 / 二重消費になり、`/health` の ping は失敗を degraded にまとめるだけで応答時間を伸ばしたくないため、どちらも 1 回 (`attemptOnce`) にする
- CLI (`management/*.ts`): pg pool が開いたままだと process が終わらないため明示的に `process.exit` する (runtime の共有は Decision の依存項)
- 非慣用に見えるが直さない形: `src/rpc/run-rpc.ts` の `STATUS_TO_CODE` 外部対応表 (Connect code は Transport 固有の語彙で、class に生やすと failure class 20 個に複製される)、`RollbackSignal` の sentinel throw、`mfa/totp/wiring.ts` の `let cached` (`Effect.cached` は `Layer.effect` を要し、lint の `taimei/no-failing-layer-constructor-in-src` が `Layer.succeed` に限る)、`parseChallenge` の try/catch (Effect の外の純関数で「どの段階の失敗も null」を 1 箇所に保つ)、hook / `send` の try/catch (上記)

### 副作用の置き場 (2026-11-10 追記、#431 で `src/CLAUDE.md` から移した)

副作用の置き場は「Layer で差し替えられるか」で決める。差し替えられる副作用 (`AuthApi`・`TtlStore` などの service) は program に置く。runtime が所有しない object (`ctx`・`Response`・`process.env`・`throw`) への副作用は、Effect を走らせる adapter (`runRoute`・`runMiddleware`・`runRpc`、better-auth の hook) が行う。program はそれを closure で受け取らず、「何をすべきか」を直和型の値で返す (例: `src/auth-plugins/mfa-challenge.ts` の `ChallengeDecision`)。program の入力に `() => void` が混ざり、test が呼び出し順を recorder で assert し始めたら、この境界が崩れている。

Effect を走らせてよい file、時刻と ID の取り方、TTL store の driver とメールの送信の置き場、`Effect.forkDetach`・`ConnectError`・`HttpApiSchema.WithHeaders` の扱いについては、決まりに反する書き方を `lint/oxlint-plugin.mts` の表の行が止め、理由は行の message が持つ。`=> void` の引数を止める行は置いていない (lint は関数が program かを見分けられない)。`Transaction.run` の中から送信しないことも型にしていない (`afterCommit` が R に `AuthApi` を出すので締め出せない)。

## web への拡大 (2026-10-11 追記)

(2026-11-07 追記) この節のうち、取得したデータを Atom と `@effect/atom-react` で持つ部分は [ADR-0023](./0023-web-foldkit.md) が置き換える。#396 で React の画面と `@effect/atom-react` を外し、web は `effect/reactivity` も使わなくなった (ADR-0023 の Consequences)。この節は経緯として読む。

共通画面 SPA (`web/src`) も Effect の対象にする。

- 範囲: `web/src` は root の `effect` を使ってよい。サーバーから取得するデータは `effect/reactivity` の Atom と `@effect/atom-react` で持ち、component と page は atom を読む。`effect/reactivity` は Decision の依存項の「root 以外の `effect/*` は禁止」の例外で、`web/src` に限る。`@core` 共有 module は今回は変えない。(2026-10-11 再改訂) SPA の API の契約に限って変える (「SPA の API 契約」節)
- 理由: 当初 `web/` を対象外にした理由は記録されていない (採用時の範囲は server の構造化で、effect は RC だった)。web だけ別の書き方を残すと、同じ repository の中で取得・失敗・副作用の書き方が 2 通りになり、誰が書いても同じ形になるという、この ADR が全面採用を選んだ理由と矛盾する。Atom は次の誤りを書けない形にする
  - 取得の入力と結果のずれ: `Atom.family` は key を関数の引数そのものにする。useEffect の取得では、事業所を切り替えた直後に前の事業所の遅れた応答が表示される不具合があった。draft PR #258 で、Atom への移行後はこれが起きないことを e2e (`e2e/members-company-switch.e2e.ts`) で確認した
  - 読み込み中と失敗の扱い忘れ: `AsyncResult.matchWithError` は初期・失敗・defect・成功のすべてを引数に要求し、失敗は型付きで component に届く
- 移行: page 単位で進め、router は react-router のまま先にデータ層を移す。`useCurrentCompany()` の返り値と `refresh()` の Promise (`notifyAfterRefresh` が前提にする、再取得の完了で resolve し失敗で reject する契約) を保ったまま中身を atom にすれば、移していない画面も同じ状態を読む (#258 で確認)
- 境界の検査の置き換え: 移行の最初の PR で、`effect-boundary.test.ts` の `web/src` の禁止と `biome.json` の web の `effect` ban を外す。代わりに、component と page から `*-api` と `fetch` を直接使わないことを静的 tripwire で固定する。`@effect/atom-react` は web 専用 devDependency として lint の web 専用 ban に登録する (`dependency-classification.test.ts`)
- better-auth の client のデータ (2026-10-14 改訂): session の一覧と連携アカウントも Atom で読む (`web/src/account/account-atom.ts`)。#264 では、契約の外の API で client が型の付いた値を返すことを理由に client のまま読んだが、client は失敗を throw せず `{ data, error }` で返すため、画面が `data` だけを読むと API の失敗が「一覧が空」の表示になった。Atom は `error` を型付きの失敗 (`AuthClientReadFailed`) にする。`useSession()` は client が自分で更新を配る値なので、client の hook のまま読む。MFA チャレンジの取得は、router を TanStack Router に替えた時 (ADR-0002) に、状態の取得を route の `loader`、verify を契約の client の mutation に移した。古い応答を捨てる役目は、遷移の取り消しで loader を止める router が受け持つ。これで web の API の呼び方は契約の client だけになり、tripwire (`src/__tests__/web-data-access.test.ts`) の許可リストは無くなった

## SPA の API 契約 (2026-10-11 追記)

共通画面 SPA が呼ぶ JSON API (`/api/account/*` と `/api/mfa/challenge*` の 22 本) は、Effect HttpApi の契約で定義する。契約は、endpoint、path、param、body、成功の応答、失敗を宣言した定義である。

- 置き場:
  - 契約は `src/<domain>/*-contract.ts` に置き、`src/spa-contract.ts` で 1 つの API にまとめる。web は `@core` から同じ契約を読む。
  - 実装は `src/handlers/*-http-api.ts` に置き、`mountSpaApi` が契約から Hono に載せる。
  - CORS、CSRF、rate limit、`X-Service-Key`、静的配信、better-auth、Connect は Hono が受け持つ (2026-10-12 改訂: CSRF は `mountSpaApi` が契約の endpoint ごとに付け、MFA の 3 つの rate limit は `RateLimited` を返す契約の middleware にした)。SPA 以外の route (`/auth/*` の redirect、canary token、`/health`、`/login` ショートカット) は `runRoute` のまま残す。
- 理由: 契約から client も handler の型も作るので、次の誤りが型エラーになる。draft PR #260 で他の方式 (hono/client、@hono/zod-openapi、oRPC、Hono の撤去) と比べ、6 つすべてが型エラーになるのはこの方式だけで、CSRF の検査も Hono のものをそのまま使えた。
  - URL の打ち間違い
  - param・body の型違い
  - 応答の形の食い違い
  - 宣言していない失敗を返すこと
  - client が宣言にない失敗を扱うこと
  - handler の書き漏れ
- 依存:
  - Decision の依存項の「root 以外の `effect/*` は禁止」の例外を、次に限る。
    - `effect/http-api`: 契約 (`HttpApiBuilder` と `HttpApiTest` は除く) と `src/handlers/*-http-api.ts`
    - `effect/http`: `src/handlers/*-http-api.ts`
  - `web/src` は、「web への拡大」節の `effect/reactivity` に加えて `effect/http` を使ってよい。どちらも、web の `effect` の禁止を外す web の最初の移行の PR から使う。API を契約に移す PR では、web の禁止を外さない (その時点の web は契約を型としてだけ読む)。
  - `@core` の依存に `effect` と `effect/http-api` を許す。
  - unstable な module なので minor でも壊れ得るが、`effect` は exact pin しており、壊れるのは上げた時の typecheck とテストで分かる。
- 応答の形:
  - 宣言した失敗は今と同じ status で、body は `{"_tag": ...}` になる。
  - body と path param の decode 失敗は、body の無い 400 になる (`details` は返さない)。
- 判定順:
  - 認証 (401) は契約の `Authenticated` middleware が行い、`CurrentActor` を渡す。
  - その後に契約の decode (400) と guard (403、404) が続く。
  - guard は session を引かず、actor を受け取る。
- (2026-10-12 改訂) 失敗の宣言: 失敗の class は `Schema.TaggedError` の `httpApiStatus` にだけ status を書き、instance の `error` と `status` は持たない。adapter (`runRoute` / `runMiddleware` / `runRpc`) は class の annotation から status を読み、body は SPA と同じく class の encode (`{"_tag": ...}`)、Connect の message は `_tag` にする。service key の失敗も同じ形にした。
- 失敗の変換: SPA の API は adapter (`runRoute`) を通らない。宣言した失敗は HttpApi が応答にする。boundary error と defect は、HttpApi の `ErrorReporter` から adapter と同じ `settleCause` で Sentry に送る (level は Decision の Sentry 項と同じ)。宣言した失敗と入力の decode 失敗は送らない。
- 費用 (draft PR #261 の実測、ローカル):
  - worker の gzip は +16%
  - 起動時の JS は 32.7ms → 40.7ms
  - web で契約の client を使い始めると、web の JS の gzip は main 比 +64.6 kB (Consequences の Atom の分 +26.4 kB を含む)

## Stable 移行手順

2026-10-08 に rc.112 → 4.0.0 を 1 PR で上げた。API 差によるコードの修正は要らなかった。

2026-10-29 に 4.0.0 → 4.0.6 を 1 PR で上げた (#363)。4.0.2 から `HttpApiSchemaError` は入力の decode 失敗のときに `[ErrorReporter.ignore]` を true にするので、`ErrorReporter` はその失敗を報告しない。そのため SPA の API の code にあった同じ判定を消した。4.0.2 から `effect/ErrorReporter` が `@stability unstable` になったので、この module を `tsconfig.json` の `allowedUnstableApis` に足した。@effect/tsgo を 0.48.1 から 0.56.0 に上げると既定で有効になる `schemaClassMissingBrand` は止めた。失敗の class は `Schema.TaggedError` だけで、`_tag` の literal ですでに区別できるためである。worker の bundle (`wrangler versions upload --dry-run`) は Total 7091.66 KiB → 7176.79 KiB、gzip 1277.35 KiB → 1296.84 KiB だった。

2026-11-29 に 4.1.2 → 4.1.5 を、@effect/tsgo 0.56.0 → 0.73.2 とともに 1 PR で上げた (#641)。API 差によるコードの修正は要らなかった。effect の言語サービス (tsgo) が勧める書き方を守るために、tsgo の suggestion を `tsc` の終了コードに効かせた (`tsconfig.json` の `ignoreEffectSuggestionsInTscExitCode: false`)。0.73.2 の suggestion 5 件は勧めのとおりに直した。suggestion を出すのは、tsgo が既定で有効にしている規則だけである。既定で止まっている規則は、有効にすると suggestion が約 6000 件出て、この ADR の決定 (`Data.TaggedError`、`db/` の Promise の境界、`console.*` の運用契約) とぶつかるものがあるので有効にしない。4.1.5 に上げると `bun install` が `@foldkit/vite-plugin` の入れ子に `@effect/platform-node-shared@4.1.2` を残すので、その行を lockfile から消して 4.1.5 に寄せた。worker の bundle は Total 6407.01 KiB → 6434.65 KiB、gzip 1153.32 KiB → 1159.46 KiB だった。

2026-12-18 に 4.1.5 → 4.2.1 を 1 PR で上げた (#754)。@effect/tsgo は 0.73.2 のままで、API 差によるコードの修正は要らなかった。Foldkit 0.170.0 は `effect` と `@effect/platform-browser` を `~4.1.0` の peer で宣言しており、4.2.1 はその範囲の外になる。この外れは Foldkit を effect/ui へ移す計画 (#748) で受け入れた。DB につないだ `bun test` と e2e が Foldkit を変えずに通ることを確かめた。`@foldkit/vite-plugin` は `@effect/platform-node` と `@effect/platform-node-shared` を `~4.1.0` の dependency で持つので、lockfile に入れ子の 4.1.5 が残る。4.1.5 に上げた時は入れ子の行を消して root の版に寄せたが、4.2.1 はこの範囲を満たさないので消せない。入れ子の 2 つの peer の `effect` は root の 4.2.1 に解決され、2 つは build の時にだけ動く。Foldkit を依存から外す時 (#748) に消える。worker の bundle は Total 6175.98 KiB → 6202.12 KiB、gzip 1111.34 KiB → 1120.68 KiB だった。

`tsconfig.json` の `allowedUnstableApis` が許す unstable な module の理由は「SPA の API 契約」節と 4.0.6 の段落に、`schemaClassMissingBrand` を止める理由は 4.0.6 の段落にある。ほかに止めている規則の理由は次のとおりである。

- `lazyEffect`: runtime や配列を呼んだ時点で読むために、Layer と Effect を関数で返すから
- test の file の `missingEffectContext` と `missingEffectError`: `@ts-expect-error` で型エラーを確かめる行に、tsc の型エラーと重ねて出るから

## ADR-0012 を次の点で補う

- Transport に adapter が加わり (Decision の境界表 2 行目)、失敗の変換点はその 3 つに閉じる。`membership/guard/respond.ts` (`guardErrorResponse` / `reasonToGuardError`) は廃止する。(2026-10-11 再改訂) SPA の API の失敗は HttpApi が変換する (「SPA の API 契約」節)
- Guard の公開 API は `Effect<A, GuardError, R>` とする。deps factory (`createMembershipGuard` / `makeRequireX`) は廃止し、依存は ports の service を `yield*` する。判定順 (401 → 400 → 403 → 404 → ...) と fail-closed (session 解決だけ 401、membership 断は 500) は変えない。(2026-10-11 再改訂) SPA の API では、401 の判定と session の解決は契約の middleware が行う。ADR-0012 の表で 403 (ADMIN 以上) を 400 より先に置く `requireInvite` も、400 (decode) が先になる (「SPA の API 契約」節の判定順)
- Use-case が ports (`src/<domain>/ports.ts`) を所有し、Repository の Effect face は src 側に置く。`db/repositories/` は薄い Promise のまま。port の method 名は repository の関数名と同一で、ports は `LiftedModule<typeof repo>`、wiring は `liftAll(repo)` として repository module から導出する (port 側で名前を付け替えない。同期 helper `generate*` は `liftAll` の対象外で、必要な側が直接 import する)
- 1 ファイル 200 行以下、1 操作 1 ファイル、Guard は hono 非依存、Transport は tx を所有しない (`src/rpc/user-handler.ts` の例外は退会の use-case への移動で 2026-10 に解消した) は維持する

## Did not adopt

- 各層の公開 API を Promise<Result> のまま Effect を内側に閉じる形 (prototype #166 の形) を全段で貫く: 層をまたぐ typed error の合成が起きず、Effect のコストだけ払う。変換点が 1 箇所にならない
- deps factory と default runtime の維持 (Layer / Context を使わない): 「DI を Effect に寄せる」方針と両立しない
- failure を Result object のまま E channel に入れる: catalog と wire の変換層が分散したまま残る
- Effect Schema で body を parse し `details` を再構成する: 理由は Decision の zod の項。Schema 化は `details` の wire を変える判断とセットの別件とする。(2026-10-11 再改訂) SPA の API は、この別件として Schema に移す (「SPA の API 契約」節の応答の形)。(2026-11-26 再改訂、#521) 残りの入力も Schema に移したので、この理由は無くなった
- `@effect/platform-bun` の `BunRuntime.runMain`: CLI 3 本のために RC package を 2 つ抱える理由が無い
- RC を追従する: ADR-0009 §H の bypass を RC ごとに積み、audit trail が汚れる
- drizzle を廃止して Effect の SQL 層に置換する: better-auth の drizzleAdapter の要求で不成立
- hot path (`requireServiceKey` の `/rpc/*`、canary、login-shortcut の `/`) だけ adapter を通さない: 変換点を 3 adapter に閉じる均一性を優先し、request ごとの fiber 1 本と Promise 1 往復を受け入れる。計測で問題になった時点で `ManagedRuntime.runSyncExit` を使う同期版 adapter を足す
- Stage 1 の `fromResult` (use-case の Promise<Result> の橋渡し) で reject を `DbError` に分類する: use-case の reject にはバグも含まれ、一律に `DbError` にすると Sentry の warning に紛れる。defect のまま扱い、Stage 2 で use-case が typed failure になった時点で橋渡しごと消した (`WireFailure` / `fromResult` は存在しない)
- request-scoped の `RequestContext` service (headers / client を adapter が provideService する): Guard と use-case は `Headers` を引数に取る現行 API で足り、consumer が無いまま毎 request `getClientContext` を計算して provide するだけになった。service は置かず、`getClientContext(headers)` の直接呼び出しを維持する。(2026-10-11 再改訂) SPA の API の guard は `Headers` でなく actor を受け取る (「SPA の API 契約」節)
- `Effect.log*` で既存の `console.warn` / `console.error` を全置換する: 出力行の形が変わり、ADR-0012 の運用契約 (log filter が JSON から `invitation_id` を抽出する) と、e2e / QA が拾う local の `[TEST] ...` 行が外れる。運用契約のある行は `Effect.sync(() => console.*)` のまま置く
- `auth.ts` から静的に辿れる module (`auth-plugins/*`、better-auth callback) が `runtime.ts` を import する: `runtime → auth-wiring → auth → plugins → runtime` の循環で `AuthApiLive` が TDZ になる。当初は関数内の `await import("./runtime")` で循環を隠していたが、2026-09-21 に `initAuth(runtime)` で runtime を注入する形へ変え、`AuthApiLive` を `auth-wiring.ts` に分離して循環自体を無くした (import の循環は fallow の `circular-dependency` が止める)

## Consequences

- 認可入口と tx 制御の書き換えで重篤度は Major 以上である。実 workerd と実 binding での確認 (QA-MR-11 の runtime 部分と QA-MR-03) は `deploy.yml` の preview smoke (`scripts/preview-smoke.sh`) が毎デプロイ自動で行い、落ちれば `wrangler versions deploy` に進まない。手動で残るのはデプロイ後にブラウザで `/account` を触る QA-MR-11 の手順 2〜3 だけである (認証付き経路の runtime 機構は `/health` と同じで、残るリスクは adapter の Sentry 送信と `wrangler rollback` で受ける)
- Stage 2 以降は素の TS に戻せない (v3 は feature freeze)。Stage 4 まで進めたため、戻す手段は branch の破棄だけである
- bundle は Stage 1 完了時点で Worker gzip 1,722,391 B (main 比 +54,844 B)、Stage 4 完了時点で gzip 1,805,422 B / raw 10,285,277 B (main 比 +137,875 B、上限 3,145,728 B の 57%)
- 現行で Sentry に届いていなかった handler の未捕捉例外が adapter 経由で届くようになる (Sentry event が増える。level の区別は Decision の Sentry 項)。session に応じた redirect (`authEntryRedirect`) は login-shortcut と同じく fail-open にし、障害時は SPA を返す
- `Redis` の retry 対象 (get) は 2s の timeout が attempt ごとに掛かる (Decision の非同期項の値)。Redis が応答しない時の worst case は約 8.7s (4 attempt + backoff) で、`/api/mfa/challenge` の読み取りがこの経路にあるため Redis 断のあいだ応答が延びる
- `EmailSender` の 10s timeout は fiber を interrupt するだけで、Resend への HTTP は取り消せない。遅延して届いた送信は「`EmailError` を返したが送られた」になりうるため、呼び出し側は `EmailError` を再送の根拠にしない (retry を置かないのも同じ理由)
- `Transaction.run` の callback 内の program は別の root fiber で走り、外側の interrupt では止まらず commit まで進む (rollback の契機は Fail / Die のみ)。tx を timeout や並列失敗で interrupt する呼び出し元は現在無い。置く時は `runThroughCallback` に interrupt の転送を足す
- (2026-10-11 追記) `effect/reactivity` は全 API が `@stability unstable` で、minor で破壊的に変わり得る。effect の exact pin と 1 PR での更新 (Stable 移行手順) は変えず、壊れた箇所は型エラーとして一覧になる前提で受け入れる
- (2026-10-11 追記) 共通画面 SPA の JS 合計 (gzip) は main 比 +26.4 kB (+15.7%、Atom 込み)。root の `effect` だけなら +8〜15 kB だった。route ごとに分割していないので、ログイン画面の初回読み込みも同じだけ増える
- effect 4.0.6 は依存を持たないため、`trustedDependencies` は `[]` のままでよい (rc.112 が持ち込んだ `msgpackr` / `@msgpackr-extract/*` は lockfile から消えた)
