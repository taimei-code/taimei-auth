import { describe, expect } from "bun:test";
import { Effect } from "effect";
import { dbSuite } from "../../__tests__/scenario";
import { partial } from "../../__tests__/live-runner";
import { seedUser } from "../../__tests__/test-db";
import { DbError, TtlStoreError } from "../../errors";
import { MemoryKvStore } from "../../kv-store.memory";
import { memoryBackend } from "../../ttl-store";
import { TtlStore, ttlStoreLayer } from "../../ttl-store-service";
import { PasskeyRejected } from "../errors";
import { PasskeyRepo } from "../../repositories";
import { authenticationOptions, verifyAuthentication, verifyRegistration } from "../webauthn";
import {
  authHost,
  savePasskey,
  type SignatureAlgorithm,
  signedAuthentication,
  signedRegistration,
} from "./helpers";

const { it } = dbSuite("passkey-webauthn-test-");

const CHALLENGE = "Y2hhbGxlbmdlLWlzc3VlZC1ieS10aGUtb3B0aW9ucw";
const OTHER_HOST = "evil.example.net";
const ENTRUSTED_TO = "user-holding-the-challenge";

const clientDataCarrying = (challenge: unknown) =>
  Buffer.from(
    JSON.stringify({ type: "webauthn.create", challenge, origin: "https://unused.example" }),
  ).toString("base64url");

const registrationCarrying = (challenge: unknown) => ({
  id: "Y3JlZGVudGlhbA",
  rawId: "Y3JlZGVudGlhbA",
  type: "public-key" as const,
  clientExtensionResults: {},
  response: { clientDataJSON: clientDataCarrying(challenge), attestationObject: "" },
});

const authenticationCarrying = (challenge: unknown) => ({
  id: "Y3JlZGVudGlhbA",
  rawId: "Y3JlZGVudGlhbA",
  type: "public-key" as const,
  clientExtensionResults: {},
  response: { clientDataJSON: clientDataCarrying(challenge), authenticatorData: "", signature: "" },
});

const storeAnswering = (getAndDelete: TtlStore["Service"]["getAndDelete"]) =>
  partial<TtlStore["Service"]>({ getAndDelete });

const storeHolding = (entrusted: string, seen: string[] = [], holds: boolean = true) =>
  storeAnswering((key) =>
    Effect.sync(() => {
      seen.push(key.slice(key.lastIndexOf(":") + 1));
      return holds ? entrusted : null;
    }),
  );

const repoFinding = (
  findPasskeyByCredentialId: PasskeyRepo["Service"]["findPasskeyByCredentialId"],
) => partial<PasskeyRepo["Service"]>({ findPasskeyByCredentialId });

const registrationOf = (
  overrides: Partial<Parameters<typeof signedRegistration>[0]> = {},
): ReturnType<typeof signedRegistration> =>
  signedRegistration({
    algorithm: "ES256",
    challenge: CHALLENGE,
    userVerified: true,
    ...overrides,
  });

const verifyRegistrationWith = (
  response: ReturnType<typeof signedRegistration>["response"],
  store = storeHolding(ENTRUSTED_TO),
) =>
  verifyRegistration({ userId: ENTRUSTED_TO, response }).pipe(
    Effect.provideService(TtlStore, store),
  );

describe("応答の challenge の取り出しと行の引き当て", () => {
  const storeDown = storeAnswering(() => Effect.fail(new TtlStoreError({ cause: "store down" })));

  it.each([
    [
      "登録",
      verifyRegistration({ userId: "u", response: registrationCarrying(CHALLENGE) }).pipe(
        Effect.asVoid,
      ),
    ],
    [
      "認証",
      verifyAuthentication({ response: authenticationCarrying(CHALLENGE) }).pipe(Effect.asVoid),
    ],
  ])("%sの TTL store の障害は、不正な応答の失敗に変えず、そのまま返す", function* ([, verify]) {
    const failure = yield* verify.pipe(
      Effect.flip,
      Effect.provideService(TtlStore, storeDown),
      Effect.provideService(PasskeyRepo, partial<PasskeyRepo["Service"]>({})),
    );
    expect(failure).toBeInstanceOf(TtlStoreError);
  });

  it("base64url の 1〜128 文字でない challenge と文字列でない challenge は、TTL store を引かずに不正な応答の失敗になる", function* () {
    for (const challenge of ["A".repeat(129), "a+b", "", ["Y2hhbGxlbmdl"], 42, null]) {
      const seen: string[] = [];
      const failure = yield* verifyRegistration({
        userId: "u",
        response: registrationCarrying(challenge),
      }).pipe(Effect.flip, Effect.provideService(TtlStore, storeHolding("u", seen)));
      expect(seen).toEqual([]);
      expect(failure).toBeInstanceOf(PasskeyRejected);
    }
  });

  it("128 文字の challenge は TTL store を引く", function* () {
    const seen: string[] = [];
    yield* verifyRegistration({
      userId: "u",
      response: registrationCarrying("A".repeat(128)),
    }).pipe(Effect.flip, Effect.provideService(TtlStore, storeHolding("u", seen, false)));
    expect(seen).toEqual(["A".repeat(128)]);
  });

  it("base64url の文字でない credential の id の応答は、行を引かずに不正な応答の失敗になる", function* () {
    const looked: string[] = [];
    const failure = yield* verifyAuthentication({
      response: { ...authenticationCarrying(CHALLENGE), id: "ab\u0000cd", rawId: "ab\u0000cd" },
    }).pipe(
      Effect.flip,
      Effect.provideService(TtlStore, storeHolding("/account")),
      Effect.provideService(
        PasskeyRepo,
        repoFinding((id) => Effect.sync(() => (looked.push(id), undefined))),
      ),
    );
    expect(looked).toEqual([]);
    expect(failure).toBeInstanceOf(PasskeyRejected);
  });

  it("行の引き当てが DB で失敗すると、不正な応答の失敗に変えず、その失敗のまま返す", function* () {
    const failure = yield* verifyAuthentication({
      response: authenticationCarrying(CHALLENGE),
    }).pipe(
      Effect.flip,
      Effect.provideService(TtlStore, storeHolding("/account")),
      Effect.provideService(
        PasskeyRepo,
        repoFinding(() => Effect.fail(new DbError({ cause: "db down" }))),
      ),
    );
    expect(failure).toBeInstanceOf(DbError);
  });
});

describe("パスキーの登録の応答の検証", () => {
  it.each([
    ["ES256 の", { algorithm: "ES256" as const }],
    ["RS256 の", { algorithm: "RS256" as const }],
    ["credential の id が 1,023 byte の", { credentialIdBytes: 1023 }],
  ])(
    "正しく署名した %s 応答は検証を通り、作った credential の値が得られ、照合には応答の challenge が渡る",
    function* ([, overrides]) {
      const { response, made } = registrationOf(overrides);
      const seen: string[] = [];

      const verified = yield* verifyRegistrationWith(response, storeHolding(ENTRUSTED_TO, seen));

      expect({ ...verified, publicKey: [...verified.publicKey] }).toEqual({
        credentialId: made.id,
        publicKey: [...made.publicKey],
        counter: made.counter,
        aaguid: made.aaguid,
        transports: made.transports,
      });
      expect(seen).toEqual([CHALLENGE]);
    },
  );

  it.each([
    ["生体か PIN の確認が無い ES256 の応答", { userVerified: false }],
    ["生体か PIN の確認が無い RS256 の応答", { algorithm: "RS256" as const, userVerified: false }],
    ["auth ホストと違う origin で作った応答", { origin: `https://${OTHER_HOST}` }],
    ["auth ホストの host と違う RP ID で作った応答", { rpId: OTHER_HOST }],
    ["署名が合わない応答", { signatureMismatch: true as const }],
    [
      "検証する実行環境が扱えても固定の集合に無い ML-DSA-44 の応答",
      { algorithm: "ML-DSA-44" as const },
    ],
    ["credential の id が 1,024 byte の応答", { credentialIdBytes: 1024 }],
  ])("%sは不正な応答の失敗になる", function* ([, overrides]) {
    const failure = yield* Effect.flip(verifyRegistrationWith(registrationOf(overrides).response));

    expect(failure).toBeInstanceOf(PasskeyRejected);
  });

  it("challenge の照合が偽を返した応答は不正な応答の失敗になる", function* () {
    const store = storeHolding(ENTRUSTED_TO, [], false);

    const failure = yield* Effect.flip(verifyRegistrationWith(registrationOf().response, store));

    expect(failure).toBeInstanceOf(PasskeyRejected);
  });

  it("応答の transports に未知の文字列や文字列でない要素が混じっていても、結果の transports は含まれた既知の値だけを持つ", function* () {
    const transports = ["usb", "x".repeat(10_000), 42, null, { usb: true }, "usb", "hybrid"];

    const verified = yield* verifyRegistrationWith(registrationOf({ transports }).response);

    expect(verified.transports?.toSorted()).toEqual(["hybrid", "usb"]);
  });
});

describe("パスキーの認証の応答の検証", () => {
  const savedCredential = Effect.fnUntraced(function* (algorithm: SignatureAlgorithm = "ES256") {
    const owner = yield* seedUser(`owner-${crypto.randomUUID()}`);
    const { made, signer } = registrationOf({ algorithm });
    yield* savePasskey(owner.id, {
      credentialId: made.id,
      publicKey: made.publicKey,
      counter: 0,
      aaguid: made.aaguid,
      transports: made.transports,
    });
    const assertion = (
      overrides: Partial<Parameters<typeof signedAuthentication>[0]> = {},
    ): ReturnType<typeof signedAuthentication> =>
      signedAuthentication({
        credentialId: made.id,
        signer,
        challenge: CHALLENGE,
        userVerified: true,
        counter: 3,
        ...overrides,
      });
    return { userId: owner.id, signer, assertion };
  });

  it.each([["ES256" as const], ["RS256" as const]])(
    "保存した %s の credential の鍵で正しく署名した応答は検証を通り、保存した user が返り、行の counter が進み、照合には応答の challenge が渡る",
    function* ([algorithm]) {
      const { userId, assertion } = yield* savedCredential(algorithm);
      const response = assertion();
      const seen: string[] = [];

      const verified = yield* verifyAuthentication({ response }).pipe(
        Effect.provideService(TtlStore, storeHolding("/account", seen)),
      );

      expect(verified).toEqual({ userId, redirectUrl: "/account" });
      const row = yield* PasskeyRepo.use((repo) => repo.findPasskeyByCredentialId(response.id));
      expect(row?.counter).toBe(3);
      expect(seen).toEqual([CHALLENGE]);
    },
  );

  const rejects = Effect.fnUntraced(function* (
    response: ReturnType<typeof signedAuthentication>,
    holds: boolean = true,
  ) {
    const failure = yield* verifyAuthentication({ response }).pipe(
      Effect.flip,
      Effect.provideService(TtlStore, storeHolding("/account", [], holds)),
    );
    expect(failure).toBeInstanceOf(PasskeyRejected);
  });

  it.each([
    ["生体か PIN の確認が無い ES256 の応答", "ES256" as const, { userVerified: false }],
    ["生体か PIN の確認が無い RS256 の応答", "RS256" as const, { userVerified: false }],
    ["auth ホストと違う origin の応答", "ES256" as const, { origin: `https://${OTHER_HOST}` }],
    ["auth ホストの host と違う RP ID の応答", "ES256" as const, { rpId: OTHER_HOST }],
  ])("%sは不正な応答の失敗になる", function* ([, algorithm, overrides]) {
    const { assertion } = yield* savedCredential(algorithm);

    yield* rejects(assertion(overrides));
  });

  it("保存した credential の id で、保存した別の credential の鍵で署名した応答は不正な応答の失敗になる", function* () {
    const target = yield* savedCredential();
    const other = yield* savedCredential();

    yield* rejects(target.assertion({ signer: other.signer }));
  });

  it("challenge の照合が偽を返した応答は不正な応答の失敗になる", function* () {
    const { assertion } = yield* savedCredential();

    yield* rejects(assertion(), false);
  });
});

it("認証の options は生体か PIN の確認を必須にし、RP ID は auth ホストの host である", function* () {
  const options = yield* authenticationOptions({ redirectUrl: undefined }).pipe(
    Effect.provide(ttlStoreLayer(memoryBackend(new MemoryKvStore()))),
  );

  expect(options.userVerification).toBe("required");
  expect(options.rpId).toBe(authHost().hostname);
});
