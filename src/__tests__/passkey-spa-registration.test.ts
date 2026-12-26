import { afterEach, expect, setSystemTime, spyOn, test } from "bun:test";
import { Effect, Layer } from "effect";
import {
  PASSKEY_FAILURE_MESSAGES,
  passkeyFailureText,
} from "../../web/src/passkey/passkey-failure-messages";
import { passkeyChanges } from "../../web/src/passkey/passkey-changes";
import { SessionExpiryLive } from "../../web/src/shared/session-expiry";
import { LeftPageSignal } from "../../web/src/shared/left-page-signal";
import { SecurityChangesInFlight } from "../../web/src/shared/security-changes-in-flight";
import { SpaHttpClient } from "../../web/src/shared/spa-http-client";
import { restoreKvStoreAfterEach } from "../handlers/__tests__/helpers";
import {
  type PasskeyActor,
  signedInActor,
  signedRegistrationFor,
} from "../handlers/__tests__/passkey-actor";
import type { RegistrationOptions } from "../passkey/passkey-contract";
import { spaEndpointTable } from "../spa-contract-table";
import { fetchStub, withSpy } from "./live-runner";
import { dbSuite } from "./scenario";

const { it } = dbSuite("passkey-spa-registration-test-");
restoreKvStoreAfterEach();

const originalCredentials = Object.getOwnPropertyDescriptor(globalThis.navigator, "credentials");
afterEach(() => {
  setSystemTime();
  Reflect.deleteProperty(globalThis, "PublicKeyCredential");
  Reflect.deleteProperty(globalThis.navigator, "credentials");
  if (originalCredentials !== undefined) {
    Object.defineProperty(globalThis.navigator, "credentials", originalCredentials);
  }
});

type Dialog = (options: RegistrationOptions) => Promise<unknown>;

const installBrowser = (dialog: Dialog) => {
  class StubPublicKeyCredential {
    constructor(readonly json: unknown) {}
    toJSON() {
      return this.json;
    }
    static parseCreationOptionsFromJSON(json: RegistrationOptions) {
      return json;
    }
    static parseRequestOptionsFromJSON(json: unknown) {
      return json;
    }
  }
  Object.defineProperty(globalThis, "PublicKeyCredential", {
    configurable: true,
    writable: true,
    value: StubPublicKeyCredential,
  });
  Object.defineProperty(globalThis.navigator, "credentials", {
    configurable: true,
    value: {
      create: async ({ publicKey }: { readonly publicKey: RegistrationOptions }) =>
        new StubPublicKeyCredential(await dialog(publicKey)),
      get: () => Promise.resolve(null),
    },
  });
};

const MESSAGE_BY_TAG: { readonly [tag: string]: string | undefined } = PASSKEY_FAILURE_MESSAGES;

const registrationThroughSpa = (me: PasskeyActor) => {
  const requested: string[] = [];
  const toApp = fetchStub(async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    requested.push(`${request.method} ${url.pathname}`);
    const headers = new Headers(request.headers);
    headers.set("cookie", me.cookie);
    headers.set("sec-fetch-site", "same-origin");
    return me.app.request(`${url.pathname}${url.search}`, {
      method: request.method,
      headers,
      ...(request.method === "GET" ? {} : { body: await request.text() }),
    });
  });
  return withSpy(
    () => spyOn(globalThis, "fetch").mockImplementation(toApp),
    () =>
      Effect.gen(function* () {
        const { register } = yield* passkeyChanges;
        return yield* register;
      }).pipe(
        Effect.map((registration) => ({ kind: registration._tag, text: "" })),
        Effect.catch((failure) =>
          Effect.succeed({ kind: "Failed", text: MESSAGE_BY_TAG[failure._tag] }),
        ),
        Effect.provide(
          Layer.mergeAll(
            SpaHttpClient.layer("http://localhost:3100").pipe(Layer.provide(SessionExpiryLive)),
            SecurityChangesInFlight.layer,
            LeftPageSignal.layer,
          ),
        ),
        Effect.map((outcome) => ({ ...outcome, requested })),
      ),
  );
};

const OPTIONS_REQUEST = "POST /api/account/passkeys/registration-options";
const REGISTER_REQUEST = "POST /api/account/passkeys";

it("画面の登録の手順は、server の options で browser が作った応答を登録の API に送り、本人の credential が保存される", function* () {
  const me = yield* signedInActor();
  const answered: string[] = [];
  installBrowser(async ({ challenge }) => {
    const { response } = signedRegistrationFor(challenge);
    answered.push(response.id);
    return response;
  });

  const outcome = yield* registrationThroughSpa(me);

  expect(outcome).toEqual({
    kind: "Registered",
    text: "",
    requested: [OPTIONS_REQUEST, REGISTER_REQUEST],
  });
  expect(yield* me.savedIds).toEqual(answered);
  expect(yield* me.listed).toHaveLength(1);
});

it("dialog を取り消すと結果は取り消しになり、登録の API に要求を送らず、本人の credential は増えない", function* () {
  const me = yield* signedInActor();
  installBrowser(() =>
    Promise.reject(new DOMException("timed out or was not allowed", "NotAllowedError")),
  );

  const outcome = yield* registrationThroughSpa(me);

  expect(outcome).toEqual({ kind: "Cancelled", text: "", requested: [OPTIONS_REQUEST] });
  expect(yield* me.savedIds).toEqual([]);
});

it("options を取ってから 5 分を 1 秒過ぎて応答を送ると失敗になり、想定外の失敗とは別の文言が出る", function* () {
  const me = yield* signedInActor();
  installBrowser(async ({ challenge }) => {
    setSystemTime(new Date(Date.now() + 5 * 60 * 1000 + 1000));
    return signedRegistrationFor(challenge).response;
  });

  const { kind, text } = yield* registrationThroughSpa(me);

  expect(kind).toBe("Failed");
  expect(text ?? "").not.toBe("");
  expect(text).not.toBe(passkeyFailureText("Unexpected"));
  expect(yield* me.savedIds).toEqual([]);
});

test("SPA の API 契約がパスキーの API に宣言する失敗の種類 (未ログインと再認証が要る失敗を除く) のそれぞれに、空でない文言がある", () => {
  const tags = new Set(
    spaEndpointTable()
      .filter(({ name }) => name.startsWith("passkey."))
      .flatMap(({ failures }) => [...failures.keys()])
      .filter((tag) => tag !== "Unauthorized" && tag !== "ReauthenticationRequired"),
  );

  expect(tags.size).toBeGreaterThan(0);
  expect([...tags].filter((tag) => !MESSAGE_BY_TAG[tag])).toEqual([]);
});
