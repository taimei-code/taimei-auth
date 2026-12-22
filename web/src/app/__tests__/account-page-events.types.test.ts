import { expect, test } from "bun:test";
import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { ProfilePage } from "../../account/page-contracts";
import { NO_COMPANY } from "../../account/__tests__/company-memberships";

const ParentMessage = UiSchema.TaggedEnum({ NotifiedPage: {}, RequiredSignInPage: {} });

const PROFILE = { key: "/account", props: { companyMemberships: NO_COMPANY } };

const ParentMissingAnEventHandler = Html.component({
  name: "ParentMissingAnEventHandler",
  model: Schema.Null,
  message: ParentMessage,
}).make({
  init: () => null,
  update: { NotifiedPage: ($) => $.model, RequiredSignInPage: ($) => $.model },
  view: (h) =>
    h.div(
      ProfilePage.render(h, {
        ...PROFILE,
        // @ts-expect-error RequiredSignIn の handler が無いと、page の events を受け漏らす親は型エラーになる
        onEmit: { Notified: () => ParentMessage.NotifiedPage() },
        fallback: () => h.p("準備中"),
      }),
    ),
});

test("page の契約の events の handler を 1 つ欠いた親は型エラーになる (typecheck で検査する)", () => {
  expect(ParentMissingAnEventHandler).toBeDefined();
});
