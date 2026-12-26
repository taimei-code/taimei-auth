import { Effect, Option } from "effect";

import { LeftPageSignal } from "../shared/left-page-signal";
import { SecurityChangesInFlight } from "../shared/security-changes-in-flight";
import { UnannouncedSpaRequests } from "../shared/spa-http-client";

export const mfaChanges = Effect.gen(function* () {
  const { mfa } = yield* UnannouncedSpaRequests;
  const leftPage = yield* LeftPageSignal;
  const inFlight = yield* SecurityChangesInFlight;
  return {
    activate: (args: Parameters<typeof mfa.activate<"decoded-only">>[0]) =>
      inFlight.during(
        leftPage.raisedIfPageLeft(mfa.activate(args), () => Option.some("MfaEnabled")),
      ),
    disable: (args: Parameters<typeof mfa.disable<"decoded-only">>[0]) =>
      inFlight.during(mfa.disable(args)),
  };
});
