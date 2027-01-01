import { Effect, Option } from "effect";

import { LeftPageSignal } from "../shared/left-page-signal";
import { UnannouncedSpaRequests } from "../shared/spa-http-client";

export const mfaChanges = Effect.gen(function* () {
  const { mfa } = yield* UnannouncedSpaRequests;
  const leftPage = yield* LeftPageSignal;
  return {
    activate: (args: Parameters<typeof mfa.activate<"decoded-only">>[0]) =>
      leftPage.raisedIfPageLeft(mfa.activate(args), () => Option.some("MfaEnabled")),
  };
});
