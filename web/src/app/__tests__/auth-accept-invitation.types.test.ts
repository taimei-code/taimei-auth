import { expect, test } from "bun:test";
import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { AcceptInvitationPage } from "../../invitation/pages/AcceptInvitation";

const ParentMessage = UiSchema.TaggedEnum({
  AcceptedInvitationAcceptInvitationPage: { redirectUrl: Schema.String },
  RequiredSignInAcceptInvitationPage: {},
});

const props = { invitationToken: "token", redirectUrl: "/account" };

const ParentHandlingEveryEvent = Html.component({
  name: "ParentHandlingEveryEvent",
  model: Schema.Struct({}),
  message: ParentMessage,
}).make({
  init: () => ({}),
  update: {
    AcceptedInvitationAcceptInvitationPage: ($) => $.model,
    RequiredSignInAcceptInvitationPage: ($) => $.model,
  },
  view: (h) =>
    AcceptInvitationPage(h, {
      props,
      onEmit: {
        AcceptedInvitation: ({ redirectUrl }) =>
          ParentMessage.AcceptedInvitationAcceptInvitationPage({ redirectUrl }),
        RequiredSignIn: () => ParentMessage.RequiredSignInAcceptInvitationPage(),
      },
    }),
});

const ParentMissingAnEventHandler = Html.component({
  name: "ParentMissingAnEventHandler",
  model: Schema.Struct({}),
  message: ParentMessage,
}).make({
  init: () => ({}),
  update: {
    AcceptedInvitationAcceptInvitationPage: ($) => $.model,
    RequiredSignInAcceptInvitationPage: ($) => $.model,
  },
  view: (h) =>
    AcceptInvitationPage(h, {
      props,
      // @ts-expect-error RequiredSignIn の handler が無いと、子の events を受け漏らす親は型エラーになる
      onEmit: {
        AcceptedInvitation: ({ redirectUrl }) =>
          ParentMessage.AcceptedInvitationAcceptInvitationPage({ redirectUrl }),
      },
    }),
});

test("子の events の handler を 1 つ欠いた親は型エラーになる (typecheck で検査する)", () => {
  expect([ParentHandlingEveryEvent, ParentMissingAnEventHandler]).toHaveLength(2);
});
