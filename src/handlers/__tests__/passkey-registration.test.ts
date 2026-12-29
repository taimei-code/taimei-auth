import { afterEach, describe, expect, setSystemTime } from "bun:test";
import { Deferred, Effect, Schema } from "effect";
import { fakeFlagship } from "../../../testing/feature-flags";
import { UserRepo } from "../../repositories";
import { answerOf, dbSuite, failed, ok, UNREADABLE_BODY } from "../../__tests__/scenario";
import {
  PAST_REAUTHENTICATION_WINDOW_MS,
  WITHIN_REAUTHENTICATION_WINDOW_MS,
} from "../../__tests__/session-helpers";
import { passkeyRepoWith } from "../../__tests__/test-layers";
import {
  ttlStoreWithoutChallengeLookup,
  ttlStoreWithoutCounting,
  ttlValuesHolding,
} from "../../__tests__/test-ttl-store";
import { enableMfaFor, wrongTotpCode } from "../../mfa/__tests__/helpers";
import { authHost } from "../../passkey/__tests__/helpers";
import { restoreKvStoreAfterEach } from "./helpers";
import {
  ATTEMPTS_PER_MINUTE,
  issuedActor,
  type PasskeyActor,
  RATE_LIMITED,
  REGISTRATION_OPTIONS,
  signedInActor,
  signedInAs,
  signedRegistrationFor,
  UNISSUED_CHALLENGE,
} from "./passkey-actor";
import { seedUser } from "../../__tests__/test-db";

const { it } = dbSuite("passkey-registration-test-");
restoreKvStoreAfterEach();
afterEach(() => {
  setSystemTime();
});

const CHALLENGE_LIFETIME_MS = 5 * 60 * 1000;
const REJECTED = failed(400, "PasskeyRejected");
const LIMIT_REACHED = failed(409, "PasskeyLimitReached");
const ALREADY_REGISTERED = failed(409, "PasskeyAlreadyRegistered");

const decodeTimeout = Schema.decodeUnknownSync(Schema.Struct({ timeout: Schema.Finite }));

const unissued = () => signedRegistrationFor(UNISSUED_CHALLENGE).response;

const browserShapedResponse = {
  id: "Y3JlZGVudGlhbA",
  rawId: "Y3JlZGVudGlhbA",
  type: "public-key",
  authenticatorAttachment: null,
  clientExtensionResults: { credProps: { rk: true } },
  response: {
    clientDataJSON: unissued().response.clientDataJSON,
    attestationObject: "o2NmbXRkbm9uZQ",
    authenticatorData: Buffer.from("authenticator-data").toString("base64url"),
    publicKey: "cHVibGljLWtleQ",
    publicKeyAlgorithm: -7,
    transports: ["internal", "hybrid", "some-future-transport"],
  },
};

describe("パスキーの登録の options と要求の形", () => {
  it("options の応答は cookie を設定せず、browser の作成の dialog が要る鍵を、生体か PIN の必須と自分の登録済みの credential だけの除外を含めて返し、dialog は challenge の 5 分より先に切れる", function* () {
    const me = yield* signedInActor();
    const other = yield* signedInActor("other");
    const own = [yield* me.save(), yield* me.save()];
    yield* other.save();

    const response = yield* me.request("POST", REGISTRATION_OPTIONS, {});
    const { status, body } = yield* answerOf(response);

    expect(response.headers.getSetCookie()).toEqual([]);
    expect(status).toBe(200);
    expect(body).toMatchObject({
      rp: { id: authHost().hostname },
      user: {
        id: Buffer.from(me.user.id).toString("base64url"),
        name: me.user.email,
        displayName: me.user.email,
      },
      pubKeyCredParams: [-8, -7, -257].map((alg) => ({ alg, type: "public-key" })),
      authenticatorSelection: { userVerification: "required", residentKey: "required" },
      excludeCredentials: own.map(({ credentialId }) => ({
        id: credentialId,
        type: "public-key",
        transports: ["internal", "hybrid"],
      })),
      extensions: { credProps: true },
    });
    expect(decodeTimeout(body).timeout).toBeLessThan(CHALLENGE_LIFETIME_MS);
  });

  it("browser の toJSON() が足す鍵、null の authenticatorAttachment、未知の transports を含む応答は、要求の形の検査を通って検証で落ちる", function* () {
    const me = yield* signedInActor();

    expect(yield* me.submit(browserShapedResponse)).toEqual(REJECTED);
  });

  it("response を欠く要求は、検証に届かず要求の形の検査で落ちる", function* () {
    const me = yield* signedInActor();
    const { response: _dropped, ...withoutResponse } = browserShapedResponse;

    expect(yield* me.submit(withoutResponse)).toEqual(UNREADABLE_BODY);
  });

  it("DB に置けない文字を含む id の応答は、保存済みかを引かずに検証で落ちる", function* () {
    const me = yield* signedInActor();

    expect(yield* me.submit({ ...browserShapedResponse, id: "ab\u0000cd" })).toEqual(REJECTED);
  });

  it("options を取ると、TTL store にその user の id そのものが 1 つ預けられる", function* () {
    const me = yield* signedInActor();
    const heldBefore = ttlValuesHolding(me.user.id);

    yield* me.options();

    expect(ttlValuesHolding(me.user.id)).toBe(heldBefore + 1);
  });

  it("パスキーが 10 本ある user の options は上限の失敗になり、TTL store にその user の challenge を置かない", function* () {
    const me = yield* signedInActor();
    yield* me.saveMany(10);
    const heldBefore = ttlValuesHolding(me.user.id);

    expect(yield* me.options()).toEqual(LIMIT_REACHED);
    expect(ttlValuesHolding(me.user.id)).toBe(heldBefore);
  });
});

describe("options の challenge で署名した応答の登録", () => {
  it.each([
    ["MFA を有効にしていない user", signedInActor()],
    [
      "どの flag も未公開になる (Flagship の評価に失敗する) 時の user",
      Effect.suspend(() => {
        const flags = fakeFlagship();
        flags.breakBinding();
        return signedInActor("owner", flags.layer);
      }),
    ],
    [
      "MFA が有効な user (確認コードを載せない)",
      Effect.tap(signedInActor(), (me) => enableMfaFor(me.user)),
    ],
    [
      "発行から 9 分の session の user",
      Effect.flatMap(seedUser("owner"), (user) =>
        issuedActor(user, WITHIN_REAUTHENTICATION_WINDOW_MS),
      ),
    ],
    [
      "TTL store で試行の回数を数えられない時の user",
      signedInActor("owner", ttlStoreWithoutCounting),
    ],
    ["パスキーが 9 本ある user", Effect.tap(signedInActor(), (me) => me.saveMany(9))],
  ])("%sは、送った credential の行が 1 つ増えて一覧に出る", function* ([, arrange]) {
    const me = yield* arrange;
    const before = yield* me.savedIds;

    const { signed, outcome } = yield* me.register();

    expect(outcome).toEqual(ok({ ok: true }));
    expect(yield* me.savedIds).toEqual([...before, signed.made.id]);
    expect(yield* me.listed).toHaveLength(before.length + 1);
  });

  it("options を取ってから 5 分が経つ 1 秒前に送った応答は成功する", function* () {
    const me = yield* signedInActor();
    const issuedAt = Date.now();
    const { response } = yield* me.sign();
    setSystemTime(new Date(issuedAt + CHALLENGE_LIFETIME_MS - 1000));

    expect(yield* me.submit(response)).toEqual(ok({ ok: true }));
  });

  it.each([
    [
      "登録に使った challenge で署名した別の credential の応答",
      Effect.fnUntraced(function* (me: PasskeyActor) {
        const challenge = yield* me.challenge;
        const first = yield* me.submit(signedRegistrationFor(challenge).response);
        expect(first.status).toBe(200);
        return signedRegistrationFor(challenge).response;
      }),
      REJECTED,
    ],
    [
      "届いて保存できたのに、browser がもう一度送った同じ応答",
      Effect.fnUntraced(function* (me: PasskeyActor) {
        const { response } = yield* me.sign();
        expect((yield* me.submit(response)).status).toBe(200);
        return response;
      }),
      ALREADY_REGISTERED,
    ],
    [
      "ほかの user が登録に使った応答",
      Effect.fnUntraced(function* (_: PasskeyActor, other: PasskeyActor) {
        const { response } = yield* other.sign();
        expect((yield* other.submit(response)).status).toBe(200);
        return response;
      }),
      REJECTED,
    ],
    [
      "ほかの user が取った challenge で署名した応答",
      (_: PasskeyActor, other: PasskeyActor) =>
        Effect.map(other.sign(), ({ response }) => response),
      REJECTED,
    ],
    [
      "確認の無い応答で失敗した challenge で署名し直した正しい応答",
      Effect.fnUntraced(function* (me: PasskeyActor) {
        const challenge = yield* me.challenge;
        yield* me.submit(signedRegistrationFor(challenge, { userVerified: false }).response);
        return signedRegistrationFor(challenge).response;
      }),
      REJECTED,
    ],
    [
      "options を取ってから 5 分を 1 秒過ぎた応答",
      Effect.fnUntraced(function* (me: PasskeyActor) {
        const issuedAt = Date.now();
        const { response } = yield* me.sign();
        setSystemTime(new Date(issuedAt + CHALLENGE_LIFETIME_MS + 1000));
        return response;
      }),
      REJECTED,
    ],
    [
      "options を取った後に user が消えた応答",
      Effect.fnUntraced(function* (me: PasskeyActor) {
        const { response } = yield* me.sign();
        yield* UserRepo.use((repo) => repo.deleteUser(me.user.id));
        return response;
      }),
      REJECTED,
    ],
    [
      "自分が保存済みの credential の応答",
      Effect.fnUntraced(function* (me: PasskeyActor) {
        const { response, made } = yield* me.sign();
        yield* me.save({ credentialId: made.id });
        return response;
      }),
      ALREADY_REGISTERED,
    ],
    [
      "ほかの user が保存済みの credential の応答",
      Effect.fnUntraced(function* (me: PasskeyActor, other: PasskeyActor) {
        const { response, made } = yield* me.sign();
        yield* other.save({ credentialId: made.id });
        return response;
      }),
      ALREADY_REGISTERED,
    ],
    [
      "9 本の時に取った challenge で署名し、10 本になった後に送る応答",
      Effect.fnUntraced(function* (me: PasskeyActor) {
        yield* me.saveMany(9);
        const { response } = yield* me.sign();
        yield* me.save();
        return response;
      }),
      LIMIT_REACHED,
    ],
  ])("%sは失敗し、どちらの user の行も増えない", function* ([, prepare, failure]) {
    const me = yield* signedInActor();
    const other = yield* signedInActor("other");
    const response = yield* prepare(me, other);
    const before = [yield* me.savedIds, yield* other.savedIds];

    expect(yield* me.submit(response)).toEqual(failure);
    expect([yield* me.savedIds, yield* other.savedIds]).toEqual(before);
  });

  it("最初の要求が保存している途中に同じ応答がもう一度届いても、使えるパスキーを PasskeyRejected と答えない", function* () {
    const saving = yield* Deferred.make<void>();
    const slowSaving = passkeyRepoWith((live) => ({
      insertPasskey: (...args) =>
        Deferred.succeed(saving, undefined).pipe(
          Effect.andThen(Effect.sleep("100 millis")),
          Effect.andThen(live.insertPasskey(...args)),
        ),
    }));
    const me = yield* signedInActor("owner", slowSaving);
    const { response, made } = yield* me.sign();

    const outcomes = yield* Effect.all(
      [me.submit(response), Deferred.await(saving).pipe(Effect.andThen(me.submit(response)))],
      { concurrency: "unbounded" },
    );

    expect(outcomes).toEqual([ok({ ok: true }), ALREADY_REGISTERED]);
    expect(yield* me.savedIds).toEqual([made.id]);
  });

  it("TTL store で challenge を取り出せない時の登録は、4xx でなく 500 の失敗になり、行が増えない", function* () {
    const me = yield* signedInActor();
    const { response } = yield* me.sign();
    const broken = signedInAs(me.user, ttlStoreWithoutChallengeLookup, me.cookie);

    expect((yield* broken.submit(response)).status).toBe(500);
    expect(yield* me.savedIds).toEqual([]);
  });
});

describe("パスキーの変更の試行枠は session ごとに 1 分で 10 回", () => {
  const missing = () => crypto.randomUUID();

  it.each([
    [
      "options を 10 回取った後の options",
      (me: PasskeyActor) => me.options(),
      (me: PasskeyActor) => me.options(),
    ],
    [
      "登録を 10 回送った後の登録",
      (me: PasskeyActor) => me.submit(unissued()),
      (me: PasskeyActor) => me.submit(unissued()),
    ],
    [
      "削除を 10 回送った後の options",
      (me: PasskeyActor) => me.remove(missing()),
      (me: PasskeyActor) => me.options(),
    ],
  ])("%sは試行枠の失敗になる", function* ([, consume, next]) {
    const me = yield* signedInActor();

    const statuses = yield* Effect.forEach(
      Array.from({ length: ATTEMPTS_PER_MINUTE }),
      () => Effect.map(consume(me), ({ status }) => status),
      { concurrency: "unbounded" },
    );

    expect(statuses).not.toContain(429);
    expect(yield* next(me)).toEqual(RATE_LIMITED);
  });

  it("options を 10 回取った後も、MFA の有効化の開始は試行枠の失敗にならない", function* () {
    const me = yield* signedInActor();
    yield* Effect.forEach(Array.from({ length: ATTEMPTS_PER_MINUTE }), () => me.options());

    expect((yield* me.post("/api/account/mfa/enroll")).status).toBe(200);
  });
});

describe("パスキーの登録は、発行から 10 分以内の session にだけ許す", () => {
  const staleAfter = Effect.fnUntraced(function* <A, E, R>(
    prepare: (me: PasskeyActor) => Effect.Effect<A, E, R>,
  ) {
    const me = yield* issuedActor(yield* seedUser("owner"), WITHIN_REAUTHENTICATION_WINDOW_MS);
    const send = yield* prepare(me);
    yield* me.ageBy(PAST_REAUTHENTICATION_WINDOW_MS);
    return { me, send };
  });
  const requestingOptions = (me: PasskeyActor) => Effect.succeed(me.options());
  const registering = (me: PasskeyActor) =>
    Effect.map(me.sign(), ({ response }) => me.submit(response));

  it.each([
    ["options の要求", requestingOptions],
    ["署名した応答の登録", registering],
  ])(
    "発行から 10 分を過ぎた session の%sは再認証が要る失敗になり、パスキーも challenge も増やさず、拒否の audit event を 1 件だけ残す",
    function* ([, prepare]) {
      const { me, send } = yield* staleAfter(prepare);
      const heldBefore = ttlValuesHolding(me.user.id);

      expect(yield* send).toEqual(failed(403, "ReauthenticationRequired"));
      expect(ttlValuesHolding(me.user.id)).toBe(heldBefore);
      expect(yield* me.savedIds).toEqual([]);
      expect(yield* me.audits("reauthentication_rejected")).toEqual([
        expect.objectContaining({ operation: "passkey_register" }),
      ]);
    },
  );

  it.each([
    ["options の要求", requestingOptions],
    ["署名した応答の登録", registering],
  ])(
    "試行枠を使い切った古い session の%sは試行枠の失敗になり、再認証による拒否の audit event を残さない",
    function* ([, prepare]) {
      const { me, send } = yield* staleAfter(prepare);
      yield* me.removeMissing(ATTEMPTS_PER_MINUTE);

      expect(yield* send).toEqual(RATE_LIMITED);
      expect(yield* me.audits("reauthentication_rejected")).toEqual([]);
    },
  );

  it("MFA が有効な user の古い session がコードを載せずに要求した options も、再認証が要る失敗になる", function* () {
    const user = yield* seedUser("owner");
    yield* enableMfaFor(user);
    const me = yield* issuedActor(user, PAST_REAUTHENTICATION_WINDOW_MS);

    expect(yield* me.options()).toEqual(failed(403, "ReauthenticationRequired"));
  });

  it("発行から 10 分を過ぎた session でも、パスキーの一覧を読めて、自分のパスキーを削除できる", function* () {
    const me = yield* issuedActor(yield* seedUser("owner"), PAST_REAUTHENTICATION_WINDOW_MS);
    const { id } = yield* me.save();

    expect(yield* me.listed).toEqual([id]);
    expect(yield* me.remove(id)).toEqual(ok({ ok: true }));
    expect(yield* me.listed).toEqual([]);
  });
});

describe("MFA が有効な user の options", () => {
  it("誤った確認コードを 5 回載せても、コードは確かめられず challenge を受け取り、MFA の無効化の試行は減らない", function* () {
    const me = yield* signedInActor();
    const { secret } = yield* enableMfaFor(me.user);
    const code = yield* wrongTotpCode(secret);
    const attempts = Array.from({ length: 5 });

    const options = yield* Effect.forEach(attempts, () =>
      me.post(REGISTRATION_OPTIONS, { totp_code: code }),
    );
    const disables = yield* Effect.forEach(attempts, () =>
      me.post("/api/account/mfa/disable", { code, kind: "totp" }),
    );

    expect(options.map(({ status }) => status)).toEqual([200, 200, 200, 200, 200]);
    expect(disables.map(({ status }) => status)).toEqual([400, 400, 400, 400, 400]);
  });
});
