import { Effect, Match } from "effect";
import { NotEnabled } from "../errors";
import type { MfaRegistrationState } from "../policy";

export const requireEnabled = <Row>(state: MfaRegistrationState<Row>) =>
  Match.valueTags(state, {
    Unregistered: () => Effect.fail(new NotEnabled()),
    Unverified: () => Effect.fail(new NotEnabled()),
    Enabled: Effect.succeed,
  });
