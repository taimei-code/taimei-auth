import { type AstNode, stringOf } from "../engine/ast.mts";
import type { Rules } from "../engine/rule.mts";
import {
  WEB,
  WEB_SRC,
  EFFECT_UI_TEST_RUNNERS,
  WEB_EFFECT_SUBPATHS_FOR_SCREENS,
  WEB_EFFECT_SUBPATHS_FOR_TESTS,
} from "./scopes.mts";
import {
  ANNOUNCED_CHANGES,
  MFA_CHANGES,
  PASSKEY_CHANGES,
  caughtTagsOf,
  COMPANY_OPERATIONS,
  companyOperationOutsideExclusion,
  isSettledElsewhere,
  SPA_HTTP_CLIENT_MODULE,
} from "./web-data-checks.mts";

const WEB_EFFECT_SUBPATHS = [...WEB_EFFECT_SUBPATHS_FOR_SCREENS, ...WEB_EFFECT_SUBPATHS_FOR_TESTS];

const UNLISTED_WEB_EFFECT_SUBPATH = new RegExp(
  `^effect/(?!(${WEB_EFFECT_SUBPATHS.map((path) => path.slice("effect/".length)).join("|")})$)`,
);

const recover = (handled: string) =>
  `import { Effect } from "effect";\nexport const recover = (effect: Effect.Effect<string>) => effect.pipe(${handled});`;

const REPORTING =
  "export const reads = { operations: reportingOperations<Model>({ save: isSubmitting }) };";

const GUARDED = "($: Step) => ($.reads.operations.isCompanyChanging ? null : Probe.make())";

const operation = (endpoint: string, ...lines: readonly string[]) =>
  [`class Probe { static make = (): unknown => changes.${endpoint}({}); }`, ...lines].join("\n");

const unexcluded = (endpoint: string) =>
  operation(endpoint, "export const update = { Clicked: () => Probe.make() };");

export const webDataRules = {
  "no-fetch-in-web": {
    in: WEB_SRC,
    invokes: ["fetch"],
    message:
      "web は fetch を書かない。SPA の API は shared/spa-http-client.ts の SpaHttpClient で呼ぶ",
    bad: 'export const load = () => fetch("/api");',
  },
  "no-effect-http-value-import-in-web": {
    in: WEB_SRC,
    by: [
      "web/src/shared/requests.ts",
      "web/src/shared/spa-http-client.ts",
      "web/src/shared/unreadable-response.ts",
      "web/src/shared/spa-contract-failure.ts",
    ],
    valueImport: /^effect\/http$/,
    message:
      "web は effect/http を値で import しない。通信は SpaHttpClient の Command で書く。例外は、client を組む shared/requests.ts・shared/spa-http-client.ts と、時間切れを判定する shared/spa-contract-failure.ts と、読めない応答を見分ける shared/unreadable-response.ts だけ",
    bad: 'import { HttpClient } from "effect/http";',
  },
  "spa-transport-failure-only-in-contract-failure": {
    in: WEB_SRC,
    check: (report) => ({
      CallExpression: (node) => {
        if (caughtTagsOf(node)?.some(isSettledElsewhere) === true) {
          report(node);
        }
      },
    }),
    message:
      "通信と応答の decode の失敗 (HttpClientError、SchemaError、better-auth の AuthClientFailed) を受けるのは web/src/shared/spa-contract-failure.ts の messageOnFailure だけ。Command は、区別する失敗の一覧を contractFailure に 1 回書き、想定外に倒す失敗と Message を作る関数を添えて messageOnFailure に渡す (通信の失敗の扱いを 1 か所にする。#580)。ほかの失敗を catchTag・catchTags・catchReason で受ける時は、tag をその場の文字列で書く (変数や helper が作った表は、通信の失敗を受けていないと確かめられない)",
    bad: [
      recover("Effect.catchTags({ HttpClientError: () => Effect.void })"),
      recover('Effect.catchTag("HttpClientError", () => Effect.void)'),
      recover('Effect.catchTag("AuthClientFailed", () => Effect.void)'),
      recover('Effect.catchTag(["RateLimited", "SchemaError"], () => Effect.void)'),
      recover('Effect.catchReason("HttpClientError", "TransportError", () => Effect.void)'),
    ],
    ok: [recover("Effect.catchTags({ RateLimited: () => Effect.void })")],
  },
  "response-timeout-check-only-in-spa-contract-failure": {
    in: WEB_SRC,
    by: ["web/src/shared/spa-contract-failure.ts"],
    names: ["isTimeoutError"],
    message:
      "時間切れの判定は shared/spa-contract-failure.ts だけが書く。画面は失敗の TimedOut で分ける",
    bad: "export const timedOut = Cause.isTimeoutError(error);",
  },
  "timeout-wording-only-in-failure-message": {
    in: WEB_SRC,
    by: ["web/src/shared/failure-message.ts"],
    text: /時間切れ/,
    message:
      "時間切れの文言は shared/failure-message.ts だけが書く。画面は transportOutcomeTexts・unavailableText・staleNoticeOf で失敗の種類から選ぶ (画面ごとに書くと言い回しが割れる)",
    bad: 'export const text = "応答が時間切れになりました。";',
  },
  "timed-out-text-only-in-failure-message": {
    in: WEB_SRC,
    by: ["web/src/shared/failure-message.ts"],
    select: "ObjectExpression > Property:matches([key.name='TimedOut'], [key.value='TimedOut'])",
    message:
      "失敗の文言の表に TimedOut の文言を書くのは shared/failure-message.ts だけ。画面は transportOutcomeTexts を表に spread する (画面ごとに書くと、時間切れの言い回しが「時間切れ」の語を避けて割れる)",
    bad: 'export const texts = { TimedOut: "タイムアウトしました。" };',
  },
  "failure-messages-not-exported": {
    in: WEB_SRC,
    by: ["web/src/shared/failure-message.ts", "web/src/passkey/passkey-failure-messages.ts"],
    check: (report, context) => {
      const tables = new Set<string>();
      const namesFailureMessages = (node: AstNode) =>
        /\bFailureMessages\b/.test(context.sourceCode.getText(node));
      return {
        VariableDeclarator: (node) => {
          if (node.id?.name !== undefined && namesFailureMessages(node)) {
            tables.add(node.id.name);
          }
        },
        ExportNamedDeclaration: (node) => {
          const declaration = node.declaration ?? undefined;
          if (
            (declaration !== undefined && namesFailureMessages(declaration)) ||
            (node.specifiers ?? []).some((each) => tables.has(each.local?.name ?? ""))
          ) {
            report(node);
          }
        },
      };
    },
    message:
      "失敗の文言の表 (FailureMessages) は画面ごとに置き、export しない (同じ _tag でも画面ごとに意味が違う)。共有するのはパスキーの表 (passkey/passkey-failure-messages.ts) だけ",
    bad: [
      'export const MESSAGES: FailureMessages<Failure> = { A: "a" };',
      'const MESSAGES: FailureMessages<Failure> = { A: "a" };\nexport { MESSAGES };',
    ],
  },
  "mfa-failure-messages-import-only-in-mfa": {
    in: WEB_SRC,
    by: ["web/src/mfa/**"],
    module: ["web/src/mfa/mfa-failure-messages"],
    message:
      "MFA の失敗の文言の表 (mfa/mfa-failure-messages.ts) を使うのは MFA の画面 (web/src/mfa/**) だけ。同じ失敗に同じ文言を出すために共有している",
    at: "web/src/account/probe.ts",
    bad: 'import { mfaFailureText } from "../mfa/mfa-failure-messages";',
  },
  "mfa-failure-text-only-in-mfa-failure-messages": {
    in: WEB_SRC,
    by: ["web/src/mfa/mfa-failure-messages.ts"],
    text: /入力されたコードが正しくありません。|試行回数が上限に達したか|登録情報が更新されました。|はすでに有効です。/,
    message:
      "MFA の失敗の文言は web/src/mfa/mfa-failure-messages.ts だけが持つ。同じ失敗に同じ文言を出すために 1 か所に置く",
    bad: [
      'export const text = "入力されたコードが正しくありません。";',
      'export const c = "はすでに有効です。";',
    ],
  },
  "better-auth-client-only-in-auth-client": {
    guards: { defect: 1083 },
    in: WEB_SRC,
    by: ["web/src/shared/auth-client.ts"],
    packages: ["better-auth"],
    message:
      "better-auth の client を作るのは shared/auth-client.ts だけ。画面は AuthClient の操作を使う。生の client で呼ぶと、応答の上限、session 切れの扱い、送信中の変更を待つ決まりのどれも掛からず、応答が無い時に画面が読み込み中のまま止まる (docs/adr/0036-web-effect-ui.md の「移行で決めた形」)",
    bad: 'import { createAuthClient } from "better-auth/client";',
  },
  "request-parts-only-in-requests": {
    guards: { defect: 1083 },
    in: WEB_SRC,
    by: ["web/src/shared/requests.ts"],
    module: [
      { from: "web/src/shared/request-rules", names: ["requestRules"] },
      { from: SPA_HTTP_CLIENT_MODULE, names: ["spaRequests"] },
      { from: "web/src/shared/auth-client", names: ["authRequests"] },
    ],
    message:
      "client と、送信中の変更を数える決まりを組み合わせるのは shared/requests.ts だけ。画面が別に組むと、その変更はほかの client から見えず、取得が変更の済むのを待たずに古い状態を読む (docs/adr/0036-web-effect-ui.md の「移行で決めた形」)",
    bad: [
      'import { requestRules } from "./shared/request-rules";',
      'import { spaRequests } from "./shared/spa-http-client";',
      'import { authRequests } from "./shared/auth-client";',
    ],
    ok: 'import { RESPONSE_LIMIT } from "./shared/request-rules";',
  },
  "blob-client-only-in-avatar-upload": {
    in: WEB_SRC,
    by: ["web/src/account/avatar-upload.ts"],
    valueImport: /^@vercel\/blob(?:\/|$)/,
    message:
      "@vercel/blob で写真を送るのは account/avatar-upload.ts の UploadAvatar だけ。token は SpaHttpClient で取る (blob の upload に取らせると、session 切れの 401 が英語の例外に隠れる)。送信は LatestAvatarUpload を通し、page を離れても最後まで走らせ、戻った page が結果を待てるようにする (docs/adr/0008-avatar-immediate-persist.md)",
    bad: 'export const load = () => import("@vercel/blob/client");',
  },
  "passkey-list-only-in-passkey-settings": {
    in: WEB_SRC,
    by: ["web/src/passkey/passkey-settings.ts"],
    reads: [".passkeys"],
    message:
      "パスキーの一覧の応答を読み、登録の操作を出すかを決めるのは passkey/passkey-settings.ts の loadPasskeyList だけ (画面は返った PasskeyList を match する)",
    bad: "export const rows = (list: { passkeys: unknown[] }) => list.passkeys;",
  },
  "passkey-sign-in-only-in-passkey-sign-in": {
    in: WEB_SRC,
    by: ["web/src/passkey/passkey-sign-in.ts"],
    reads: [".passkeySignIn"],
    message:
      "パスキーのログインの API を呼び、ログインの結果を決めるのは passkey/passkey-sign-in.ts だけ (失敗は理由を区別しない 1 種類にする。画面は返った PasskeySignIn を match する)",
    bad: "export const f = (client: { passkeySignIn: { verify(): void } }) => client.passkeySignIn.verify();",
  },
  "released-features-request-only-in-its-command": {
    in: WEB_SRC,
    by: ["web/src/app/released-features.ts"],
    reads: [".releasedFeatures.get"],
    message:
      "公開中の機能の API を呼ぶのは app/released-features.ts だけ。root が起動の時に 1 回読み、使う page には props で渡す (page ごとに読むと、flag を取り除いた後も読み込みの部品が型エラーにならずに残る)",
    bad: "export const load = (client: { releasedFeatures: { get: () => unknown } }) => client.releasedFeatures.get();",
  },
  "unannounced-requests-only-in-announced-changes": {
    in: WEB_SRC,
    by: [ANNOUNCED_CHANGES, MFA_CHANGES, PASSKEY_CHANGES],
    anyModule: [{ from: SPA_HTTP_CLIENT_MODULE, names: ["UnannouncedSpaRequests"] }],
    message:
      "知らせを伴わない素の変更の要求 (UnannouncedSpaRequests) を読むのは account/announced-changes.ts・mfa/mfa-changes.ts・passkey/passkey-changes.ts だけ。画面は announcedChanges・mfaChanges・passkeyChanges の関数で送る。素のまま送ると、page を離れた後の成功を application が知らず、事業所の状態を読み直さないか、作り直した page が MFA かパスキーの古い状態を出すか、退会が済んでもログイン画面へ移らない (docs/adr/0036-web-effect-ui.md の「移行で決めた形」)",
    at: "web/src/company/pages/UnannouncedProbe.ts",
    bad: 'import { UnannouncedSpaRequests } from "../../shared/spa-http-client"; import "effect/ui";',
  },
  "company-operation-reads-page-operations": {
    in: WEB_SRC,
    by: [ANNOUNCED_CHANGES],
    check: companyOperationOutsideExclusion,
    message: `事業所の画面の操作の要求 (${COMPANY_OPERATIONS.join("・")}) を送る Command は、それを出す component と同じ file に置く。component は reads に reportingOperations の値を書き (Model の欄ごとに、送信中かを答える関数か notAnOperation を渡す)、Command を make する update の handler ごとに $.reads.operations.isCompanyChanging を読んで、true の間は出さない (account/page-operations.ts。view で button を止めるだけでは足りない)。どちらを書き忘れても型は通り、事業所の切り替えと操作が同時に走る (GLOSSARY.md の「現在の事業所」)`,
    bad: [
      unexcluded("company.add"),
      unexcluded("company.update"),
      unexcluded("company.delete"),
      unexcluded("membership.transferOwnership"),
      unexcluded("membership.removeOwn"),
      unexcluded("membership.removeOther"),
      unexcluded("membership.changeRole"),
      unexcluded("invitation.create"),
      unexcluded("invitation.revoke"),
      operation(
        "company.add",
        "export const reads = { operations: { provider: PageOperations, report: () => false } };",
        `export const update = { Clicked: ${GUARDED} };`,
      ),
      operation(
        "company.add",
        REPORTING,
        `export const update = { Clicked: ${GUARDED}, Retried: ($: Step) => [$, Probe.make()] };`,
      ),
    ],
    ok: operation("company.add", REPORTING, `export const update = { Clicked: ${GUARDED} };`),
  },
  "page-operations-provider-only-in-app": {
    guards: { defect: 1083 },
    in: WEB_SRC,
    by: ["web/src/app/**"],
    anyModule: [{ from: "web/src/account/page-operations", names: ["PageOperations"] }],
    message:
      "PageOperations を provider に置くのは application (web/src/app/**) だけ。画面は account/page-operations.ts の reportingOperations に、Model の欄ごとに送信中かを答える関数を渡して報告する。画面が provider を直に書くと、送信中の欄を申告し忘れても型が通り、操作の途中で事業所を切り替えられる",
    at: "web/src/company/pages/Probe.ts",
    bad: 'import { PageOperations } from "../../account/page-operations";',
  },
  "app-lifetime-layer-only-in-app": {
    in: WEB_SRC,
    by: ["web/src/app/**"],
    reads: ["OwnAccountDeletedSignal.layer", "LeftPageSignal.layer", "LatestAvatarUpload.layer"],
    module: ["web/src/shared/requests"],
    message:
      "page を離れた後の結果を持つ service (OwnAccountDeletedSignal・LeftPageSignal・LatestAvatarUpload) と、送信中の変更を数える client (shared/requests.ts) の Layer を渡すのは application (web/src/app/**) だけ。page や部品が渡すと、page ごとに別の service になり、型は通るまま、離れた page の結果と送信中の変更が、application にも戻った page にも届かない",
    bad: [
      "export const provided = OwnAccountDeletedSignal.layer;",
      "export const a = LeftPageSignal.layer;",
      'import { requests } from "./shared/requests";',
      "export const b = LatestAvatarUpload.layer;",
    ],
  },
  "uninterruptible-only-in-request-modules": {
    in: WEB_SRC,
    by: [
      "web/src/shared/left-page-signal.ts",
      "web/src/account/own-account-deleted-signal.ts",
      "web/src/passkey/passkey-registration.ts",
    ],
    reads: ["Effect.uninterruptible", "Effect.uninterruptibleMask"],
    message:
      "画面に Effect.uninterruptible を書かない。変更を最後まで送るのは shared/requests.ts の client、知らせを伴う要求は account/announced-changes.ts (中で shared/left-page-signal.ts と account/own-account-deleted-signal.ts が包む)、パスキーの登録の 3 段は passkey/passkey-registration.ts が受け持つ (docs/adr/0036-web-effect-ui.md の「移行で決めた形」)",
    bad: [
      "export const sent = client.send().pipe(Effect.uninterruptible);",
      "export const sent = Effect.uninterruptibleMask(send);",
    ],
  },
  "no-build-mode-in-web": {
    in: WEB_SRC,
    reads: ["import.meta.env.MODE", "import.meta.env.PROD", "import.meta.env.DEV"],
    message:
      "本番の code は自分が本番かどうかを知らない。web/src は vite の build の mode を読まない (ADR-0021)",
    bad: "export const isProduction = import.meta.env.PROD;",
  },
  "no-build-env-in-runtime-selection": {
    in: ["web/src/main.ts", "web/src/app/runtime-for-path.ts"],
    reads: ["import.meta.env"],
    message:
      "どの application を起動するかは URL の path だけで決める。build の mode や環境の値を読まない (ADR-0021)",
    at: ["web/src/main.ts", "web/src/app/runtime-for-path.ts"],
    bad: "export const isDev = import.meta.env.VITE_FLAG;",
  },
  "web-build-config-path-from-own-dir": {
    in: ["web/*.config.*", "web/non-production/*.config.*"],
    check: (report, context) => ({
      Literal: (node) => {
        const text = stringOf(node);
        const parent = context.sourceCode.getAncestors(node).at(-1);
        if (
          text !== undefined &&
          /^(\.{1,2}\/|[\w-]+\/)|\*|^[\w.-]+\.(html|ts|js|css)$/.test(text) &&
          (parent?.type === "ArrayExpression" || parent?.type === "Property")
        ) {
          report(node);
        }
      },
    }),
    message:
      "web の build 設定の path (content・include・files・config) は、import.meta.url から求めた dir を起点に path.join で書く。build は root と web/ のどちらの CWD からも走り、相対の文字列は CWD で別の file を指す",
    at: ["web/non-production/probe.config.ts", "web/probe.config.ts"],
    bad: 'export default { content: ["./index.html"] };',
    ok: 'export default { content: [path.join(dir, "index.html")], plugins: ["tailwindcss"] };',
  },
  "redirect-allowlist-not-in-web": {
    in: WEB_SRC,
    names: ["validateRedirectUrl"],
    module: ["src/url-allowlist"],
    message:
      "web は redirect の許可の検査を書かない。許可は server が検査する (ADR-0003)。画面は route の parser が読んだ値を使う",
    bad: [
      'import { isAllowedRedirect } from "@core/url-allowlist";',
      "export const check = validateRedirectUrl;",
    ],
  },
  "accept-invitation-url-only-in-accept-path": {
    in: WEB,
    reads: [".AcceptInvitation.href", ".AcceptInvitation.push", ".AcceptInvitation.replace"],
    message:
      "招待の受諾の URL は src/invitation/accept-path.ts の acceptInvitationPath だけが作る。route (AuthRoute.AcceptInvitation) の href・push・replace で組み立てない (戻り先の組の許可を検査する入口を 1 つにする)",
    bad: [
      "export const href = AuthRoute.AcceptInvitation.href();",
      "export const go = AuthRoute.AcceptInvitation.push;",
      "export const go = AuthRoute.AcceptInvitation.replace;",
    ],
  },
  "no-root-alias-in-web": {
    in: WEB,
    tests: true,
    anyImport: /^@\//,
    message: "web の domain の内部は相対 import で書く",
    at: ["web/probe.ts", "web/__tests__/probe.ts"],
    bad: 'import { cn } from "@/shared/utils";',
  },
  "effect-subpath-in-web-only-listed": {
    in: WEB,
    tests: true,
    allow: {
      "web/src/shared/spa-http-client.ts": ["effect/http-api"],
      [EFFECT_UI_TEST_RUNNERS]: ["effect/testing"],
    },
    anyImport: UNLISTED_WEB_EFFECT_SUBPATH,
    message: `web で使える effect の subpath は ${WEB_EFFECT_SUBPATHS_FOR_SCREENS.join("・")} だけ。${WEB_EFFECT_SUBPATHS_FOR_TESTS.join("・")} は web の試験 (__tests__ の下) だけ (docs/adr/0017-effect-v4-full-adoption.md、docs/adr/0036-web-effect-ui.md)。例外は、SPA の API の契約から client を作る web/src/shared/spa-http-client.ts の effect/http-api と、仮想の時計を TestHost に渡して進める試験の道具 effect-ui-runners.ts の effect/testing だけ`,
    at: ["web/probe.ts", "web/__tests__/probe.ts"],
    bad: 'import "effect/reactivity";',
    ok: 'import "effect/crypto";\nimport "effect/persistence";',
  },
  "no-sonner-in-web": {
    in: WEB,
    tests: true,
    packages: ["sonner"],
    message:
      "通知は web/src/app/toast-view.ts の ShowNotice で出す。sonner は React の部品なので web では使わない (docs/adr/0036-web-effect-ui.md)",
    at: ["web/probe.ts", "web/__tests__/probe.ts"],
    bad: 'import { toast } from "sonner";',
  },
} satisfies Rules;
