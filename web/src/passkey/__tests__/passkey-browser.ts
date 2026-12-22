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
