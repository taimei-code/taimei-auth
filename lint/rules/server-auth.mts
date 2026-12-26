import { type AstNode, stringOf } from "../engine/ast.mts";
import { namedImport, isTypeOnlyImport } from "../engine/imports.mts";
import type { Rules } from "../engine/rule.mts";
import { REPO, SCREENS, SRC, WEB } from "./scopes.mts";

const valueSpecifiersNamed = (node: AstNode, name: string): readonly AstNode[] =>
  isTypeOnlyImport(node)
    ? []
    : (node.specifiers ?? []).filter(
        (each) => each.imported?.name === name && each.importKind !== "type",
      );

export const serverAuthRules = {
  "auth-module-import-only-in-entry-files": {
    in: SRC,
    by: ["src/app.ts", "src/auth-wiring.ts", "src/boot.ts"],
    valueImport: /^(@\/src\/|(\.\.?\/)+)auth$/,
    message:
      "auth module を値で import するのは app.ts・auth-wiring.ts と、initAuth を呼ぶ boot.ts だけ。Effect からの入口は AuthApi",
    bad: 'import { initAuth } from "../auth";',
  },
  "auth-instance-import-only-in-app-and-auth-wiring": {
    in: SRC,
    by: ["src/app.ts", "src/auth-wiring.ts"],
    check: (report) => ({
      ImportDeclaration: (node) => {
        if (/^(\.\.?\/)+auth$/.test(stringOf(node.source) ?? "")) {
          valueSpecifiersNamed(node, "auth").forEach((each) => report(each));
        }
      },
    }),
    message:
      "better-auth の auth instance を値で import するのは app.ts と auth-wiring.ts だけ (Effect からの入口は AuthApi)",
    at: "src/boot.ts",
    bad: 'import { auth } from "../auth";',
  },
  "init-runtime-only-in-boot": {
    in: ["src/**", "management/**"],
    by: ["src/boot.ts"],
    invokes: ["initRuntime", "initAuth"],
    message:
      "initRuntime と initAuth を呼ぶのは boot.ts だけ (runtime と better-auth に同じ TTL store を渡す)",
    at: ["src/probe.ts", "management/probe.ts"],
    bad: "export const r = initRuntime(1);",
  },
  "issue-session-only-in-establish-sign-in": {
    in: SRC,
    by: ["src/auth-service.ts", "src/auth-wiring.ts", "src/establish-sign-in.ts"],
    names: ["issueSession"],
    text: /^issueSession$/,
    message:
      "資格情報を確かめずに session を発行する AuthApi.issueSession を呼ぶのは、ログインの成立の手順 establish-sign-in.ts だけ (session の発行、ログインの記帳、redirect_url の検査を 1 つにまとめる)",
    bad: "export const r = (api: { issueSession(): void }) => api.issueSession();",
  },
  "establish-sign-in-only-after-credential-check": {
    in: ["src/**", "db/**", "web/src/**", "e2e/**", "management/**", "packages/**", "testing/**"],
    by: ["src/mfa/totp/complete-login-challenge.ts", "src/passkey/sign-in-with-passkey.ts"],
    target: /^src\/establish-sign-in(\.ts)?$/,
    message:
      "ログインの成立の手順 (establish-sign-in.ts) は資格情報を確かめずに session を発行するので、import するのは資格情報の検証を終えた complete-login-challenge.ts と sign-in-with-passkey.ts だけ",
    at: "src/handlers/Probe058.ts",
    bad: [
      'import { establishSignIn } from "../establish-sign-in";',
      { at: "testing/probe.ts", code: 'import "../src/establish-sign-in";' },
    ],
  },
  "get-session-only-in-session-check": {
    in: SRC,
    by: ["src/auth-wiring.ts", "src/session-check.ts"],
    reads: [".getSession"],
    message:
      "有効な session の判定 (AuthApi.getSession) を呼ぶのは session-check.ts だけ (入口・SPA の guard・consumer の API が同じ判定を使う)",
    bad: "export const r = (api: { getSession(): void }) => api.getSession();",
  },
  "stale-session-only-in-session-check": {
    in: SRC,
    by: ["src/auth-wiring.ts", "src/session-check.ts"],
    calls: [".signOut"],
    reads: ["user.revision"],
    message:
      "session の user の revision を比べて古い session を終える (AuthApi.signOut) のは session-check.ts の verifiedUserOf だけ",
    bad: [
      "export const r = (api: { signOut(): void }) => api.signOut();",
      "export const read = user.revision;",
    ],
  },
  "api-error-shape-only-in-auth-wiring": {
    in: SRC,
    by: ["src/auth-wiring.ts"],
    reads: ["cause.body", "body.code"],
    names: ["UNAUTHORIZED"],
    text: /UNAUTHORIZED/,
    message:
      "better-auth の APIError の形 (body.code・UNAUTHORIZED) を読むのは auth-wiring.ts だけ",
    bad: [
      "export const codes = { UNAUTHORIZED: 1 };",
      "export const read = cause.body;",
      "export const read = body.code;",
      'export const code = "UNAUTHORIZED";',
    ],
  },
  "get-session-cookie-only-in-auth": {
    in: ["src/**", "testing/**"],
    check: namedImport("better-auth/cookies", ["getSessionCookie"]),
    message:
      "session cookie は src/session-cookie.ts の sessionCookieOf で読む (cookie の名前は src/session-cookie.ts の 1 か所が持つ)",
    at: ["src/probe.ts", "testing/probe.ts"],
    bad: 'import { getSessionCookie } from "better-auth/cookies";',
  },
  "raw-session-cookie-only-in-entry-redirects": {
    in: SRC,
    by: [
      "src/session-cookie.ts",
      "src/handlers/auth-entry-redirect.ts",
      "src/handlers/login-shortcut.ts",
    ],
    names: ["sessionCookieOf"],
    message:
      "session cookie の生の値を読むのは、cookie の有無だけを見る入口 (auth-entry-redirect.ts・login-shortcut.ts) だけ。session ごとの鍵 (試行枠の主体など) は、認証が解決した session (CurrentSession) の id から作る (表記の違う同じ session を別の鍵にしない。#514・#585)",
    bad: "export const subject = (headers: Headers) => sessionCookieOf(headers);",
  },
  "session-cookie-name-only-in-session-cookie": {
    in: ["src/**", "testing/**"],
    by: ["src/session-cookie.ts"],
    text: /better-auth\.session_token/,
    message:
      "session cookie の名前を書くのは src/session-cookie.ts だけ。読む時は sessionCookieOf を使う (cookie の名前は src/session-cookie.ts の 1 か所が持つ)",
    at: ["src/probe.ts", "testing/probe.ts"],
    bad: 'export const name = "__Secure-better-auth.session_token";',
  },
  "proxy-hops-env-only-in-request-context": {
    in: SRC,
    by: ["src/request-context.ts"],
    reads: ["process.env.AUTH_TRUSTED_PROXY_HOPS"],
    message:
      "AUTH_TRUSTED_PROXY_HOPS を読むのは request-context.ts だけ (boot guard も proxyTrustFromEnv を通る)",
    bad: "export const hops = () => process.env.AUTH_TRUSTED_PROXY_HOPS;",
  },
  "with-client-ip-only-in-app": {
    in: ["src/**", "testing/**"],
    by: ["src/app.ts", "src/client-ip.ts"],
    names: ["withClientIp"],
    message:
      "client の IP の header を置き直すのは buildApp (src/app.ts) だけ。入口は buildApp の resolveClientIp で IP の決め方を渡し、自分で置き直さない",
    at: ["src/probe.ts"],
    bad: [
      'import { withClientIp } from "./client-ip"; export const r = (req: Request) => withClientIp(req, null);',
      { at: "testing/probe.ts", code: "export const r = withClientIp(request, null);" },
    ],
  },
  "test-app-import-only-in-tests": {
    in: ["src/**", "db/**", "web/src/**", "e2e/**", "management/**", "packages/**", "testing/**"],
    target: /^src\/__tests__\/test-app(\.ts)?$/,
    message:
      "src/__tests__/test-app.ts の buildTestApp は、試験が付けた client の IP の header をそのまま信じる。試験の外から import しない",
    bad: [
      'import { buildTestApp } from "./__tests__/test-app"; export const app = buildTestApp();',
      { at: "testing/probe.ts", code: 'import "../src/__tests__/test-app";' },
    ],
  },
  "no-better-auth-delete-user": {
    in: ["src/auth.ts"],
    names: ["deleteUser"],
    message:
      "better-auth の退会の endpoint (deleteUser) を有効にしない。退会は delete-account.ts の use-case が行う",
    bad: "export const config = { user: { deleteUser: { enabled: true } } };",
  },
  "delete-user-sessions-only-in-listed-files": {
    in: SRC,
    by: ["src/account/delete-account.ts", "src/auth-wiring.ts", "src/mfa/totp/activate-mfa.ts"],
    calls: [".deleteUserSessions"],
    message:
      "deleteUserSessions を呼ぶのは、アカウントを消した後の delete-account.ts、MFA を有効にした後の activate-mfa.ts、実装の auth-wiring.ts だけ",
    bad: "export const r = (store: { deleteUserSessions(): void }) => store.deleteUserSessions();",
  },
  "route-literals-only-in-primary-auth-routes": {
    in: ["src/auth-plugins/**"],
    by: ["src/auth-plugins/primary-auth-routes.ts"],
    text: /^(github|\/callback\/:id|\/magic-link\/verify)$/,
    message:
      "一次認証の route と provider の文字列を比べるのは primary-auth-routes.ts だけ (parser を 1 本に集める)",
    bad: 'export const path = "/magic-link/verify";',
  },
  "session-issued-at-only-in-reauthentication": {
    in: ["src/**", "web/src/**", "management/**"],
    by: [
      "src/account/actor-contract.ts",
      "src/membership/guard.ts",
      "src/account/reauthentication.ts",
    ],
    names: ["issuedAt"],
    message:
      "session の発行時刻 (issuedAt) を比べるのは src/account/reauthentication.ts の requireRecentSignIn だけ (再認証の時間窓の判定を 1 つに集める。ADR-0031)。値を作るのは requireActor だけ",
    at: ["web/src/probe.ts", "src/probe.ts"],
    bad: "export const recent = (session: { issuedAt: Date }, now: number) => now - session.issuedAt.getTime() < 600_000;",
  },
  "within-session-attempt-budget-only-from-session-budget": {
    in: SRC,
    by: [
      "src/account/reauthentication-contract.ts",
      "src/mfa/mfa-contract.ts",
      "src/passkey/passkey-contract.ts",
      "src/handlers/attempt-budget-http-api.ts",
    ],
    names: ["WithinSessionAttemptBudget"],
    message:
      "WithinSessionAttemptBudget (session ごとの試行枠を数えた後だという印) を書けるのは、定義と提供を宣言する契約と、試行枠を数えた後に渡す src/handlers/attempt-budget-http-api.ts だけ (再認証による拒否は audit event に残るので、再認証は試行枠を数えた後に評価する。ほかの所が印を渡すと、試行枠を数えずに再認証を求める宣言が型検査を通る)",
    bad: "export const pass = Effect.provideService(WithinSessionAttemptBudget, true);",
  },
  "increment-rate-window-only-in-attempt-budget": {
    in: SRC,
    by: ["src/attempt-budget.ts", "src/ttl-store-service.ts", "src/ttl-store.ts"],
    names: ["incrementRateWindow"],
    message:
      "試行枠の計数 (incrementRateWindow) を呼ぶのは attempt-budget だけ (fail-open / fail-closed の宣言を迂回させない)",
    bad: 'export const r = incrementRateWindow("k");',
  },
  "simplewebauthn-import-only-in-webauthn": {
    in: REPO,
    tests: true,
    by: ["src/passkey/webauthn.ts"],
    anyTarget: /^@simplewebauthn\//,
    message:
      "@simplewebauthn/* を import するのは検証の入口 src/passkey/webauthn.ts だけ (生体か PIN の確認の必須、期待する origin、RP ID、失敗の写し方をこの file が固定する。画面は library を使わず browser の WebAuthn の API を直接呼ぶ。ADR-0029)",
    at: ["src/probe.ts", "src/__tests__/probe.ts"],
    bad: 'import { verifyRegistrationResponse } from "@simplewebauthn/server";',
  },
  "webauthn-call-only-in-passkey-webauthn": {
    in: SCREENS,
    by: ["web/src/passkey/webauthn.ts"],
    names: ["PublicKeyCredential"],
    text: /^PublicKeyCredential$/,
    reads: ["navigator.credentials"],
    message:
      "browser の WebAuthn の API (PublicKeyCredential、navigator.credentials) を呼ぶのは web/src/passkey/webauthn.ts だけ (対応の判定、取り消しと失敗の区別、応答の decode をこの file が固定する。ADR-0029)",
    bad: [
      "export const created = () => navigator.credentials.create({});",
      "export const supported = PublicKeyCredential;",
    ],
  },
  "no-webauthn-package-in-web": {
    in: WEB,
    tests: true,
    anyTarget: /^(?!(?:web|src|db|e2e|management|packages|testing)\/|\.).*(?:webauthn|passkey)/i,
    names: ["passkeyClient"],
    message:
      "画面は WebAuthn の library も polyfill も import しない。browser の WebAuthn の API を web/src/passkey/webauthn.ts から直接呼び、JSON の補助の API を持たない browser は非対応にする (ADR-0029、#490)",
    at: ["web/probe.ts", "web/__tests__/probe.ts"],
    bad: 'import "webauthn-polyfill";',
  },
  "passkey-provider-only-for-display": {
    in: ["src/**", "web/src/**", "management/**"],
    by: ["src/passkey/list-passkeys.ts", "src/passkey/notify-passkey-change.ts"],
    anyTarget: /^src\/passkey\/passkey-providers(\.ts)?$/,
    message:
      "パスキーの提供元の表 (src/passkey/passkey-providers) を import するのは一覧の use case (src/passkey/list-passkeys.ts) と通知 (src/passkey/notify-passkey-change.ts) だけ。提供元は一覧と通知メールの表示に使い、登録やログインの許可と拒否の判定に使わない (aaguid は attestation の無い登録では偽れる)",
    at: "src/passkey/Probe495.ts",
    bad: 'import { passkeyProviderNameOf } from "./passkey-providers";',
  },
  "passkey-challenge-keys-only-in-webauthn": {
    in: ["src/**", "web/src/**"],
    by: ["src/ttl-key.ts", "src/passkey/webauthn.ts"],
    text: /^passkey:(registration|sign-in)-challenge$/,
    message:
      "パスキーの challenge の key の接頭辞は検証の入口 src/passkey/webauthn.ts だけが使う (登録の検証は登録用の key だけを、ログインの検証はログイン用の key だけを引く。ログイン用の challenge で登録の TOTP の確認を迂回させない。#483)",
    at: ["web/src/probe.ts", "src/probe.ts"],
    bad: 'export const key = "passkey:registration-challenge";',
  },
  "passkey-transports-only-in-passkey-entry": {
    in: ["src/**", "db/**", "web/src/**", "management/**"],
    by: ["db/enums.ts", "db/schema.ts", "src/passkey/webauthn.ts"],
    names: ["PASSKEY_TRANSPORTS"],
    message:
      "既知の transports で絞る判定は src/passkey/webauthn.ts の検証の入口だけが持つ (保存の前の判定を 1 か所に集める。DB の CHECK は db/schema.ts)",
    at: ["db/probe.ts", "src/probe.ts"],
    bad: 'import { PASSKEY_TRANSPORTS } from "@/db/enums";',
  },
  "passkey-limit-only-in-passkey-policy": {
    in: ["src/**", "db/**", "web/src/**", "management/**"],
    by: ["db/enums.ts", "db/repositories/passkey.ts", "src/passkey/policy.ts"],
    names: ["PASSKEY_LIMIT"],
    message:
      "パスキーの数の上限 (PASSKEY_LIMIT) と比べるのは、保存の文 db/repositories/passkey.ts と述語 src/passkey/policy.ts の isPasskeyLimitReached だけ (server の options と画面は述語を呼ぶ。上限は目安で、同時の登録で超えうるので、比較は「以上」に揃える。#494)",
    at: ["src/probe.ts", "web/src/probe.ts"],
    bad: "export const full = (count: number) => count >= PASSKEY_LIMIT;",
  },
  "listed-mfa-import-only-in-auth-plugins": {
    in: ["src/auth-plugins/**"],
    allow: {
      "src/auth-plugins/mfa-challenge.ts": [
        "../mfa/kill-switch",
        "../mfa/totp/registration",
        "../mfa/totp/login-challenge",
      ],
      "src/auth-plugins/primary-auth.ts": ["../mfa/kill-switch"],
    },
    valueImport: /(^|\/)mfa\//,
    message:
      "ログインの経路 (auth-plugins) が import してよい mfa の module は、決まった file の決まった 3 つだけ",
    bad: 'import { enroll } from "../mfa/totp";',
    ok: {
      at: "src/auth-plugins/mfa-challenge.ts",
      code: 'import { guard } from "../mfa/totp/registration";',
    },
  },
  "mfa-kill-switch-env-only-in-kill-switch": {
    in: ["src/**", "web/src/**"],
    by: ["src/mfa/kill-switch.ts"],
    names: ["MFA_CHALLENGE_ENABLED"],
    text: /MFA_CHALLENGE_ENABLED/,
    message:
      "MFA の kill switch の env を読むのは kill-switch.ts の mfaChallengeSwitchFromEnv だけ (program は parse した状態を引数で受ける)",
    at: ["web/src/probe.ts", "src/probe.ts"],
    bad: "export const on = () => process.env.MFA_CHALLENGE_ENABLED;",
  },
  "session-cookie-built-only-by-two-issuers": {
    in: SRC,
    by: ["src/auth-wiring.ts", "src/mfa/totp/login-challenge.ts"],
    packages: ["hono/utils/cookie", "hono/cookie"],
    message:
      "Set-Cookie を組むのは、session cookie を出す src/auth-wiring.ts と、MFA チャレンジの cookie を出す src/mfa/totp/login-challenge.ts だけ (属性をそろえる試験は、この 2 つの発行元だけを見る)",
    bad: [
      'import { serialize } from "hono/utils/cookie";',
      'import { setCookie } from "hono/cookie";',
    ],
  },
  "no-hand-written-cookie-attribute": {
    in: ["src/mfa/**", "src/auth-wiring.ts"],
    text: /Max-Age=|HttpOnly|SameSite=/,
    message:
      "session cookie は hono の serialize で組み、属性 (Max-Age・HttpOnly・SameSite) を手で書かない",
    at: ["src/auth-wiring.ts", "src/mfa/probe.ts"],
    bad: 'export const cookie = "sid=1; HttpOnly";',
  },
  "mfa-totp-repo-only-in-listed-files": {
    in: ["src/**", "management/**"],
    by: ["src/id-generator.ts", "src/mfa/totp/enroll-mfa.ts", "src/repositories.ts"],
    text: /db\/repositories\/mfa-totp/,
    message: "db/repositories/mfa-totp を import する本番の code は決まった file だけ",
    at: ["management/probe.ts", "src/probe.ts"],
    bad: 'import type { MfaTotpRow } from "@/db/repositories/mfa-totp";',
  },
  "login-cookie-name-only-in-login-challenge": {
    in: ["src/**", "web/src/**"],
    by: ["src/mfa/totp/login-challenge.ts"],
    text: /mfa_login_challenge/,
    message: "MFA チャレンジの cookie の名前の文字列は login-challenge.ts だけが持つ",
    at: ["web/src/probe.ts", "src/probe.ts"],
    bad: 'export const name = "mfa_login_challenge";',
  },
  "find-mfa-totp-only-in-listed-files": {
    in: ["src/**", "db/**", "management/**"],
    by: [
      "db/repositories/mfa-totp.ts",
      "src/mfa/totp/activate-mfa.ts",
      "src/mfa/totp/enroll-mfa.ts",
      "src/mfa/totp/verify-code.ts",
      "src/repositories.ts",
    ],
    names: ["findMfaTotp"],
    message: "secret を返す findMfaTotp を使う code は決まった file だけ",
    at: ["db/probe.ts", "src/probe.ts"],
    bad: 'export const r = findMfaTotp("u");',
  },
  "verified-at-only-in-mfa-policy": {
    in: ["src/**", "web/src/**", "management/**"],
    by: ["src/mfa/policy.ts"],
    names: ["verifiedAt"],
    message:
      "MFA の verifiedAt を読む本番の code は src/mfa/policy.ts だけ (登録状態を 3 状態の値に parse する所を 1 つにする。呼び出し側は parseMfaRegistrationState の値を読む)",
    at: ["web/src/probe.ts", "src/probe.ts"],
    bad: "export const at = (row: { verifiedAt: Date }) => row.verifiedAt;",
  },
  "no-import-in-mfa-policy": {
    in: ["src/mfa/policy.ts"],
    select: "ImportDeclaration",
    message:
      "MFA 登録状態を parse する src/mfa/policy.ts は何も import しない (verified_at を直接比べる第 2 の parse の経路を生やさない)",
    bad: 'import { Effect } from "effect";',
  },
  "mfa-disable-attempt-budget-only-in-disable": {
    in: SRC,
    by: ["src/mfa/totp/disable-mfa.ts"],
    valueImport: /(^|\/)disable-attempt-budget$/,
    message:
      "MFA の無効化の試行枠 (mfa/disable-attempt-budget.ts) を使うのは MFA の無効化 (mfa/totp/disable-mfa.ts) だけ。ほかの確認と枠を共有すると、ほかの確認の誤りで無効化がロックされる",
    bad: 'import { spendDisableAttempt } from "../mfa/disable-attempt-budget";',
  },
  "mfa-disable-budget-only-via-disable-attempt-budget": {
    in: SRC,
    by: ["src/mfa/disable-attempt-budget.ts"],
    reads: ["ATTEMPT_BUDGETS.mfaDisablePerUser"],
    message:
      "MFA の無効化の試行枠 (ATTEMPT_BUDGETS.mfaDisablePerUser) は mfa/disable-attempt-budget.ts を通して使う。直接数えると、MFA の無効化の外の確認が無効化の枠を使える",
    bad: "export const budget = ATTEMPT_BUDGETS.mfaDisablePerUser;",
  },
  "flagship-binding-only-in-feature-flags": {
    in: ["src/**", "testing/**"],
    by: ["src/feature-flags.ts"],
    names: ["Flagship", "FlagshipEvaluationContext", "FlagshipEvaluationDetails"],
    reads: [
      ".getBooleanValue",
      ".getBooleanDetails",
      ".getStringValue",
      ".getStringDetails",
      ".getNumberValue",
      ".getNumberDetails",
      ".getObjectValue",
      ".getObjectDetails",
    ],
    text: /^FLAGS$/,
    message:
      "Flagship の binding に触れるのは src/feature-flags.ts だけ (評価の失敗と flag が無い時を off に倒し、既定の値を常に off で渡す。ほかの file から呼ぶと失敗の扱いが散る。ADR-0030)",
    at: ["testing/probe.ts", "src/probe.ts"],
    bad: 'export const on = (flags: { getBooleanDetails: (key: string, fallback: boolean) => Promise<unknown> }) => flags.getBooleanDetails("example", false);',
  },
  "feature-flags-port-only-in-flag-decisions": {
    in: SRC,
    by: ["src/feature-flags.ts", "src/runtime.ts", "src/boot.ts", "src/worker.ts"],
    names: ["FeatureFlags"],
    message:
      "フィーチャーフラグの port で評価するのは src/feature-flags.ts だけ。endpoint は contract の宣言で gate(flag) を付けて守り、画面には公開中の機能の応答で渡す。port を直接呼ぶと、機能の中に判断と wire が散り、flag を取り除く時に型が消す箇所を示さない (ADR-0030)",
    bad: "export const port = FeatureFlags;",
  },
  "feature-gate-only-through-gate": {
    in: SRC,
    by: ["src/feature-flag-contract.ts", "src/feature-flags.ts"],
    names: ["FeatureGate", "CompanyFeatureGate", "GatedBy"],
    message:
      "endpoint を flag で守るのは src/feature-flag-contract.ts の gate(flag) だけ。middleware と、守る flag の名前の annotation を別々に付けると、片方だけの endpoint が要求の時に落ちる (ADR-0030)",
    bad: [
      "export const parts = [FeatureGate, GatedBy];",
      "export const gate = FeatureGate;",
      "export const by = GatedBy;",
    ],
  },
  "no-flag-evaluation-outside-mechanism": {
    in: [
      "src/**",
      "web/src/**",
      "packages/auth-client/src/**",
      "packages/auth-client-non-production/src/**",
    ],
    by: [
      "src/feature-flag-contract.ts",
      "src/handlers/feature-flag-http-api.ts",
      "src/runtime.ts",
      "src/boot.ts",
      "src/worker.ts",
    ],
    anyTarget: /^src\/(feature-flags|feature-flag-registry)(\.ts)?$/,
    message:
      "機能の code、handler、画面はフィーチャーフラグを評価しない。endpoint は contract の宣言で gate(flag) を付けて守り、画面は公開中の機能の応答に従う。評価して応答にするのは src/handlers/feature-flag-http-api.ts だけ (ADR-0030)",
    at: "src/passkey/FlagEvaluationProbe.ts",
    bad: 'import { releasedFeatures } from "../feature-flags";',
  },
  "no-flag-contract-in-consumer-paths": {
    in: [
      "src/handlers/consumer-http-api.ts",
      "src/membership/consumer-session.ts",
      "packages/auth-client/src/**",
      "packages/auth-client-non-production/src/**",
    ],
    anyTarget: /^src\/feature-flag-contract(\.ts)?$/,
    message:
      "consumer の API の handler と auth-client は consumer に届くので、フィーチャーフラグの宣言も公開中の機能も扱わない (ADR-0030 の Decision 2)",
    at: ["src/handlers/consumer-http-api.ts"],
    bad: [
      'import { ReleasedFeaturesGroup } from "../feature-flag-contract";',
      {
        at: "packages/auth-client/src/probe.ts",
        code: 'import "../../../src/feature-flag-contract";',
      },
    ],
  },
} satisfies Rules;
