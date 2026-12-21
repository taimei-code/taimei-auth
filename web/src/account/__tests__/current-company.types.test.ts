import { expect, test } from "bun:test";
import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import {
  CurrentCompanyMessage,
  CurrentCompanyModel,
  CurrentCompanyOutcome,
  init,
  stepped,
  switchTo,
} from "../current-company";
import { NO_COMPANY } from "./company-memberships";

const ProbeMessage = UiSchema.TaggedEnum({
  Selected: {},
  ReceivedCurrentCompanyMessage: { message: CurrentCompanyMessage },
});

const ProbeModel = Schema.Struct({
  company: CurrentCompanyModel,
  outcomes: Schema.Array(CurrentCompanyOutcome),
});

Html.component({
  name: "ForgetfulProbe",
  model: ProbeModel,
  message: ProbeMessage,
}).make({
  init: () => ({ company: init(NO_COMPANY), outcomes: [] }),
  update: {
    Selected: ($) =>
      // @ts-expect-error 変換の結果の受け手を 1 つでも欠くと進められない
      stepped(switchTo($.model.company, "company-a"), {
        // @ts-expect-error 受け手を欠くと、受け手の step から Model を推論できない
        set: (company) => $.evolve({ company }),
        toMessage: (message) => ProbeMessage.ReceivedCurrentCompanyMessage({ message }),
        // @ts-expect-error 受け手の一覧に ChangedCurrentMembership が足りない
        outcomes: {
          Notified: () => (step) => step,
          RequiredSignIn: () => (step) => step,
          RefreshedCompanyState: () => (step) => step,
        },
      }),
    ReceivedCurrentCompanyMessage: ($) => $.model,
  },
  view: (h) => h.div,
});

test("現在の事業所の変換の結果は、4 つの結果の受け手を全て要る (typecheck で検査する)", () => {
  expect(CurrentCompanyOutcome.guards.Notified).toBeFunction();
});
