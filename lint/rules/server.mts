import { currentDateCall } from "../engine/checks.mts";
import {
  type AstNode,
  enclosing,
  isMethodCall,
  propertiesOf,
  spelledPathOf,
  stringOf,
} from "../engine/ast.mts";
import { pathsOf } from "../engine/referent.mts";
import type { Rules } from "../engine/rule.mts";
import { SRC } from "./scopes.mts";

const isFirstArgumentOfUse = ({ parent, ...node }: AstNode) =>
  parent?.type === "CallExpression" &&
  isMethodCall(parent, "use") &&
  parent.arguments?.[0]?.start === node.start;

const RESPONSE_MODIFIERS: ReadonlySet<string> = new Set([
  "mergeCookies",
  "setHeader",
] satisfies (keyof typeof import("effect/http").HttpServerResponse)[]);

export const serverRules = {
  "no-or-else-succeed": {
    in: ["src/**", "web/src/**"],
    names: ["orElseSucceed"],
    message:
      "失敗を黙って成功の値に倒さない (orElseSucceed を使わない)。失敗は値で返すか、記録して型に残す",
    at: ["src/probe.ts", "web/src/probe.ts"],
    bad: "export const r = Effect.orElseSucceed;",
  },
  "app-env-only-in-sentry-options": {
    in: SRC,
    by: ["src/sentry-options.ts"],
    names: ["APP_ENV", "NODE_ENV"],
    message:
      "本番の code は自分が本番かどうかを知らない。src で APP_ENV を読むのは Sentry の環境名を決める src/sentry-options.ts だけで、NODE_ENV はどこも読まない (ADR-0021)",
    bad: [
      'export const secure = () => process.env.APP_ENV === "production";',
      'export const secure = () => process.env.NODE_ENV === "production";',
    ],
  },
  "run-in-transaction-only-in-transaction": {
    in: SRC,
    by: ["src/transaction.ts"],
    names: ["runInTransaction"],
    message:
      "transaction は Transaction.run で取る。runInTransaction を直接使うのは src/transaction.ts だけ (ADR-0012)",
    bad: "export const r = () => runInTransaction(async () => 1);",
  },
  "spa-api-path-only-in-contract": {
    in: SRC,
    by: ["src/**/*-contract.ts"],
    check: (report) => {
      const check = (node: AstNode) => {
        const text = stringOf(node);
        if (
          text !== undefined &&
          /^\/api\/(?!auth(\/|$))/.test(text) &&
          !(text === "/api/*" && isFirstArgumentOfUse(node))
        ) {
          report(node);
        }
      };
      return { Literal: check, TemplateLiteral: check };
    },
    message:
      "SPA の API (/api/auth 以外の /api/*) は Hono に直接登録せず、契約 (*-contract.ts) を handlers/*-http-api.ts で実装して mountSpaApi で載せる",
    bad: [
      'export const register = (app: { get(path: string): void }) => app.get("/api/account/memberships");',
      'export const register = (app: { all(path: string, handler: () => void): void }) => app.all("/api/*", () => {});',
    ],
    ok: 'export const register = (app: { use(path: string): void }) => app.use("/api/*");',
  },
  "no-raw-http-response-in-handlers": {
    in: ["src/handlers/**"],
    check: (report, context) => ({
      MemberExpression: (node) => {
        const touched = pathsOf(context, node)
          .map((path) => /(?:^|\.)HttpServerResponse\.(\w+)$/.exec(path)?.[1])
          .find((name) => name !== undefined);
        if (touched !== undefined && !RESPONSE_MODIFIERS.has(touched)) {
          report(node);
        }
      },
    }),
    message:
      "HttpApi の handler は HttpServerResponse を直接組まない (契約の応答の型を素通りしない)",
    at: "src/handlers/probe-http-api.ts",
    bad: `import { HttpServerResponse } from "effect/http";
export const r = HttpServerResponse.jsonUnsafe({});`,
  },
  "redirect-only-in-redirect-to": {
    in: SRC,
    by: ["src/handlers/redirect-to.ts", "src/auth-plugins/primary-auth.ts"],
    calls: [".redirect"],
    message:
      "転送は src/handlers/redirect-to.ts の redirectTo に URL か /auth/ から始まる path を渡す。Hono の redirect に文字列を直接渡さず、許可の検査で読んだ URL と移る先の URL を一致させる (ADR-0003、#871)",
    at: "src/handlers/probe.ts",
    bad: [
      "export const r = (ctx: { redirect(to: string): unknown }, to: string) => ctx.redirect(to);",
      "export const r = (c: { redirect(to: string): unknown }, to: string) => { const { redirect } = c; return redirect(to); };",
    ],
    ok: 'export const r = () => redirectTo(c, new URL("https://auth.taimei-code.com/account"));',
  },
  "repository-service-only-in-reading-transport": {
    in: ["src/handlers/**"],
    by: ["src/handlers/auth-entry-redirect.ts"],
    module: ["src/repositories"],
    message:
      "Transport は repository の service (src/repositories.ts) を値で import せず、guard の値を use-case か読み出しの関数に渡す (repository へ直接 write しない)。許した file は service を読み出しにだけ使う",
    bad: 'import { UserRepo } from "../repositories";',
  },
  "no-policy-or-transaction-in-transport": {
    in: ["src/handlers/**"],
    module: ["src/**/policy", "src/transaction", "db/transaction"],
    message:
      "Transport (handlers/) は policy 述語と transaction を持たない。認可は Guard、transaction は Use-case が受け持つ (ADR-0012)",
    bad: 'import * as policy from "../membership/policy";',
  },
  "no-audit-in-transport": {
    in: ["src/handlers/**"],
    module: ["src/audit/append"],
    message:
      "Transport (handlers/) は audit event を記帳しない。記帳は操作の成立を知る use-case が受け持ち、handler は要求の header を渡すだけ (ADR-0012)",
    bad: 'import * as audit from "../audit/append";',
  },
  "no-with-headers-in-http-api": {
    in: SRC,
    reads: ["HttpApiSchema.WithHeaders"],
    message:
      "HttpApiSchema.WithHeaders は複数の Set-Cookie を 1 本に連結するので使わない。better-auth の Set-Cookie は HttpEffect.appendPreResponseHandler で足す (request-http-api.ts の forwardSetCookies)",
    bad: "export const headers = HttpApiSchema.WithHeaders;",
  },
  "no-hand-written-error-body": {
    in: SRC,
    check: (report, context) => ({
      CallExpression: (node) => {
        const [body] = node.arguments ?? [];
        const [first] = propertiesOf(body);
        if (
          pathsOf(context, node.callee).includes("c.json") &&
          (first?.key?.name ?? "").startsWith("error")
        ) {
          report(node);
        }
      },
    }),
    message:
      "応答の失敗の body (c.json({ error: … })) を手で書かない。失敗の class の httpApiStatus と adapter が応答を作る",
    bad: 'export const r = (c: { json(body: unknown): unknown }) => c.json({ error: "x" });',
    ok: "export const r = (c: { json(body: unknown, status: number): unknown }, report: object) => c.json({ ...report }, 200);",
  },
  "repository-import-only-in-repositories": {
    in: SRC,
    by: ["src/repositories.ts", "src/id-generator.ts", "src/transaction.ts"],
    module: ["db/repositories/**", "db/transaction"],
    message:
      "Use-case は repository を src/repositories.ts の service で使う。db/repositories と db/transaction を値で import するのは repositories.ts・id-generator.ts・transaction.ts だけ",
    bad: 'import * as repo from "@/db/repositories/membership";',
  },
  "no-promise-all": {
    in: SRC,
    calls: ["Promise.all"],
    message: "Promise.all を直接呼ばない (Effect.all にそろえる)",
    bad: "export const r = () => Promise.all([1, 2]);",
  },
  "retry-only-where-repeating-is-harmless": {
    in: SRC,
    by: ["src/transaction.ts", "src/ttl-store-service.ts"],
    reads: ["Effect.retry", "Effect.retryOrElse"],
    message:
      "retry は、何度流しても結果の変わらない所にだけ置く。TTL store の読み取り (src/ttl-store-service.ts) と、待ち合いで取り消された transaction (src/transaction.ts) の 2 つである。計数やメールの送信をやり直すと、二重に数えるか 2 通届く (ADR-0017)",
    bad: "export const sent = Effect.retry(send, { times: 3 });",
  },
  "no-env-read-on-module-load": {
    in: SRC,
    check: (report) => ({
      MemberExpression: (node) => {
        if (
          spelledPathOf(node) === "process.env" &&
          enclosing(node, ({ type }) => type.includes("Function")) === undefined
        ) {
          report(node);
        }
      },
    }),
    message:
      "process.env は関数の中で読む。Workers の secret は最初の request で process.env に入るので、module の読み込みの時に読むと空になる (ADR-0011)",
    bad: "export const secret = process.env.AUTH_SECRET;",
    ok: "export const secret = () => process.env.AUTH_SECRET;",
  },
  "no-raw-request-clone": {
    in: SRC,
    reads: [".raw.clone"],
    message:
      "request の body は Hono の body cache (c.req.json など) で 1 度だけ読む。c.req.raw.clone() は body を 2 度読み、workerd で応答が止まる (ADR-0011)",
    bad: "export const body = (c: { req: { raw: Request } }) => c.req.raw.clone().json();",
  },
  "no-remounted-app-in-entries": {
    in: [
      "src/worker.ts",
      "testing/worker.ts",
      "testing/dev-worker.ts",
      "testing/staging-worker.ts",
      "testing/non-production-worker.ts",
      "testing/non-production-shell.ts",
      "testing/server.ts",
      "testing/bun-server.ts",
    ],
    calls: [".route", ".fire"],
    message:
      "入口は buildApp が返した app をそのまま使う。Hono の route で別の app に載せ替えるか fire を呼ぶと、要求が client の IP の置き直しを通らない (ADR-0021)",
    bad: 'export const mounted = (outer: any, app: any) => outer.route("/", app);',
  },
  "fork-detach-only-in-background": {
    in: SRC,
    by: ["src/background.ts"],
    reads: ["Effect.forkDetach"],
    message:
      "応答の後まで続ける処理は runInBackground で切り離す。fiber を切り離す (Effect.forkDetach) のは src/background.ts だけ",
    bad: "export const forked = Effect.forkDetach(Effect.void);",
  },
  "sentry-capture-only-in-sentry-facade": {
    in: SRC,
    by: ["src/sentry.ts", "src/handlers/client-facing-error.ts"],
    calls: ["Sentry.captureException", "Sentry.captureMessage"],
    message:
      "Sentry の facade を直接呼ぶのは src/sentry.ts と settleCause (client-facing-error.ts) だけ。ほかは src/sentry.ts の captureException・captureMessage を使う",
    bad: "export const r = (e: unknown) => Sentry.captureException(e);",
  },
  "sentry-sdk-import-only-in-init-files": {
    in: ["src/**", "testing/**"],
    by: ["src/sentry-cloudflare.ts", "src/worker.ts", "testing/sentry-bun.ts"],
    valueImport: /^@sentry\//,
    message:
      "Sentry の SDK を import するのは runtime ごとの初期化 file と worker.ts だけ (共通の sentry.ts から import すると Workers の bundle に @sentry/bun が混ざる)",
    at: ["src/probe.ts", "testing/probe.ts"],
    bad: 'import * as Sentry from "@sentry/bun";',
  },
  "security-notification-only-in-notifiers": {
    in: SRC,
    by: ["src/mfa/notification-adapter.ts", "src/passkey/notify-passkey-change.ts"],
    calls: [".sendSecurityNotice"],
    message:
      "MFA とパスキーの通知メールを送るのは src/mfa/notification-adapter.ts と src/passkey/notify-passkey-change.ts だけ (要求の応答は notifyInBackground で送信を待たず、送れなかった時は Sentry に残す)",
    bad: "export const r = (sender: { sendSecurityNotice(): void }) => sender.sendSecurityNotice();",
  },
  "mail-link-only-through-account-page-url": {
    in: ["src/email/**"],
    by: ["src/email/__tests__/**"],
    anyModule: [{ from: "src/email/settings", names: ["getAppUrl"] }],
    message:
      "メールの本文に載せる auth ホストの URL は、email/settings.ts の accountPageUrl に src/account-paths.ts の定数を渡して作る。getAppUrl に path の文字列を継ぐと、route に無い行き先を書いても型が通る (#857)",
    bad: 'import { getAppUrl } from "./settings";',
  },
  "audit-append-only-in-append": {
    in: SRC,
    by: ["src/audit/append.ts"],
    calls: [".appendAuditLog", ".appendAuditLogs"],
    message: "audit log を書き込むのは src/audit/append.ts の 2 つの入口だけ",
    bad: "export const write = repo.appendAuditLog;",
  },
  "no-effect-ignore": {
    in: SRC,
    reads: ["Effect.ignore"],
    message:
      "失敗を黙って捨てない (Effect.ignore を使わない)。値に倒すなら captureCauseAs で記録する",
    bad: "export const ignored = Effect.ignore;",
  },
  "log-error-only-in-email-sender": {
    in: SRC,
    by: ["src/email/sender.ts"],
    reads: ["Effect.logError"],
    message: "logError だけで失敗を握らない。Effect.logError を使うのは src/email/sender.ts だけ",
    bad: 'export const r = Effect.logError("x");',
  },
  "capture-cause-only-in-listed-files": {
    in: SRC,
    by: [
      "src/account/delete-account.ts",
      "src/audit/append.ts",
      "src/auth-plugins/mfa-challenge.ts",
      "src/auth-plugins/sign-in-observer.ts",
      "src/background.ts",
      "src/invitation/create.ts",
      "src/email/notify-in-background.ts",
      "src/membership/guard.ts",
      "src/mfa/disable-attempt-budget.ts",
      "src/mfa/totp/activate-mfa.ts",
      "src/mfa/totp/login-challenge.ts",
      "src/sentry.ts",
      "src/session-check.ts",
      "src/transaction.ts",
    ],
    invokes: ["captureCause"],
    message:
      "captureCause を直接呼ぶのは fail-closed か void の経路の決まった file だけ。値に倒す経路は captureCauseAs を使う",
    bad: "export const r = captureCause({ cause: 1 });",
  },
  "settle-cause-only-in-adapters": {
    in: SRC,
    by: [
      "src/handlers/reporter-http-api.ts",
      "src/handlers/run-route.ts",
      "src/auth.ts",
      "src/app.ts",
    ],
    invokes: ["settleCause", "captureThrown"],
    message:
      "failure と defect を client-facing の応答と Sentry への報告に分けるのは adapter (run-route)、HttpApi の reporter (reporter-http-api.ts)、better-auth の結線 (auth.ts・app.ts) だけ",
    bad: "export const r = settleCause(1);",
  },
  "error-reporter-only-in-reporter-http-api": {
    in: SRC,
    by: ["src/handlers/reporter-http-api.ts"],
    names: ["ErrorReporter"],
    message:
      "HttpApi の handler は Sentry への報告を httpApiErrorReporterLayer (reporter-http-api.ts) で登録する。ErrorReporter を直に使うと、元の失敗を Error に作り直す reporter (ErrorReporter.make) や、Sentry に送らない reporter を登録できてしまう",
    bad: "export const r = ErrorReporter.make(() => {});",
  },
  "to-web-handler-only-in-web-handler-http-api": {
    in: ["src/**", "testing/**"],
    by: ["src/handlers/web-handler-http-api.ts"],
    reads: [".toWebHandler", ".toWebHandlerWith", ".toWebHandlerLayer", ".toWebHandlerLayerWith"],
    names: ["toWebHandler", "toWebHandlerWith", "toWebHandlerLayer", "toWebHandlerLayerWith"],
    message:
      "HttpApi の契約を web handler にするのは httpApiResponder (web-handler-http-api.ts) だけ。HttpRouter と HttpEffect の toWebHandler の仲間を直に呼ぶと、request ごとの services、Sentry への報告、Layer を当てる順番が handler ごとに分かれる",
    at: ["src/probe.ts", "testing/probe.ts"],
    bad: [
      "export const h = HttpRouter.toWebHandler(routes);",
      "export const h = router.toWebHandler(routes);",
      "export const h = router.toWebHandlerLayerWith(routes);",
      "export const h = toWebHandler(routes);",
      "export const h = toWebHandlerLayerWith(routes);",
      'export const h = router["toWebHandler"](routes);',
      'export const h = router["toWebHandlerLayerWith"](routes);',
    ],
  },
  "parse-client-facing-error-only-in-client-facing-error": {
    in: SRC,
    by: ["src/handlers/client-facing-error.ts"],
    names: ["parseClientFacingError"],
    message:
      "失敗が client-facing かを判定するのは settleCause (client-facing-error.ts) だけ。parseClientFacingError を直に呼ぶと、client に返す失敗と Sentry に送る失敗の分け方が呼び出し元ごとに分かれる",
    bad: "export const c = parseClientFacingError(e);",
  },
  "tagged-error-only-in-failure": {
    in: SRC,
    by: ["src/failure.ts"],
    reads: ["Schema.TaggedError"],
    message:
      "client に出る失敗の class は src/failure.ts の failure() で作る (status が必須で、表に無い status は型エラーになる)。Schema.TaggedError を直接書かない",
    bad: 'export class Probe extends Schema.TaggedError<Probe>()("Probe", {}) {}',
  },
  "failure-only-in-failures-and-domain-errors": {
    in: SRC,
    by: ["src/failures.ts", "src/*/errors.ts"],
    select: "CallExpression[callee.name='failure']",
    message:
      "失敗の class の置き場は 2 つ: どの domain にも属さない失敗は src/failures.ts、domain の不変条件が破れた失敗はその domain の errors.ts。ほかの domain は、その errors.ts から import する",
    bad: 'export const Gone = failure("Gone", 404);',
  },
  "boundary-error-construction-only-in-errors": {
    in: SRC,
    invokes: ["DbError", "AuthApiError", "TtlStoreError", "EmailError"],
    message:
      "サードパーティ境界の失敗 (DbError・AuthApiError・TtlStoreError・EmailError) を作るのは src/errors.ts だけ。producer は tryDb・tryAuthApi・tryTtlStore・tryEmail と timeoutAsBoundary を使う",
    bad: "export const failed = new EmailError({ cause: 1 });",
  },
  "effect-run-only-in-listed-files": {
    in: SRC,
    by: [
      "src/handlers/run-route.ts",
      "src/transaction.ts",
      "src/background.ts",
      "src/auth.ts",
      "src/auth-plugins/primary-auth.ts",
      "src/ttl-store-better-auth.ts",
    ],
    reads: [
      ".runPromise",
      ".runPromiseExit",
      ".runPromiseWith",
      ".runPromiseExitWith",
      ".runFork",
      ".runForkWith",
      ".runSync",
      ".runSyncExit",
      ".runCallback",
    ],
    message:
      "Effect を走らせ、failure と defect を応答に変えるのは adapter (runRoute・runMiddleware) だけ。ほかに走らせてよいのは、runtime の外から呼ばれる口 (transaction の callback、切り離した fiber、better-auth の hook) の file だけ。program は Effect を返す",
    bad: "export const run = (runtime: { runPromise: (effect: unknown) => unknown }, effect: unknown) => runtime.runPromise(effect);",
  },
  "clock-and-id-only-in-services": {
    in: SRC,
    by: ["src/kv-store.do.ts", "src/kv-store.memory.ts", "src/id-generator.ts"],
    reads: ["Date.now", "performance.now", "crypto.randomUUID", "Math.random"],
    check: currentDateCall,
    message:
      "時刻は Clock.currentTimeMillis (test が差し替える)、ID は src/id-generator.ts の関数から取る。Date.now・引数の無い new Date・new の無い Date・performance.now・crypto.randomUUID・Math.random を書けるのは、Effect の外で動く TTL store の driver と id-generator.ts だけ",
    bad: [
      "export const now = () => Date.now();",
      "export const now = () => Date();",
      "export const now = () => performance.now();",
      "export const id = () => crypto.randomUUID();",
    ],
  },
  "ttl-store-driver-import-only-in-entry-files": {
    in: SRC,
    by: ["src/worker.ts", "src/boot.ts"],
    module: ["src/ttl-store", "src/kv-store.do", "src/kv-store.memory", "db/testing/ttl-store"],
    message:
      "TTL store は TtlStore の service で使う。driver (ttl-store・kv-store.*) を値で import して結線するのは entry (worker.ts・boot.ts) だけ",
    at: "src/account/probe.ts",
    bad: 'import * as driver from "../kv-store.memory";',
  },
  "membership-write-only-in-apply-change": {
    in: SRC,
    by: ["src/membership/apply-change.ts"],
    calls: [
      ".insertMembership",
      ".updateMembershipRole",
      ".deleteMembership",
      ".removeMembershipsOfCompany",
    ],
    message: "membership 行の増減と role の変更は src/membership/apply-change.ts だけが呼ぶ",
    bad: "export const r = (repo: { insertMembership(): void }) => repo.insertMembership();",
  },
  "invitation-status-only-in-invitation-policy": {
    in: ["src/**", "web/src/**", "management/**"],
    by: ["src/invitation/policy.ts"],
    text: /^(PENDING|ACCEPTED|REVOKED)$/,
    message:
      "招待の状態 (PENDING・ACCEPTED・REVOKED) の文字列を書くのは src/invitation/policy.ts だけ (「受諾できる」の判定を isAcceptableAt に集める。SQL 側の acceptableAt との向きは policy.test.ts が揃える)",
    at: ["src/probe.ts", "web/src/probe.ts"],
    bad: 'export const pending = (status: string) => status === "PENDING";',
  },
  "invitation-token-key-only-in-sign-in-params-and-accept-path": {
    in: ["src/**", "web/src/**"],
    by: ["src/invitation/accept-path.ts"],
    text: /invitation_token/,
    message:
      "招待の token を query から読むのは src/sign-in-params.ts と src/invitation/accept-path.ts だけ。通常のログインの値は SignInPurpose で絞り、メールの callback からは invitationTokenOf で読む",
    at: ["src/probe.ts", "web/src/probe.ts"],
    bad: 'export const token = (url: URL) => url.searchParams.get("invitation_token");',
  },
  "company-activation-status-only-in-active-company": {
    in: ["src/**", "db/**", "web/src/**", "management/**", "testing/**"],
    by: ["db/schema.ts", "db/enums.ts", "db/active-company.ts", "src/company/policy.ts"],
    text: /^(ACTIVE|DELETED)$|activation_status/,
    message:
      "事業所の状態 (ACTIVE・DELETED・activation_status) の文字列を書くのは db/active-company.ts (SQL) と src/company/policy.ts (TypeScript) だけ (使える事業所への所属の判定を 1 つの定義にする。2 つの向きは policy.test.ts が揃える)",
    at: ["db/probe.ts", "src/probe.ts"],
    bad: 'export const isActive = (status: string) => status === "ACTIVE";',
  },
  "last-used-company-write-only-in-current-company": {
    in: SRC,
    by: ["src/membership/current-company.ts"],
    calls: [".updateUserLastUsedCompany", ".reassignLastUsedCompanyAfterLeaving"],
    message: "現在の事業所の書き込みは src/membership/current-company.ts だけが呼ぶ",
    bad: "export const r = (repo: { updateUserLastUsedCompany(): void }) => repo.updateUserLastUsedCompany();",
  },
  "last-used-company-column-only-in-listed-files": {
    in: ["src/**", "testing/**", "management/**"],
    by: [
      "src/membership/current-company.ts",
      "src/membership/guard.ts",
      "src/account/actor-contract.ts",
      "src/feature-flags.ts",
      "src/auth.ts",
      "testing/chosen-account.ts",
      "testing/create-signed-in-user.ts",
    ],
    names: ["lastUsedCompanyId"],
    message:
      "user 行の lastUsedCompanyId を読めるのは、現在の事業所の書き込みと Actor を作る file だけ。現在の事業所と role は currentCompanyMembersOf の current の組で受け取る (組が無い所属の無い事業所を、事業所として返さないため)",
    at: ["testing/probe.ts", "src/probe.ts"],
    bad: "export const r = (row: { lastUsedCompanyId: string | null }) => row.lastUsedCompanyId;",
  },
  "no-hono-in-guard": {
    in: [
      "src/membership/guard.ts",
      "src/membership/policy.ts",
      "src/invitation/accept.ts",
      "src/invitation/policy.ts",
    ],
    text: /^hono(\/.*)?$/,
    message: "Guard 層は型も値も hono を import しない (Hono に依存しない操作単位の認可)",
    at: ["src/invitation/accept.ts", "src/membership/guard.ts"],
    bad: 'import type { Context } from "hono";',
  },
  "account-deletion-only-in-delete-account": {
    in: SRC,
    by: ["src/account/delete-account.ts"],
    names: ["findCompaniesBlockingUserDeletion", "lockCompaniesOfUser"],
    calls: [".deleteUser"],
    message:
      "退会の判定 (sole OWNER の検査と 所属する事業所の行の lock) と user の削除を呼ぶのは delete-account.ts だけ",
    bad: [
      'export const r = findCompaniesBlockingUserDeletion("u");',
      "export const r = repo.deleteUser(userId);",
    ],
  },
  "delete-account-only-in-delete-account-and-orphan": {
    in: SRC,
    by: ["src/account/delete-account.ts", "src/account/orphan.ts"],
    invokes: ["deleteAccount"],
    message: "deleteAccount を呼ぶのは delete-account.ts と orphan.ts だけ",
    bad: 'export const r = deleteAccount("u");',
  },
  "health-ping-only-in-probe": {
    in: SRC,
    by: ["src/health/probe.ts"],
    calls: [".pingDatabase", ".ping"],
    message: "/health の probe (pingDatabase・ping) を呼ぶのは src/health/probe.ts だけ",
    bad: "export const r = (db: { ping(): void }) => db.ping();",
  },
  "no-catch-in-health-drivers": {
    in: ["db/repositories/health.ts", "src/ttl-store.ts"],
    select: "CatchClause, Identifier[name=/^catch/]",
    message:
      "health の repository と driver は失敗を握らない (catch を書かない)。失敗は probe が受ける",
    at: ["src/ttl-store.ts", "db/repositories/health.ts"],
    bad: "export const ping = async () => { try { await Promise.resolve(); } catch { return; } };",
  },
  "health-route-only-in-health-handler": {
    in: ["src/app.ts"],
    anyModule: ["src/repositories", "src/ttl-store-service"],
    check: (report, context) => ({
      CallExpression: (node) => {
        if (
          pathsOf(context, node.callee).includes("app.get") &&
          stringOf(node.arguments?.[0]) === "/health"
        ) {
          report(node);
        }
      },
    }),
    message:
      "app.ts は /health を handlers/health に任せ、route を直接書かず、probe の service (repositories・ttl-store-service) を触らない",
    bad: [
      'export const r = (app: { get(path: string): void }) => app.get("/health");',
      'import { HealthRepo } from "./repositories";',
    ],
  },
  "consumer-api-mount-only-for-http-entries": {
    in: SRC,
    by: ["src/handlers/consumer-http-api.ts"],
    names: ["mountConsumerApi"],
    message:
      "src の中では、consumer の API を Hono の route に載せない (載せる口は testing/ の本番以外の HTTP の入口だけが使う)。src の公開の route に載せると、インターネットから checkMemberships が呼べる (ADR-0035 の Decision 2)",
    bad: 'import { mountConsumerApi } from "./handlers/consumer-http-api";',
  },
  "consumer-api-responder-only-in-named-entrypoint": {
    in: ["src/**", "testing/**"],
    by: ["src/handlers/consumer-http-api.ts", "src/worker.ts"],
    names: ["consumerApiResponder"],
    message:
      "consumer の API の handler を要求に当てるのは、名前付き entrypoint を作る src/worker.ts だけ。公開の default export で当てると、インターネットから届く (ADR-0035 の Decision 2)",
    at: ["testing/probe.ts", "src/probe.ts"],
    bad: "export const respond = consumerApiResponder();",
  },
  "worker-entry-checks-no-caller": {
    in: [
      "src/worker.ts",
      "testing/worker.ts",
      "testing/dev-worker.ts",
      "testing/staging-worker.ts",
      "testing/non-production-worker.ts",
    ],
    names: ["props"],
    text: /^props$/,
    message:
      "Worker の入口は ctx.props で呼び出し元を確かめない。信頼の境界は Cloudflare の account で、名前付き entrypoint に届くこと自体が binding を張った Worker からの呼び出しを示す (ADR-0035 の Decision 3)",
    at: ["testing/worker.ts", "src/worker.ts", "testing/non-production-worker.ts"],
    bad: [
      "export const callerOf = (ctx: { props: unknown }) => ctx.props;",
      'export const key = "props";',
    ],
  },
} satisfies Rules;
