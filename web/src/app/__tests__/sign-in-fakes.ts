import { Effect, Schema } from "effect";
import { TestHost } from "effect/ui/testing";

import { fetchStub } from "../../shared/__tests__/replying-spa-http-client";

const MagicLinkRequest = Schema.fromJsonString(Schema.Struct({ callbackURL: Schema.String }));
export const decodeMagicLinkRequest = Schema.decodeUnknownSync(MagicLinkRequest);

type FetchCall = Readonly<{ url: string; body: string }>;

export const answeringFetchWith = (reply: (call: FetchCall) => Promise<Response>) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const original = globalThis.fetch;
      globalThis.fetch = fetchStub(async (input, init) =>
        reply({
          url: input instanceof Request ? input.url : String(input),
          body: typeof init?.body === "string" ? init.body : "",
        }),
      );
      return original;
    }),
    (original) =>
      Effect.sync(() => {
        globalThis.fetch = original;
      }),
  );

export const MAGIC_LINK_SENT = { status: true };

const ARRIVAL_POLLS = 500;

export const arrivedWithin = (condition: () => boolean) =>
  Effect.gen(function* () {
    for (let poll = 0; poll < ARRIVAL_POLLS && !condition(); poll += 1) {
      yield* TestHost.settle;
      yield* Effect.promise(() => Bun.sleep(2));
    }
    if (!condition()) {
      return yield* Effect.die(new Error("待っていた応答が届かなかった"));
    }
  });

const WEBAUTHN_GLOBALS = ["PublicKeyCredential"] as const;

export const withPasskeySupport = <A, E, R>(body: Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const original = Object.getOwnPropertyDescriptor(globalThis, WEBAUTHN_GLOBALS[0]);
      const credentials = Object.getOwnPropertyDescriptor(navigator, "credentials");
      class SupportedPublicKeyCredential {
        static parseCreationOptionsFromJSON() {}
        static parseRequestOptionsFromJSON() {}
        toJSON() {}
      }
      Object.defineProperty(globalThis, WEBAUTHN_GLOBALS[0], {
        configurable: true,
        value: SupportedPublicKeyCredential,
      });
      Object.defineProperty(navigator, "credentials", {
        configurable: true,
        value: { create: () => {}, get: () => {} },
      });
      return { original, credentials };
    }),
    () => body,
    ({ original, credentials }) =>
      Effect.sync(() => {
        if (original === undefined) {
          Reflect.deleteProperty(globalThis, WEBAUTHN_GLOBALS[0]);
        } else {
          Object.defineProperty(globalThis, WEBAUTHN_GLOBALS[0], original);
        }
        if (credentials === undefined) {
          Reflect.deleteProperty(navigator, "credentials");
        } else {
          Object.defineProperty(navigator, "credentials", credentials);
        }
      }),
  );
