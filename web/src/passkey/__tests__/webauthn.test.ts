import { afterEach, describe, expect } from "bun:test";
import { Clock, Effect } from "effect";

import { uninstallPasskeyBrowser } from "../../shared/__tests__/passkey-browser";
import { it } from "../../shared/__tests__/screen";
import { createPasskey, getPasskey, isPasskeySupported } from "../webauthn";

const FIVE_MINUTES_MS = 300_000;

const REGISTRATION_OPTIONS = {
  rp: { name: "taimei", id: "auth.example.test" },
  user: { id: "dXNlcg", name: "me@example.test", displayName: "me@example.test" },
  challenge: "Y2hhbGxlbmdl",
  pubKeyCredParams: [],
};

const AUTHENTICATION_OPTIONS = { challenge: "Y2hhbGxlbmdl", rpId: "auth.example.test" };

const CREDENTIAL = { id: "Y3JlZGVudGlhbA", rawId: "Y3JlZGVudGlhbA", type: "public-key" };
const REGISTRATION_JSON = {
  ...CREDENTIAL,
  response: { clientDataJSON: "e30", attestationObject: "YXR0" },
};
const ASSERTION_JSON = {
  ...CREDENTIAL,
  response: { clientDataJSON: "e30", authenticatorData: "YXV0aA", signature: "c2ln" },
};

const CRED_PROPS = { credProps: { rk: true } };

const MISSING_PARTS = [
  "PublicKeyCredential",
  "navigator.credentials",
  "parseCreationOptionsFromJSON",
  "parseRequestOptionsFromJSON",
  "toJSON",
] as const;

type Browser = Readonly<{
  create?: () => Promise<unknown>;
  get?: () => Promise<unknown>;
  without?: (typeof MISSING_PARTS)[number];
  extensionResults?: () => unknown;
}>;

const installBrowser = ({
  create = () => Promise.resolve(REGISTRATION_JSON),
  get = () => Promise.resolve(ASSERTION_JSON),
  without,
  extensionResults = () => ({}),
}: Browser = {}) => {
  const createdWith: unknown[] = [];
  class StubPublicKeyCredential {
    constructor(readonly json: unknown) {}
    getClientExtensionResults() {
      return extensionResults();
    }
    toJSON() {
      if (this.json instanceof Error) {
        throw this.json;
      }
      return this.json;
    }
    static parseCreationOptionsFromJSON(json: unknown) {
      return { parsedFrom: json };
    }
    static parseRequestOptionsFromJSON(json: unknown) {
      return json;
    }
  }
  if (without === "parseCreationOptionsFromJSON" || without === "parseRequestOptionsFromJSON") {
    Reflect.deleteProperty(StubPublicKeyCredential, without);
  }
  if (without === "toJSON") {
    Reflect.deleteProperty(StubPublicKeyCredential.prototype, without);
  }
  if (without !== "PublicKeyCredential") {
    Object.defineProperty(globalThis, "PublicKeyCredential", {
      configurable: true,
      writable: true,
      value: StubPublicKeyCredential,
    });
  }
  if (without !== "navigator.credentials") {
    Object.defineProperty(globalThis.navigator, "credentials", {
      configurable: true,
      value: {
        create: async (options: { readonly publicKey?: unknown }) => {
          createdWith.push(options.publicKey);
          return new StubPublicKeyCredential(await create());
        },
        get: async () => new StubPublicKeyCredential(await get()),
      },
    });
  }
  return { createdWith };
};

afterEach(uninstallPasskeyBrowser);

const clockReading = (elapsedMs: number): Clock.Clock => {
  const remaining = [0n, BigInt(elapsedMs) * 1_000_000n];
  const next = () => remaining.shift() ?? 0n;
  return {
    currentTimeMillisUnsafe: () => 0,
    currentTimeMillis: Effect.succeed(0),
    currentTimeNanosUnsafe: () => 0n,
    currentTimeNanos: Effect.succeed(0n),
    monotonicTimeNanosUnsafe: next,
    monotonicTimeNanos: Effect.sync(next),
    sleep: () => Effect.void,
  };
};

const outcomeOf = <A extends { readonly _tag: string }, E extends { readonly _tag: string }>(
  ceremony: Effect.Effect<A, E>,
  elapsedMs = 0,
) =>
  ceremony.pipe(
    Effect.match({ onFailure: ({ _tag }) => _tag, onSuccess: ({ _tag }) => _tag }),
    Effect.provideService(Clock.Clock, clockReading(elapsedMs)),
  );

const bothOutcomes = (elapsedMs = 0, options: Readonly<{ timeout?: number }> = {}) =>
  Effect.all({
    created: outcomeOf(createPasskey({ ...REGISTRATION_OPTIONS, ...options }), elapsedMs),
    asserted: outcomeOf(getPasskey({ ...AUTHENTICATION_OPTIONS, ...options }), elapsedMs),
  });

const rejected = (name: string) => () => Promise.reject(new DOMException("rejected", name));

const FAILED = { created: "PasskeyCreationFailed", asserted: "PasskeyAssertionFailed" };
const TIMED_OUT = { created: "PasskeyRejected", asserted: "PasskeyAssertionFailed" };
const CANCELLED = { created: "Cancelled", asserted: "Cancelled" };

describe("browser がパスキーに対応しているかの判定", () => {
  it("WebAuthn の API と JSON の補助の API が揃った browser では、対応していると判定する", function* () {
    installBrowser();
    expect(yield* isPasskeySupported).toBe(true);
  });

  it.each(MISSING_PARTS.map((part) => [part] as const))(
    "%s が無い browser では、対応していないと判定し、作成も認証も dialog を開かずに失敗する",
    function* ([part]) {
      const browser = installBrowser({ without: part });
      expect(yield* isPasskeySupported).toBe(false);
      expect(yield* bothOutcomes()).toEqual(FAILED);
      expect(browser.createdWith).toEqual([]);
    },
  );
});

describe("browser の作成と認証の失敗の分類", () => {
  it.each([
    ["NotAllowedError (dialog の取り消し)", "NotAllowedError", CANCELLED],
    [
      "InvalidStateError (除外に挙げたパスキーが端末にある)",
      "InvalidStateError",
      { created: "PasskeyAlreadyRegistered", asserted: "PasskeyAssertionFailed" },
    ],
    ["SecurityError", "SecurityError", FAILED],
    ["UnknownError", "UnknownError", FAILED],
  ])("%s で拒まれた時の作成と認証の結果", function* ([, name, outcomes]) {
    installBrowser({ create: rejected(name), get: rejected(name) });
    expect(yield* bothOutcomes()).toEqual(outcomes);
  });

  it("DOMException でない NotAllowedError で拒まれても、取り消しになる", function* () {
    const dismissed = Object.assign(new Error("dismissed"), { name: "NotAllowedError" });
    installBrowser({ create: () => Promise.reject(dismissed) });
    expect(yield* outcomeOf(createPasskey(REGISTRATION_OPTIONS))).toBe("Cancelled");
  });

  it.each([
    ["timeout を過ぎて", { timeout: FIVE_MINUTES_MS }, FIVE_MINUTES_MS, TIMED_OUT],
    ["timer が 1 秒早く切れて", { timeout: FIVE_MINUTES_MS }, FIVE_MINUTES_MS - 1_000, TIMED_OUT],
    ["timeout より前に", { timeout: FIVE_MINUTES_MS }, 10_000, CANCELLED],
    ["timeout の無い options で長く経ってから", {}, FIVE_MINUTES_MS * 10, CANCELLED],
  ])(
    "%s NotAllowedError で閉じた時は、経過時間で時間切れと取り消しを分ける",
    function* ([, options, elapsed, outcomes]) {
      installBrowser({ create: rejected("NotAllowedError"), get: rejected("NotAllowedError") });
      expect(yield* bothOutcomes(elapsed, options)).toEqual(outcomes);
    },
  );

  it.each([
    ["API の形でない JSON を返す", { id: "only-id" }],
    ["toJSON で投げる", new TypeError("toJSON is broken")],
  ])("browser が%s時は、失敗になる", function* ([, returned]) {
    const reply = () => Promise.resolve(returned);
    installBrowser({ create: reply, get: reply });
    expect(yield* bothOutcomes()).toEqual(FAILED);
  });
});

describe("browser の応答を API に送る形にする", () => {
  it("作成の API には、server の options を parseCreationOptionsFromJSON で変換した値を渡す", function* () {
    const browser = installBrowser();
    yield* createPasskey(REGISTRATION_OPTIONS);
    expect(browser.createdWith).toEqual([{ parsedFrom: REGISTRATION_OPTIONS }]);
  });

  const unreadable = () => {
    throw new TypeError("Illegal invocation");
  };

  it.each([
    ["toJSON が拡張の結果を返さない (1Password)", {}, () => CRED_PROPS, CRED_PROPS],
    ["toJSON が拡張の結果を返す", { clientExtensionResults: CRED_PROPS }, () => ({}), CRED_PROPS],
    ["どちらからも拡張の結果を読めない", {}, unreadable, {}],
  ])(
    "%s browser でも、拡張の結果を添えて送れる形にする",
    function* ([, fromToJSON, extensionResults, sent]) {
      installBrowser({
        create: () => Promise.resolve({ ...REGISTRATION_JSON, ...fromToJSON }),
        get: () => Promise.resolve({ ...ASSERTION_JSON, ...fromToJSON }),
        extensionResults,
      });
      expect(yield* createPasskey(REGISTRATION_OPTIONS)).toMatchObject({
        _tag: "Created",
        response: { ...REGISTRATION_JSON, clientExtensionResults: sent },
      });
      expect(yield* getPasskey(AUTHENTICATION_OPTIONS)).toMatchObject({
        _tag: "Asserted",
        response: { ...ASSERTION_JSON, clientExtensionResults: sent },
      });
    },
  );
});
