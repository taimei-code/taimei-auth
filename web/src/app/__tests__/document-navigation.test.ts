import { afterEach, expect, test } from "bun:test";
import { Effect, type Layer } from "effect";

import {
  DocumentNavigation,
  LeaveAfterAccountDeleted,
  LeaveToCompanySignup,
  LeaveToReauthentication,
  LeaveToSignIn,
  LoadDocument,
  ReplaceDocument,
} from "../document-navigation";

const ORIGIN = "http://auth.taimei-code.localhost:3100";
const APP_URL = "https://app.taimei-code.com/dashboard";
const originalWindow = globalThis.window;

afterEach(() => {
  globalThis.window = originalWindow;
});

const returningTo = (path: string, returnToPath: string) =>
  `${path}?service_name=accounts&redirect_url=${encodeURIComponent(`${ORIGIN}${returnToPath}`)}`;

const run = (command: {
  readonly effect: Effect.Effect<unknown, never, Layer.Success<typeof DocumentNavigation>>;
}) => Effect.runPromise(command.effect.pipe(Effect.provide(DocumentNavigation)));

test.each([
  ["LoadDocument", LoadDocument.make({ href: APP_URL }), "/auth/error", "assign", APP_URL],
  ["ReplaceDocument", ReplaceDocument.make({ href: APP_URL }), "/auth/mfa", "replace", APP_URL],
  [
    "LeaveToSignIn",
    LeaveToSignIn.make(),
    "/auth/mfa",
    "replace",
    returningTo("/auth/", "/auth/mfa"),
  ],
  [
    "LeaveToReauthentication",
    LeaveToReauthentication.make(),
    "/account/security",
    "replace",
    returningTo("/auth/reauthenticate", "/account/security"),
  ],
  [
    "LeaveAfterAccountDeleted",
    LeaveAfterAccountDeleted.make(),
    "/account",
    "replace",
    returningTo("/auth", "/account"),
  ],
  [
    "LeaveToCompanySignup",
    LeaveToCompanySignup.make(),
    "/account/members",
    "replace",
    returningTo("/auth/signup/company", "/account/members"),
  ],
])("%s は決まった URL へ document を移す", async (_name, command, pathname, method, href) => {
  const leaves: Array<readonly [string, string]> = [];
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    writable: true,
    value: {
      location: {
        origin: ORIGIN,
        pathname,
        search: "",
        hash: "",
        assign: (to: string) => leaves.push(["assign", to]),
        replace: (to: string) => leaves.push(["replace", to]),
      },
    },
  });
  await run(command);
  expect(leaves).toEqual([[method, href]]);
});
