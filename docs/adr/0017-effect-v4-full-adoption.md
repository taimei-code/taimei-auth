# ADR-0017: Effect v4 を全面採用する (Repository の drizzle だけ Promise のまま残す)

## Status

Accepted (2026-09-04、設計レビュー完了)。判断主体は maintainer。(2026-10-11 改訂) 共通画面 SPA (`web/`) を対象に加え、SPA が呼ぶ API の契約を Effect HttpApi で書く (「SPA の API 契約」節)。

関連: ADR-0009 (supply chain、§C `trustedDependencies`、§H `minimumReleaseAge`)、ADR-0011 (Workers dual-runtime)、ADR-0012 (4 層と membership guard)、`docs/qa/manual-regression.md` の QA-MR-03 / QA-MR-11。

## Context

採用の前は、失敗の表現が 4 系統 (Guard の Result object、Use-case の `{ ok, reason }`、MFA の `MfaFailure`、RPC の throw) に分かれ、Hono に `onError` が無いので handler の未捕捉例外は Sentry に届いていなかった。

Effect v4 は採用の時点で stable 未リリースで、RC の「検証役」になる、ADR-0009 の 7 日規則と RC の周期が衝突する、一部の module は semver の外にある、DB 境界は better-auth の要求で Promise のまま閉じる、という反対点があった。それでも、maintainer が「依存注入とエラー・副作用の構造化を Effect に可能な限り寄せる」「中途半端な採用はしない」を明示し、PoC (draft PR #165) と Guard 層の prototype (draft PR #166) が workerd と Bun で成り立つことを確かめたので採用した。

## Decision

**物理的に Effect にできない境界を除き、`src/` と `management/` はすべて Effect 様式 (Context.Service / Layer / ManagedRuntime / Data.TaggedError) で書く。1 つの層の中に新旧 2 様式を残さない。**

| 境界 | 理由 | 扱い |
|---|---|---|
| Repository (`db/`、drizzle) | better-auth が drizzleAdapter (Promise instance) を要求する | `db/` は Promise のまま。Effect face は `src/repositories.ts` (Context.Service と live Layer) |
| Hono の handler signature | `(c) => Promise<Response>` の契約 | adapter `runRoute` / `runMiddleware` (`src/handlers/run-route.ts`) が Effect を run し、failure を wire の形に、boundary error と defect を Sentry + 500 に変換する。SPA の API は adapter を通らない (「SPA の API 契約」節) |
| better-auth の hook / callback | `throw ctx.redirect()` / `APIError` の例外規約 | 本体は Effect で書き、境界で `runPromise` して throw に戻す |
| pool の request scope | better-auth が同じ `db` (RoutingPool) 経由で query する | `db/client.ts` の ALS のまま。Effect Context に Pool を入れない。`src/background.ts` の ALS も carrier として残す |

構成:

- runtime: isolate / process に 1 つ。`appLayer()` は I/O resource を持たない (pool は ALS、TTL store の backend は値で渡す)。runtime は最初の `initRuntime(ttlStore, …)` が作り、以後の呼び出しは同じ runtime を返す。runtime と better-auth に同じ backend を渡すのは `src/boot.ts` の `boot` だけで、entry はそれを呼ぶ。`getRuntime()` は未初期化なら throw する。`ManagedRuntime.make` は Layer を構築せず初回の run で構築するので、失敗しうる Layer は本番の初回の request で落ちる。`AppRuntime` (`ManagedRuntime<AppServices, never>`) の型が、失敗しうる Layer を型エラーにする。構築で失敗しうる Layer が要る時は、この型を外すと同時に、起動処理で Layer を先に構築する
- failure: すべて `Data.TaggedError` にする。`Schema.TaggedError` にしないのは、decode / encode する経路が無く、Schema を持ち込むと Workers bundle が gzip で約 90 KB 増えるためである。HttpApi が応答に encode する失敗の class は `Schema.TaggedError` にする
- boundary error: サードパーティ境界の失敗は `DbError` / `AuthApiError` / `TtlStoreError` / `EmailError` (`cause: unknown`) で表し、unknown の catch を許容する。producer の無い class は置かない
- Sentry: adapter は `cause` そのものを渡して grouping を保つ。boundary error は `level: "warning"`、defect は `level: "error"` にする (未認証 route の障害が連続した時に error quota を使い切らないため)。better-auth の router が受け止める throw は `src/auth.ts` の `onAPIError.onError` が、`auth.handler` の reject は `src/app.ts` の mount が `captureThrown` で送る。4xx の APIError と、endpoint 内で throw した APIError は送らない
- defect: E に含まれない throw はバグのみとする。adapter は `runPromiseExit` で Die も拾い、Cause の reasons を全て走査して defect を全部報告してから、wire failure があればそれを返す。catalog 外の形の failure は 200 にせず 500 にする。effect 4.0.6 からは Die と同居する Fail も Die になるので、defect を含む Cause は 500 になり、`Effect.catch` も回復しない
- tx: `Transaction` service。tx 内の failure は常に rollback する
- 依存注入: deps factory と repository の named import を使わず、差し替える依存は Context.Service を `yield*` する。差し替えない処理 (Sentry の送信、切り離した実行、ID の生成) は service にせず、関数で呼ぶ。時刻は `Clock`、ID は `src/id-generator.ts` の関数から取る。Sentry の送り先は `setSentryBackend` で差し替える。テストは test Layer (`Layer.succeed`) で差し替え、`mock.module` と `@effect/vitest` は使わない
- テストの DB 接触: seed / 観測 / cleanup の実体は `db/testing/*` (Promise、db/ が所有) に置き、src のテストはそれを `liftAll` で持ち上げた `TestDb` service (`src/__tests__/test-db.ts`) を `yield*` する。db/ は effect を持てず、schema と drizzle は db/ の所有物で、テスト本体を production と同じ idiom にするためである。テストは repository と drizzle を直接呼ばない (lint の `taimei/db-import-in-src-tests-only-in-test-db`)。e2e は Effect の範囲外で、利用者を試験 API で作り、DB を読み書きしない (2026-12-26 改訂: 前は `db/testing` で固定の行を作った。#958)。e2e のモックの path と失敗の応答は、契約の表 (`src/spa-contract-table.ts`) を import する `e2e/contract-mock.ts` が作る
- 非同期: `Effect.all` / `Effect.timeout` / `Effect.retry` を使う。timeout は境界 service に既定値を置く (TTL store 2s、email 10s)。retry は冪等な境界 (TTL store の読み取り) にだけ `src/ttl-store-service.ts` で宣言し、再試行 3 回、backoff の合計 1s 未満とする。もう 1 つ、待ち合いで取り消された transaction を `src/transaction.ts` がやり直す (2026-12-26 追記 (#880)。回数と前提は [ADR-0012](./0012-layered-architecture.md))
- Effect の対象外は `db/` である。入力の検査は effect の Schema で書き、zod はこの repo の直接の依存にしない (better-auth が持ち込むので node_modules には残る。import は lint の行が止める)。SDK `packages/auth-client` と `@core` 共有 module も `effect` を使う (SDK は [ADR-0035](./0035-consumer-api-by-httpapi-and-named-entrypoint.md) の Decision 5。`@core` の依存は `web-domain-structure.test.ts` の、browser で動く package の一覧に閉じる)
- web (`web/src`) も Effect の対象にする。web だけ別の書き方を残すと、同じ repository の中で取得・失敗・副作用の書き方が 2 通りになる。画面の書き方は ADR-0036 が決める
- 依存: `effect` は exact pin する。Dependabot の `cooldown` と security advisory は ADR-0009 §H に従う。`@effect/vitest` / `@effect/opentelemetry` は追加しない。`@effect/platform-bun` と `@effect/platform-node` は、alchemy が読む peer に限って devDependency として入れ、app の code からは import しない (ADR-0022 の Decision 1)。root 以外の `effect/*` は lint の行で import を禁止し (`effect/http` などの area module は `@stability unstable`)、例外は行が名指しする。`db/` からの `effect` の import も lint (`taimei/no-effect-in-db`) で禁止する

## 実装の機構

Decision の各項が「何を選んだか」を言い、この節は「その形でないと壊れる理由」を module ごとに置く。書き方は `node_modules/effect/AGENTS.md` に、配置と依存の規則は `lint/rules/` の表の message と `src/CLAUDE.md`「Effect様式」に従い、ここには再掲しない。tracer を入れていないので、AGENTS.md の基準に従い Effect を返す関数はすべて `Effect.fnUntraced` にした。代わりに span と `Cause.pretty` の関数名 frame は出ない。tracer を入れる時は、span が要る関数を `Effect.fn("name")` に戻す。

client-facing は中身を client に開示する失敗 (失敗の class の `httpApiStatus` を status に、`_tag` を body にする) で、対比は internal (BoundaryError / defect。Sentry に送り、500 の固定文を返す) である。線引きは 4xx / 5xx ではなく開示の有無で決まる。

- 境界 producer (`src/errors.ts`): `Effect.tryPromise` は thunk の同期 throw も E に含めるため、`Promise.resolve().then()` で包む必要は無い。`liftAll` は型では Promise を返す関数だけを変換し、実行時は全関数を包む (戻り値は実行前に判定できず、型に無い key には到達できない)。`Effect.timeout` の `TimeoutError` は各境界の error (`TtlStoreError` / `EmailError`) にまとめ、呼び出し側は境界 1 種だけを catch する
- Transaction (`src/transaction.ts`): drizzle は callback が throw した時だけ rollback するため、program の Exit が失敗なら `RollbackSignal` を throw して rollback を起こし、callback の外で元の Exit に復元する。それ以外の throw (drizzle / pg) は `DbError` にする (別の root fiber になる帰結は Consequences)
- Background (`src/background.ts`): `Effect.forkDetach` は scope に付かない fiber を作る (親の interrupt で止まらない) が context は継承するため、program の requirement (R) はそのまま呼び出し側に課される。detach した fiber の完了 Promise を ALS carrier (`withWaitUntil`) に登録し、`Fiber.await` は失敗しない (Exit を返す)。effect 自身の失敗は渡す前に呼び出し側が catch する (`runInBackground` の型は、失敗し得る effect を受けない)
- hook (`src/auth-plugins/mfa-challenge.ts`): 本体は E = never の program で、失敗時の扱いを全て program 内で決める (境界は Decision の境界表 3 行目)。観測自体の失敗 (Sentry backend の throw) は `src/sentry.ts` の `captureException` と `captureMessage` が受け止めるので、hook は落ちない。module-level の最終通知時刻は `Ref.modify` で読みと更新を 1 回の操作にする。hook 側の try/catch は runtime の `runPromise` が defect で reject した時の最後の受け止めで、Effect の外にしか置けない。kill switch は runtime に依存させない (止めている間は一次認証だけで session が立つ)
- adapter (`src/handlers/client-facing-error.ts` の `settleCause` / `captureThrown`): catalog 外の failure を実行時にも形で見るのは `status: undefined` が 200 になる fail-open を防ぐためである (Sentry level と `console.error` は Decision の Sentry 項)。観測自体の失敗 (Sentry backend の throw) は `send` が受け止める (元の error は send が先に `console.error` する)。受け止める理由は次の 2 つである。`captureThrown` では、better-call が `onError` の throw を `auth.handler` の reject にし、better-auth が組んだ 500 応答と Set-Cookie の合流が失われる。`settleCause` では、adapter が選んだ応答を Sentry の throw で別の失敗に変えず、Effect の `ErrorReporter` (reporter の throw を受けない) の経路にも漏らさないためである。
- TTL store の retry (`src/ttl-store-service.ts`): retry は冪等な読み取りに限る。計数と `getAndDelete` は再送が二重計上 / 二重消費になり、`/health` の ping は失敗を degraded にまとめるだけで応答時間を伸ばしたくないため、どれも 1 回 (`attemptOnce`) にする
- CLI (`management/*.ts`): pg pool が開いたままだと process が終わらないため明示的に `process.exit` する (runtime の共有は Decision の依存項)
- 非慣用に見えるが直さない形: `RollbackSignal` の sentinel throw、`mfa/totp/cipher.ts` の `let cachedKeyRing` (`Effect.cached` は effect を走らせて作るので、module の定数にできない)、hook / `send` の try/catch (上記)

### 副作用の置き場

副作用の置き場は「Layer で差し替えられるか」で決める。差し替えられる副作用 (`AuthApi`・`TtlStore` などの service) は program に置く。runtime が所有しない object (`ctx`・`Response`・`process.env`・`throw`) への副作用は、Effect を走らせる adapter (`runRoute`・`runMiddleware`、better-auth の hook) が行う。program はそれを closure で受け取らず、「何をすべきか」を直和型の値で返す (例: `src/auth-plugins/mfa-challenge.ts` の `ChallengeDecision`)。program の入力に `() => void` が混ざり、test が呼び出し順を recorder で assert し始めたら、この境界が崩れている。

Effect を走らせてよい file、時刻と ID の取り方、TTL store の driver とメールの送信の置き場、`Effect.forkDetach`・`HttpApiSchema.WithHeaders` の扱いについては決まりに反する書き方を `lint/rules/` の表の行が止め、理由は行の message が持つ。`=> void` の引数を止める行は置いていない (lint は関数が program かを見分けられない)。`Transaction.run` の中から送信しないことも型にしていない (`afterCommit` が R に `AuthApi` を出すので型では禁止できない)。

## SPA の API 契約

共通画面 SPA が呼ぶ JSON API (`/api/account/*` と `/api/mfa/challenge*`) は、Effect HttpApi の契約で定義する。契約は、endpoint、path、param、body、成功の応答、失敗を宣言した定義である。

- 置き場:
  - 契約は `src/<domain>/*-contract.ts` に置き、`src/spa-contract.ts` で 1 つの API にまとめる。web は `@core` から同じ契約を読む。
  - 実装は `src/handlers/*-http-api.ts` に置き、`mountSpaApi` が契約から Hono に載せる。
  - CORS、静的配信、better-auth は Hono が受け持つ。CSRF は `mountSpaApi` が契約の endpoint ごとに付け、MFA の試行枠は `RateLimited` を返す契約の middleware にする。SPA 以外の route (`/auth/*` の redirect、canary token、`/health`、`/login` ショートカット) は `runRoute` のまま残す。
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
  - `web/src` は `effect/http` を使ってよい。
  - `@core` の依存に `effect` と `effect/http-api` を許す。
  - unstable な module なので minor でも壊れ得るが、`effect` は exact pin しており、壊れるのは上げた時の typecheck とテストで分かる。
- 応答の形:
  - 宣言した失敗は今と同じ status で、body は `{"_tag": ...}` になる。失敗の class は `Schema.TaggedError` の `httpApiStatus` にだけ status を書き、instance の `error` と `status` は持たない。adapter も class の annotation から status を読む。
  - body と path param の decode 失敗は、body の無い 400 になる (`details` は返さない)。
- 判定順:
  - 認証 (401) は契約の `Authenticated` middleware が行い、`CurrentActor` を渡す。
  - その後に契約の decode (400) と guard (403、404) が続く。
  - guard は session を引かず、actor を受け取る。
- 失敗の変換: SPA の API は adapter (`runRoute`) を通らない。宣言した失敗は HttpApi が応答にする。boundary error と defect は、HttpApi の `ErrorReporter` から adapter と同じ `settleCause` で Sentry に送る (level は Decision の Sentry 項と同じ)。宣言した失敗と入力の decode 失敗は送らない。

## ADR-0012 を次の点で補う

- Transport に adapter が加わり (Decision の境界表)、失敗の変換点はそこに閉じる。SPA の API の失敗は HttpApi が変換する (「SPA の API 契約」節)
- Guard の公開 API は `Effect<A, GuardError, R>` とする。deps factory は置かず、依存は `src/repositories.ts` などの service を `yield*` する。fail-closed (session の解決だけ 401、membership 断は 500) は保つ。SPA の API では、401 の判定と session の解決は契約の middleware が行い、decode (400) は guard (403、404) より先になる
- Repository の Effect face は `src/repositories.ts` に置く。`db/repositories/` は薄い Promise のまま。method 名は repository の関数名と同一で、service の型は `LiftedModule<typeof repo>`、Layer は `liftAll(repo)` として repository module から導出する (名前を付け替えない)。同期 helper `generate*` は `src/id-generator.ts` が re-export する
## effect の版を上げる時の設定

版は 1 PR で上げる。`tsconfig.json` の `ignoreEffectSuggestionsInTscExitCode: false` は tsgo の suggestion を `tsc` の終了コードに反映する。tsgo が既定で無効にしている規則は、有効にすると suggestion が約 6000 件出てこの ADR の決定 (`Data.TaggedError`、`db/` の Promise の境界、`console.*` の運用契約) とぶつかるので有効にしない。無効のままにする規則と理由は次のとおりである。

- `schemaClassMissingBrand`: 失敗の class は `Schema.TaggedError` だけで、`_tag` の literal ですでに区別できる
- `lazyEffect`: runtime や配列を呼んだ時点で読むために、Layer と Effect を関数で返す
- test の file の `missingEffectContext` と `missingEffectError`: `@ts-expect-error` で型エラーを確かめる行に、tsc の型エラーと重ねて出る

## Did not adopt

- 各層の公開 API を Promise<Result> のまま Effect を内側に閉じる形を全段で貫く: 層をまたぐ typed error の合成が起きず、Effect のコストだけ払う。変換点が 1 箇所にならない
- deps factory と default runtime の維持 (Layer / Context を使わない): 「DI を Effect に寄せる」方針と両立しない
- failure を Result object のまま E channel に入れる: catalog と wire の変換層が分散したまま残る
- `@effect/platform-bun` の `BunRuntime.runMain`: CLI のために package を抱える理由が無い
- RC を追従する: ADR-0009 §H の bypass を RC ごとに積み、audit trail が汚れる
- drizzle を廃止して Effect の SQL 層に置換する: better-auth の drizzleAdapter の要求で不成立
- hot path (canary、login-shortcut の `/`) だけ adapter を通さない: 変換点を adapter に閉じる均一性を優先し、request ごとの fiber 1 本と Promise 1 往復を受け入れる。計測で問題になった時点で `ManagedRuntime.runSyncExit` を使う同期版 adapter を足す
- request-scoped の `RequestContext` service: Guard と use-case は引数で足り、毎 request `getClientContext` を計算して provide するだけになる。`getClientContext(headers)` の直接呼び出しを維持する
- `Effect.log*` で既存の `console.warn` / `console.error` を全置換する: 出力行の形が変わり、ADR-0012 の運用契約 (log filter が JSON から `invitation_id` を抽出する) と、e2e / QA が拾う local の `[TEST] ...` 行が外れる。運用契約のある行は `Effect.sync(() => console.*)` のまま置く
- `auth.ts` から静的に辿れる module (`auth-plugins/*`、better-auth callback) が `runtime.ts` を import する: `runtime → auth-wiring → auth → plugins → runtime` の循環で `AuthApiLive` が TDZ になる。`initAuth(runtime)` で runtime を注入し、`AuthApiLive` は `auth-wiring.ts` に置く

## Consequences

- 認可入口と tx 制御の実 workerd と実 binding での確認 (QA-MR-11 の runtime 部分と QA-MR-03) は `deploy.yml` の preview smoke (`scripts/preview-smoke.sh`) が毎デプロイ自動で行う。手動で残るのはデプロイ後にブラウザで `/account` を触る QA-MR-11 の手順 2〜3 だけである
- session に応じた redirect (`authEntryRedirect`) は login-shortcut と同じく fail-open にし、障害時は SPA を返す
- TTL store の読み取りは 2s の timeout が attempt ごとに掛かるので、応答しない時の worst case は約 8.7s (4 attempt + backoff) になる
- `EmailSender` の 10s timeout は fiber を interrupt するだけで、Resend への HTTP は取り消せない。遅延して届いた送信は「`EmailError` を返したが送られた」になりうるため、呼び出し側は `EmailError` を再送の根拠にしない (retry を置かないのも同じ理由)
- `Transaction.run` の callback 内の program は別の root fiber で走り、外側の interrupt では止まらず commit まで進む (rollback するのは Fail / Die の時だけ)。tx を timeout や並列失敗で interrupt する呼び出し元を置く時は、interrupt の転送を足す
