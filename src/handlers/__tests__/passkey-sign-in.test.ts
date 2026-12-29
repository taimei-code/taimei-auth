import { afterEach, describe, expect, setSystemTime } from "bun:test";
import { Effect, Layer } from "effect";
import type { Hono } from "hono";
import { fakeFlagship } from "../../../testing/feature-flags";
import { answerOf, dbSuite, failed, ok, respond } from "../../__tests__/scenario";
import { requestHeaders } from "../../__tests__/session-helpers";
import { ttlStoreWithoutCounting, ttlValuesHolding } from "../../__tests__/test-ttl-store";
import {
  cleanupIssuedChallenges,
  enableMfaFor,
  issueTestChallenge,
  totpCode,
} from "../../mfa/__tests__/helpers";
import { passkeysOf } from "../../passkey/__tests__/helpers";
import { PasskeyRepo, RepositoriesLive } from "../../repositories";
import {
  buildAppWith,
  liveApp,
  restoreKvStoreAfterEach,
  sessionCookiesOf,
  sessionUserOf,
} from "./helpers";
import {
  assertionBy,
  ATTEMPTS_PER_MINUTE,
  challengeIn,
  newCredential,
  type PasskeyActor,
  RATE_LIMITED,
  signedInActor,
  signedRegistrationFor,
  UNISSUED_CHALLENGE,
} from "./passkey-actor";

const { it } = dbSuite("passkey-sign-in-test-");
restoreKvStoreAfterEach();
afterEach(() => {
  setSystemTime();
});

const TRUSTED = "/account/security";
const UNTRUSTED = "https://evil.example.net/steal";
const DEFAULT = "/account";
const CHALLENGE_LIFETIME_MS = 5 * 60 * 1000;
const REFUSED = { ...failed(400, "PasskeyRejected"), setCookies: [] };

const anonymous = (app: Hono = liveApp()) => {
  const post = (path: string, body: unknown) =>
    respond(app, {
      method: "POST",
      path,
      body,
      headers: { ...Object.fromEntries(requestHeaders()), "sec-fetch-site": "same-origin" },
    });
  const options = (redirectUrl?: string) =>
    Effect.flatMap(post("/api/passkey/sign-in/options", { redirect_url: redirectUrl }), answerOf);
  const challenge = (redirectUrl: string = TRUSTED) =>
    Effect.map(options(redirectUrl), challengeIn);
  const verify = Effect.fnUntraced(function* (response: unknown) {
    const answered = yield* post("/api/passkey/sign-in/verify", response);
    return { ...(yield* answerOf(answered)), setCookies: answered.headers.getSetCookie() };
  });
  const signIn = (...[credential, overrides, redirectUrl]: SignInArguments) =>
    Effect.flatMap(challenge(redirectUrl), (issued) =>
      verify(assertionBy(credential, issued, overrides)),
    );
  return { options, challenge, verify, signIn };
};

type SignInArguments = [
  credential: Parameters<typeof assertionBy>[0],
  overrides?: Parameters<typeof assertionBy>[2],
  redirectUrl?: string,
];

const unsaved = () => assertionBy(newCredential(), UNISSUED_CHALLENGE);

const cookieShapeOf = (setCookie: string) => {
  const [pair = "", ...attributes] = setCookie.split(";").map((part) => part.trim());
  const value = pair.slice(pair.indexOf("=") + 1);
  const decoded = decodeURIComponent(value);
  const separator = decoded.lastIndexOf(".");
  return {
    tokenLength: separator,
    signatureLength: decoded.length - separator - 1,
    percentEncoded: value === encodeURIComponent(decoded),
    attributes: attributes
      .map((attribute) => {
        const [name = "", ...rest] = attribute.split("=");
        const lowered = name.toLowerCase();
        return lowered === "max-age" ? lowered : [lowered, ...rest].join("=");
      })
      .toSorted(),
  };
};

describe("パスキーのログイン", () => {
  it.each([
    ["MFA を有効にしていない user", () => Effect.succeed(liveApp()), TRUSTED, TRUSTED],
    [
      "MFA を有効にした user",
      (me: PasskeyActor) => Effect.as(enableMfaFor(me.user), liveApp()),
      TRUSTED,
      TRUSTED,
    ],
    [
      "どの flag も未公開になる (Flagship の評価に失敗する) 時の user",
      () => {
        const flags = fakeFlagship();
        flags.breakBinding();
        return Effect.succeed(buildAppWith(flags.layer));
      },
      TRUSTED,
      TRUSTED,
    ],
    [
      "信頼していない origin の遷移先を渡した user",
      () => Effect.succeed(liveApp()),
      UNTRUSTED,
      DEFAULT,
    ],
  ])(
    "%sは、保存したパスキーの署名だけで、MFA チャレンジを通らずにその user の session と遷移先を受け取る",
    function* ([, arrange, redirectUrl, returned]) {
      const me = yield* signedInActor();
      const passkey = yield* me.save();

      const app = yield* arrange(me);
      const outcome = yield* anonymous(app).signIn(passkey, {}, redirectUrl);

      expect(outcome).toMatchObject(ok({ redirect_url: returned }));
      expect(sessionCookiesOf(outcome)).toHaveLength(1);
      expect(outcome.setCookies.filter((c) => c.startsWith("__Host-mfa_login_challenge="))).toEqual(
        [],
      );
      expect(yield* Effect.promise(() => sessionUserOf(outcome))).toBe(me.user.id);
      expect(yield* me.audits("sign_in")).toEqual([expect.objectContaining({ method: "passkey" })]);
      expect((yield* passkeysOf(me.user.id))[0]?.lastUsedAt).toBeInstanceOf(Date);
    },
  );

  it("session cookie は、MFA チャレンジの通過の session cookie と値の形式と属性が同じ", function* () {
    const me = yield* signedInActor();
    const viaPasskey = yield* anonymous().signIn(yield* me.save());
    const { secret } = yield* enableMfaFor(me.user);
    const challenge = yield* issueTestChallenge({
      userId: me.user.id,
      redirectUrl: TRUSTED,
      method: "magic_link",
    });
    const viaChallenge = yield* respond(liveApp(), {
      method: "POST",
      path: "/api/mfa/challenge/verify",
      body: { code: yield* totpCode(secret), kind: "totp" },
      headers: Object.fromEntries(challenge.headers),
    });
    yield* cleanupIssuedChallenges();

    const [passkeyCookie = ""] = sessionCookiesOf(viaPasskey);
    const [challengeCookie = ""] = sessionCookiesOf({
      setCookies: viaChallenge.headers.getSetCookie(),
    });
    expect(challengeCookie).not.toBe("");
    expect(cookieShapeOf(passkeyCookie)).toEqual(cookieShapeOf(challengeCookie));
  });

  it("options は credential の一覧を持たず、browser に保存したどのパスキーでも選ばせる", function* () {
    const { status, body } = yield* anonymous().options();

    expect(status).toBe(200);
    expect(body).not.toHaveProperty("allowCredentials");
  });

  it.each([
    ["遷移先を付けた", TRUSTED, TRUSTED, TRUSTED],
    ["遷移先を付けない", undefined, "", DEFAULT],
  ])(
    "%s options は、TTL store に遷移先そのもの (無ければ空文字) を 1 つ預け、その値を読んでログインできる",
    function* ([, redirectUrl, held, returned]) {
      const me = yield* signedInActor();
      const passkey = yield* me.save();
      const client = anonymous();
      const heldBefore = ttlValuesHolding(held);

      const issued = challengeIn(yield* client.options(redirectUrl));

      expect(ttlValuesHolding(held)).toBe(heldBefore + 1);
      expect(yield* client.verify(assertionBy(passkey, issued))).toMatchObject(
        ok({ redirect_url: returned }),
      );
    },
  );

  it("options の発行から 5 分の 1 秒前に送った、保存した counter より大きい counter の応答は通る", function* () {
    const me = yield* signedInActor();
    const passkey = yield* me.save({ counter: 5 });
    const client = anonymous();
    const issuedAt = Date.now();
    const issued = yield* client.challenge();
    setSystemTime(new Date(issuedAt + CHALLENGE_LIFETIME_MS - 1000));

    expect((yield* client.verify(assertionBy(passkey, issued, { counter: 6 }))).status).toBe(200);
  });
});

describe("パスキーのログインの失敗は、理由を区別しない 1 種類で、cookie を発行しない", () => {
  type Client = ReturnType<typeof anonymous>;

  it.each([
    [
      "どの user も保存していない credential",
      (_: PasskeyActor, client: Client) =>
        Effect.map(client.challenge(), (issued) => assertionBy(newCredential(), issued)),
    ],
    [
      "削除したパスキー",
      Effect.fnUntraced(function* (me: PasskeyActor, client: Client) {
        const passkey = yield* me.save();
        yield* me.remove(passkey.id);
        return assertionBy(passkey, yield* client.challenge());
      }),
    ],
    ...[5, 4].map(
      (counter) =>
        [
          `保存した counter が 5 のパスキーの counter ${counter} の応答`,
          Effect.fnUntraced(function* (me: PasskeyActor, client: Client) {
            const passkey = yield* me.save({ counter: 5 });
            return assertionBy(passkey, yield* client.challenge(), { counter });
          }),
        ] as const,
    ),
    [
      "ログインに成功した challenge を使い直した応答",
      Effect.fnUntraced(function* (me: PasskeyActor, client: Client) {
        const passkey = yield* me.save();
        const issued = yield* client.challenge();
        expect((yield* client.verify(assertionBy(passkey, issued))).status).toBe(200);
        return assertionBy(passkey, issued, { counter: 2 });
      }),
    ],
    [
      "登録の options の challenge に署名した応答",
      Effect.fnUntraced(function* (me: PasskeyActor) {
        return assertionBy(yield* me.save(), yield* me.challenge);
      }),
    ],
    [
      "options の発行から 5 分を 1 秒過ぎた応答",
      Effect.fnUntraced(function* (me: PasskeyActor, client: Client) {
        const passkey = yield* me.save();
        const issuedAt = Date.now();
        const issued = yield* client.challenge();
        setSystemTime(new Date(issuedAt + CHALLENGE_LIFETIME_MS + 1000));
        return assertionBy(passkey, issued);
      }),
    ],
  ])("%s", function* ([, prepare]) {
    const me = yield* signedInActor();
    const client = anonymous();

    const response = yield* prepare(me, client);

    expect(yield* client.verify(response)).toEqual(REFUSED);
  });

  it("応答の検証の後、使った事実を記録する前にパスキーが消えた場合も同じ失敗になる", function* () {
    const me = yield* signedInActor();
    const losing = Layer.effect(
      PasskeyRepo,
      Effect.map(PasskeyRepo, (live) =>
        PasskeyRepo.of({
          ...live,
          recordPasskeyUse: (id, counter) =>
            live
              .deletePasskey(id, me.user.id)
              .pipe(Effect.andThen(live.recordPasskeyUse(id, counter))),
        }),
      ),
    ).pipe(Layer.provide(RepositoriesLive));

    const outcome = yield* anonymous(buildAppWith(losing)).signIn(yield* me.save());

    expect(outcome).toEqual(REFUSED);
  });

  it("ログインの options の challenge に署名した登録の応答は、登録の API で失敗し、パスキーは増えない", function* () {
    const me = yield* signedInActor();
    const issued = yield* anonymous().challenge();

    expect(yield* me.submit(signedRegistrationFor(issued).response)).toEqual(
      failed(400, "PasskeyRejected"),
    );
    expect(yield* me.savedIds).toEqual([]);
  });
});

describe("パスキーのログインの試行枠は IP ごと、endpoint ごとに 1 分で 10 回", () => {
  const options = (client: ReturnType<typeof anonymous>) => client.options(TRUSTED);
  const verify = (client: ReturnType<typeof anonymous>) => client.verify(unsaved());
  const exhaust = <A extends { readonly status: number }, E, R>(send: Effect.Effect<A, E, R>) =>
    Effect.forEach(Array.from({ length: ATTEMPTS_PER_MINUTE }), () =>
      Effect.map(send, ({ status }) => status),
    );

  it.each([
    ["options", options],
    ["検証", verify],
  ])("%sは 10 回目まで枠で止まらず、11 回目は試行枠の失敗になる", function* ([, send]) {
    const client = anonymous();

    expect(yield* exhaust(send(client))).not.toContain(429);
    expect(yield* send(client)).toMatchObject(RATE_LIMITED);
  });

  it("options の枠を使い切っても、検証は試行枠で止まらない", function* () {
    const client = anonymous();
    yield* exhaust(options(client));

    expect((yield* verify(client)).status).toBe(400);
  });

  it("TTL store で回数を数えられない時、11 回目の options と検証は試行枠で止まらない", function* () {
    const client = anonymous(buildAppWith(ttlStoreWithoutCounting));
    yield* exhaust(options(client));
    yield* exhaust(verify(client));

    expect((yield* options(client)).status).toBe(200);
    expect(yield* verify(client)).toEqual(REFUSED);
  });
});
