import { afterEach, expect, test } from "bun:test";
import { Effect, type Layer } from "effect";

import {
  DocumentNavigation,
  LeaveAfterAccountDeleted,
  LeaveToCompanySignup,
  LeaveToReauthentication,
  LeaveToSignIn,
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
  ["ReplaceDocument", ReplaceDocument.make({ href: APP_URL }), "/auth/mfa", APP_URL],
  ["LeaveToSignIn", LeaveToSignIn.make(), "/auth/mfa", returningTo("/auth/", "/auth/mfa")],
  [
    "LeaveToReauthentication",
    LeaveToReauthentication.make(),
    "/account/security",
    returningTo("/auth/reauthenticate", "/account/security"),
  ],
  [
    "LeaveAfterAccountDeleted",
    LeaveAfterAccountDeleted.make(),
    "/account",
    returningTo("/auth", "/account"),
  ],
  [
    "LeaveToCompanySignup",
    LeaveToCompanySignup.make(),
    "/account/members",
    returningTo("/auth/signup/company", "/account/members"),
  ],
])("%s は決まった URL へ document を置き換える", async (_name, command, pathname, href) => {
  const leaves: string[] = [];
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    writable: true,
    value: {
      location: {
        origin: ORIGIN,
        pathname,
        search: "",
        hash: "",
        replace: (to: string) => leaves.push(to),
      },
    },
  });
  await run(command);
  expect(leaves).toEqual([href]);
});
