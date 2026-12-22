export const REGISTRATION_OPTIONS = {
  rp: { name: "taimei" },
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

export const installPasskeyBrowser = (create: () => Promise<unknown>) => {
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
  Object.defineProperty(globalThis, "PublicKeyCredential", {
    configurable: true,
    writable: true,
    value: StubPublicKeyCredential,
  });
  Object.defineProperty(globalThis.navigator, "credentials", {
    configurable: true,
    value: {
      create: async () => new StubPublicKeyCredential(await create()),
      get: () => Promise.resolve(null),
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
