import {
  type AstNode,
  calleeNameOf,
  isMethodCall,
  propertyNamed,
  spelledPathOf,
  stringOf,
} from "../engine/ast.mts";
import { onCall } from "../engine/checks.mts";
import { namedImport } from "../engine/imports.mts";
import { refersToGlobal } from "../engine/referent.mts";
import type { Rules } from "../engine/rule.mts";
import { E2E, REPO, TESTING } from "./scopes.mts";

const DIALOG_ROLES = new Set(["dialog", "alertdialog"]);

const isPassedToOutsideProductionCheck = (read: AstNode | undefined) => {
  const call = read?.parent;
  return (
    spelledPathOf(read) === "process.env.APP_ENV" &&
    call?.type === "CallExpression" &&
    calleeNameOf(call.callee) === "isOutsideProduction" &&
    call.arguments?.length === 1
  );
};

export const testingRules = {
  "app-env-only-in-outside-production-check": {
    in: TESTING,
    by: ["testing/serve-only-outside-production.ts", "testing/servers.ts"],
    check: (report) => ({
      Identifier: (node) => {
        if (node.name === "APP_ENV" && !isPassedToOutsideProductionCheck(node.parent)) {
          report(node);
        }
      },
    }),
    message:
      "testing/ で APP_ENV を扱うのは、判定の file、isOutsideProduction に渡す行、e2e の server へ渡す env を作る servers.ts だけ (ADR-0021)",
    bad: [
      'export const production = process.env.APP_ENV === "production";',
      "export const { APP_ENV } = process.env;",
      'export const env = { ...process.env, APP_ENV: "development" };',
    ],
    ok: "if (!isOutsideProduction(process.env.APP_ENV)) { process.exit(1); }",
  },
  "test-db-layer-only-in-db-suite": {
    in: ["src/**/__tests__/**", "testing/**/__tests__/**", "management/**/__tests__/**"],
    tests: true,
    by: ["src/__tests__/scenario.ts", "src/__tests__/test-db.ts"],
    names: ["testDbLayer"],
    message:
      "DB の行を作る試験は src/__tests__/scenario.ts の dbSuite で書く。dbSuite が DB に届くかを確かめ、試験の前後に行を消す",
    bad: 'import { testDbLayer } from "./test-db";',
  },
  "no-sleep-in-server-tests": {
    in: ["src/**/__tests__/**"],
    tests: true,
    by: [
      "src/__tests__/better-auth-assumptions.test.ts",
      "src/handlers/__tests__/passkey-registration.test.ts",
      "src/handlers/__tests__/run-route.test.ts",
    ],
    calls: ["Effect.sleep", "Bun.sleep", "Effect.delay", "Effect.timeoutOption"],
    message:
      "相手が lock で止まるのを待つ時は test-layers.ts の untilBlocked・reachedOrBlocked・twoMeetOrBlock、時間切れは TestClock で進める。決めた時間を待つ試験は、遅い runner で落ちる (deadlock の試験が落ちた)",
    at: "src/__tests__/probe.race.test.ts",
    bad: [
      'export const skip = step.pipe(Effect.timeoutOption("500 millis"));',
      'export const wait = Effect.sleep("50 millis");',
      "export const wait = () => Bun.sleep(50);",
    ],
  },
  "no-module-mock": {
    in: REPO,
    tests: true,
    by: ["src/__tests__/kv-store-do.test.ts"],
    reads: ["mock.module"],
    message:
      "依存は test Layer で差し替える。mock.module は同じ process のほかの試験にも効く。例外は workerd にしか無い module を差し替える kv-store-do.test.ts だけ (ADR-0017)",
    bad: 'await mock.module("../auth", () => ({}));',
  },
  "create-user-only-in-test-user-use-case": {
    in: ["src/**", "db/**", "web/src/**", "e2e/**", "management/**", "packages/**", "testing/**"],
    by: ["src/auth-wiring.ts", "testing/create-signed-in-user.ts"],
    invokes: ["createUser"],
    message:
      "AuthApi.createUser を呼ぶのは、試験の利用者を作る use-case (testing/create-signed-in-user.ts) だけ (ADR-0020)",
    at: ["testing/probe.ts", "src/probe.ts"],
    bad: "export const r = (api: { createUser(): void }) => api.createUser();",
  },
  "current-company-write-only-in-testing-use-cases": {
    in: TESTING,
    by: ["testing/create-signed-in-user.ts", "testing/set-current-company.ts"],
    invokes: ["applyRemoval", "applyCompanyRemoval", "switchCurrentCompany"],
    calls: [".updateUserLastUsedCompany"],
    message:
      "試験の module で現在の事業所を書き換えるのは、試験の利用者を作る use-case と現在の事業所を切り替える use-case だけ (ADR-0020)",
    bad: 'export const r = switchCurrentCompany({ userId: "u", companyId: "c" });',
  },
  "membership-only-through-use-cases-in-testing": {
    in: TESTING,
    invokes: ["applyJoin"],
    calls: [".insertMembership"],
    message:
      "試験の module は所属を直接書かない。所属は事業所の作成か、その事業所の OWNER の招待と受諾の use-case で作る (既存の事業所に入れる時も別の OWNER を足さず、不変条件の検査を通すため。ADR-0020 の Decision 4)",
    bad: [
      'export const r = applyJoin(t, { id: "m", userId: "u", companyId: "c", role: "OWNER" });',
      "export const r = repo.insertMembership(row);",
    ],
  },
  "local-flag-store-entry-only-from-compose": {
    in: REPO,
    target: /^testing\/dev-worker(\.ts)?$/,
    message:
      "フィーチャーフラグを wrangler の手元の置き場で評価する入口 testing/dev-worker.ts は、開発環境の compose だけが起動する。ほかの file はこの入口を import しない (ADR-0030 の Decision 6)",
    at: "testing/worker.ts",
    bad: 'export { default, KvStore } from "./dev-worker";',
  },
  "consumer-api-over-http-only-in-consumer-entries": {
    in: TESTING,
    by: ["testing/server.ts", "testing/dev-worker.ts", "testing/consumer-api-over-http.ts"],
    target: /^(testing\/consumer-api-over-http|src\/handlers\/consumer-http-api)(\.ts)?$/,
    message:
      "consumer の API を HTTP に載せるのは、consumer app が URL で呼ぶ 2 つの入口 (Bun の試験の環境 server.ts、開発環境 dev-worker.ts) だけ。staging に載せると、公開の host から届かないことを staging で確かめられなくなる (ADR-0035)",
    bad: 'import "./consumer-api-over-http";',
  },
  "entry-passes-no-fake-flagship": {
    in: ["testing/dev-worker.ts", "testing/server.ts"],
    target: /^testing\/feature-flags(\.ts)?$/,
    message:
      "開発環境の入口 testing/dev-worker.ts と試験の環境の入口 testing/server.ts は Flagship の偽物を渡さない。開発環境は本番と同じ評価の実装で wrangler の手元の置き場を読み、試験の環境は featureFlagsAllOff ですべての flag を未公開にする (ADR-0030 の Decision 6)",
    at: ["testing/server.ts", "testing/dev-worker.ts"],
    bad: 'import { fakeFlagship } from "./feature-flags";',
  },
  "unknown-record-schema-only-in-config-invariant-helpers": {
    in: ["src/**/__tests__/**", "testing/**"],
    by: ["src/__tests__/config-invariant-helpers.ts"],
    tests: true,
    check: (report, context) => ({
      CallExpression: (node) => {
        const written = context.sourceCode.getText(node).replace(/\s/g, "");
        if (written === "Schema.Record(Schema.String,Schema.Unknown)") {
          report(node);
        }
      },
    }),
    message:
      "試験で key を落とさずに受ける schema は src/__tests__/config-invariant-helpers.ts の UnknownRecord (decodeUnknownRecord) を使う。同じ schema を別の名前で作らない",
    at: ["testing/probe.ts", "src/__tests__/probe.ts"],
    bad: "export const Body = Schema.Record(Schema.String, Schema.Unknown);",
  },
  "fetch-stub-only-in-live-runner": {
    in: ["src/**/__tests__/**", "testing/**", "web/**/__tests__/**", "packages/**/__tests__/**"],
    tests: true,
    by: ["src/__tests__/live-runner.ts", "web/src/shared/__tests__/screen.ts"],
    names: ["preconnect"],
    message:
      "fetch の偽物は範囲ごとの fetchStub (src・testing は src/__tests__/live-runner.ts、web は web/src/shared/__tests__/screen.ts) で作る。preconnect を足して typeof fetch に合わせる書き方を各 file で繰り返さない",
    at: [
      "testing/probe.ts",
      "src/__tests__/probe.ts",
      "web/__tests__/probe.ts",
      "packages/__tests__/probe.ts",
    ],
    bad: "export const f = Object.assign(async () => new Response(), { preconnect: fetch.preconnect });",
  },
  "global-fetch-swap-only-in-shared-fake": {
    in: ["web/**/__tests__/**"],
    by: ["web/src/shared/__tests__/screen.ts"],
    tests: true,
    check: (report, context) => ({
      AssignmentExpression: (node) => {
        if (node.left?.type === "MemberExpression" && refersToGlobal(context, node.left, "fetch")) {
          report(node);
        }
      },
    }),
    message:
      "web の試験が globalThis.fetch を差し替えるのは、web/src/shared/__tests__/screen.ts の wire だけ。Scope が閉じる時に元へ戻すので、戻し忘れて次の試験に漏れない",
    bad: "globalThis.fetch = fetch;",
  },
  "spa-http-client-layer-only-in-screen-in-tests": {
    in: ["web/**/__tests__/**"],
    by: ["web/src/shared/__tests__/screen.ts"],
    tests: true,
    reads: ["SpaHttpClient.layer"],
    message:
      "web の試験の偽の HTTP は web/src/shared/__tests__/screen.ts の wire 1 つにする。要求を返す・止める・数える・body を読む操作が要る時は wire に足し、試験ごとに SpaHttpClient の Layer を組まない (偽物が増えると、契約の decode と送る header を通らない試験ができる)",
    at: "web/src/probe/__tests__/probe.ts",
    bad: 'export const layer = SpaHttpClient.layer("http://localhost");',
  },
  "page-tests-only-through-screen": {
    in: ["web/**/__tests__/**"],
    by: [
      "web/src/shared/__tests__/shared-views.test.ts",
      "web/non-production/__tests__/DevHome.scene.test.ts",
    ],
    tests: true,
    check: [
      namedImport("effect/ui/testing", ["Scene", "Story"]),
      namedImport("effect/ui/html/testing", ["HtmlScene"]),
    ],
    message:
      "画面の試験は web/src/shared/__tests__/screen.ts の screenOf で page を偽の HTTP の上に開き、画面・送った要求・知らせた event だけを見る。内部の Model と Message を見る Story と Scene は、API を呼ばない view の部品の試験 (shared-views.test.ts と、server が props を渡す開発者ホーム) だけが使う (ADR-0036)",
    at: "web/src/probe/__tests__/probe.ts",
    bad: [
      'import { Story } from "effect/ui/testing";',
      'import { Scene } from "effect/ui/testing";',
      'import { HtmlScene } from "effect/ui/html/testing";',
    ],
    ok: 'import { HtmlPlay } from "effect/ui/html/testing";',
  },
  "e2e-test-only-from-helpers": {
    in: E2E,
    by: ["e2e/helpers.ts"],
    check: namedImport("@playwright/test", ["test", "default"]),
    message:
      "e2e の test は helpers.ts から import する。Playwright の test を直接使うと、test ごとの client IP が付かず、IP ごとの回数の枠 (magic link は 1 分に 5 回) を並行する test が分け合って、429 で落ちたり落ちなかったりする",
    bad: ['import { test } from "@playwright/test";', 'import test from "@playwright/test";'],
    ok: 'import { expect } from "@playwright/test";',
  },
  "clear-cookies-only-in-helpers": {
    in: E2E,
    by: ["e2e/helpers.ts"],
    reads: [".clearCookies"],
    message:
      "cookie を消すのは helpers.ts の discardSession (画面を閉じてから消す) か expireSessionUnderOpenPage (開いた画面の session が切れる spec)。画面の要求が飛んでいる間に消すと、401 を受けた SPA が自分でログイン画面へ移り、次の page.goto が net::ERR_ABORTED で落ちたり落ちなかったりする",
    bad: "browser.context.clearCookies();",
  },
  "page-route-only-in-contract-mock": {
    in: E2E,
    by: ["e2e/contract-mock.ts"],
    calls: ["page.route", "context.route"],
    message:
      "SPA の API のモックは contract-mock.ts の routeEndpoint で張る (path と method を契約から取る)。契約の外の応答は routeOutsideContract で張る",
    bad: 'browser.page.route("/api");',
  },
  "feature-flag-switch-only-in-helpers": {
    in: E2E,
    by: ["e2e/helpers.ts"],
    text: /\/feature-flags/,
    message:
      "フィーチャーフラグは helpers.ts の test の fixture featureFlags の on・off・onlyFor で切り替える (試験 API の body の形を spec ごとに書かず、fixture が test の後に既定へ戻す)",
    bad: "export const path = `/testing/v1/feature-flags`;",
  },
  "login-links-only-in-helpers": {
    in: E2E,
    by: ["e2e/helpers.ts"],
    text: /\/login-links/,
    message:
      "ログインは helpers.ts の signInWithMagicLink で行う (e2e 専用の試験 API から URL を取って開く)。ログイン画面から Magic Link を送るのは、その画面を確かめる spec だけ (signInThroughMagicLinkForm)",
    bad: 'export const path = "/testing/v1/login-links";',
  },
  "session-age-only-in-helpers": {
    in: E2E,
    by: ["e2e/helpers.ts"],
    text: /\/session-age/,
    message:
      "session を古くするのは helpers.ts の agePastReauthenticationWindow で行う (e2e 専用の試験 API の path と body の形を spec ごとに書かない)",
    bad: 'export const path = "/testing/v1/session-age";',
  },
  "dialog-found-by-name": {
    in: E2E,
    check: onCall((call) => {
      const [role, options] = call.arguments ?? [];
      const isNamed = propertyNamed(options, "name") !== undefined;
      return isMethodCall(call, "getByRole") && DIALOG_ROLES.has(stringOf(role) ?? "") && !isNamed
        ? [call]
        : [];
    }),
    message:
      'dialog は page.getByRole("dialog", { name: "見出し" }) と、見出しの名前を付けて探す。effect/ui の通知も dialog か alertdialog の role を持つので、名前が無いと、通知が出ている間は通知と取り違える。通知は helpers.ts の noticeText で探す',
    bad: [
      'export const dialog = (page: any) => page.getByRole("dialog");',
      'export const dialog = (page: any) => page.getByRole("alertdialog");',
    ],
    ok: 'export const dialog = (page: any) => page.getByRole("dialog", { name: "退会の確認" });',
  },
  "page-scroll-lock-only-in-helpers": {
    in: E2E,
    by: ["e2e/helpers.ts"],
    text: /^overflow(?:-?[xy])?$/i,
    reads: [".overflow", ".overflowX", ".overflowY"],
    message:
      "dialog が背景の scroll を止めているかは helpers.ts の expectPageScrollLocked で確かめる。overflow: hidden を <html> と <body> のどちらに掛けるかは effect/ui の kit が決めるので、片方だけを見ると、止めたままでも通る",
    bad: ['export const property = "overflow-y";', "export const vertical = style.overflowY;"],
  },
  "declared-failure-only-in-contract-mock": {
    in: E2E,
    by: ["e2e/contract-mock.ts"],
    names: ["_tag"],
    message:
      "契約で宣言した失敗の応答は contract-mock.ts の declaredFailure で作る (契約を変えると、モックを作る所で throw する)。契約に無い応答 (body の無い 500、遅延、abort) は応答だけを手で書く",
    bad: 'export const body = { _tag: "LastOwner" };',
  },
  "no-fixme-in-e2e": {
    in: E2E,
    reads: ["test.fixme"],
    message: "e2e の spec に test.fixme を書かない。直すか消す",
    bad: 'test.fixme("x", async () => {});',
  },
  "no-process-cwd-in-e2e": {
    in: ["e2e/**", "playwright.config.ts"],
    calls: ["process.cwd"],
    message:
      "e2e の path は process.cwd() から組まない。実行する dir に依らない path で書く (起動する process の cwd は repo の root と限らない)",
    at: ["playwright.config.ts", "e2e/probe.ts"],
    bad: "export const root = process.cwd();",
  },
  "no-effect-in-e2e": {
    in: E2E,
    tests: true,
    packages: ["effect"],
    message:
      "e2e は effect を直接 import しない。モックの path と失敗の応答は e2e/contract-mock.ts で契約から作る (docs/adr/0017-effect-v4-full-adoption.md)",
    bad: 'import "effect";',
  },
} satisfies Rules;
