import { Effect } from "effect";

export const REGISTRATION_OPTIONS = {
  rp: { name: "taimei", id: "auth.example.test" },
  user: { id: "dXNlcg", name: "me@example.test", displayName: "me@example.test" },
  challenge: "Y2hhbGxlbmdl",
  pubKeyCredParams: [],
};

export const CREATED_CREDENTIAL = {
  id: "Y3JlZGVudGlhbA",
  rawId: "Y3JlZGVudGlhbA",
  type: "public-key",
  response: { clientDataJSON: "e30", attestationObject: "YXR0" },
  clientExtensionResults: {},
};

const originalCredentials = Object.getOwnPropertyDescriptor(globalThis.navigator, "credentials");

const installPasskeyBrowser = (
  create: () => Promise<unknown>,
  get: (() => Promise<unknown>) | undefined,
  signalUnknown: ((unknown: unknown) => Promise<void>) | undefined,
) => {
  class StubPublicKeyCredential {
    constructor(readonly json: unknown) {}
    getClientExtensionResults() {
      return {};
    }
    toJSON() {
      return this.json;
    }
    static parseCreationOptionsFromJSON(json: unknown) {
      return json;
    }
    static parseRequestOptionsFromJSON(json: unknown) {
      return json;
    }
  }
  if (signalUnknown !== undefined) {
    Object.assign(StubPublicKeyCredential, { signalUnknownCredential: signalUnknown });
  }
  Object.defineProperty(globalThis, "PublicKeyCredential", {
    configurable: true,
    writable: true,
    value: StubPublicKeyCredential,
  });
  Object.defineProperty(globalThis.navigator, "credentials", {
    configurable: true,
    value: {
      create: async () => new StubPublicKeyCredential(await create()),
      get:
        get === undefined
          ? () => Promise.resolve(null)
          : async () => new StubPublicKeyCredential(await get()),
    },
  });
};

export const uninstallPasskeyBrowser = () => {
  Reflect.deleteProperty(globalThis, "PublicKeyCredential");
  if (originalCredentials === undefined) {
    Reflect.deleteProperty(globalThis.navigator, "credentials");
  } else {
    Object.defineProperty(globalThis.navigator, "credentials", originalCredentials);
  }
};

export const passkeyBrowser = ({
  create = () => Promise.resolve(CREATED_CREDENTIAL),
  get,
  signalUnknown,
}: Readonly<{
  create?: (() => Promise<unknown>) | undefined;
  get?: (() => Promise<unknown>) | undefined;
  signalUnknown?: ((unknown: unknown) => Promise<void>) | undefined;
}> = {}) =>
  Effect.acquireRelease(
    Effect.sync(() => installPasskeyBrowser(create, get, signalUnknown)),
    () => Effect.sync(uninstallPasskeyBrowser),
  );
