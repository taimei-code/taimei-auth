import { describe } from "bun:test";
import { Effect } from "effect";
import { HtmlLocator } from "effect/ui/html/testing";
import { Locator, type TestHost } from "effect/ui/testing";

import { answer, button, it, refused, type Reply, SELF } from "../../shared/__tests__/screen";
import { invitationOnWire, memberOnWire } from "../../shared/__tests__/wire-rows";
import {
  type AccountApp,
  CHANGE_ROLE,
  COMPANIES,
  CREATED_INVITATION,
  dialog,
  email,
  INVITE,
  LEAVE_A,
  leaveOf,
  mateRole,
  MEMBERS,
  MEMBERS_A,
  openAccountApp,
  REMOVE_MATE,
  REVOKE,
  SECURITY,
} from "./account-app";

const INVITATIONS = "GET /api/account/companies/company-a/invitations";

const membersWithMate = (mateRoleOnServer: string) =>
  answer({
    members: [
      memberOnWire(SELF.id, "自分", "OWNER"),
      memberOnWire("user-mate", "仲間", mateRoleOnServer),
    ],
  });

type Change = Readonly<{
  request: string;
  send: (app: AccountApp) => Effect.Effect<unknown, unknown, TestHost.TestHost>;
  done: unknown;
  committed: readonly [request: string, reply: Reply];
  shows: (app: AccountApp) => Effect.Effect<unknown, unknown, TestHost.TestHost>;
}>;

const CHANGES: ReadonlyArray<readonly [string, Change]> = [
  [
    "役割の変更",
    {
      request: CHANGE_ROLE,
      send: ({ ui }) => ui.change(mateRole, "ADMIN"),
      done: { ok: true },
      committed: [MEMBERS_A, membersWithMate("ADMIN")],
      shows: ({ ui }) => ui.expect(mateRole).toHaveValue("ADMIN"),
    },
  ],
  [
    "メンバーの削除",
    {
      request: REMOVE_MATE,
      send: ({ ui }) =>
        Effect.andThen(
          ui.click(button(/を削除$/)),
          ui.click(Locator.inside(dialog("メンバーの削除"), button("削除する"))),
        ),
      done: { ok: true, account_deleted: false },
      committed: [MEMBERS_A, answer({ members: [memberOnWire(SELF.id, "自分", "OWNER")] })],
      shows: ({ ui }) =>
        Effect.andThen(
          ui.sees(Locator.text("(自分)")),
          ui.misses(HtmlLocator.label("user-mate@example.com の役割")),
        ),
    },
  ],
  [
    "招待の送信",
    {
      request: INVITE,
      send: ({ ui }) =>
        Effect.andThen(ui.type(email, "new@example.com"), ui.click(button("招待する"))),
      done: CREATED_INVITATION,
      committed: [
        INVITATIONS,
        answer({ invitations: [invitationOnWire("invitation-2", "new@example.com")] }),
      ],
      shows: ({ ui }) => ui.sees(button("new@example.com への招待を取消")),
    },
  ],
  [
    "招待の取り消し",
    {
      request: REVOKE,
      send: ({ ui }) => ui.click(button("invited@example.com への招待を取消")),
      done: { ok: true },
      committed: [
        INVITATIONS,
        answer({ invitations: [invitationOnWire("invitation-2", "rest@example.com")] }),
      ],
      shows: ({ ui }) =>
        Effect.andThen(
          ui.sees(button("rest@example.com への招待を取消")),
          ui.misses(button("invited@example.com への招待を取消")),
        ),
    },
  ],
];

describe("メンバーの画面で送った変更の応答の前に、page を離れて戻る", () => {
  it.each(CHANGES)("%sが済むと、戻った後の画面に変更の後の一覧を出す", function* ([, change]) {
    const app = yield* openAccountApp(MEMBERS);
    const sent = app.hold(change.request);
    yield* change.send(app);
    yield* app.visit(SECURITY);
    yield* app.visit(MEMBERS);
    app.api.on(...change.committed);
    yield* sent.answer(Response.json(change.done));
    yield* change.shows(app);
  });
});

it("メンバーを削除した応答の前に所属事業所へ移っても、オーナーの委譲の候補に、削除した人を出さない", function* () {
  const app = yield* openAccountApp(MEMBERS);
  app.api.on(LEAVE_A, refused("LastOwner"));
  const removal = app.hold(REMOVE_MATE);
  yield* app.ui.click(button(/を削除$/));
  yield* app.ui.click(Locator.inside(dialog("メンバーの削除"), button("削除する")));
  yield* app.visit(COMPANIES);
  yield* app.ui.blocked(leaveOf("事業所A"));

  app.api.on(MEMBERS_A, answer({ members: [memberOnWire(SELF.id, "自分", "OWNER")] }));
  yield* removal.answer(Response.json({ ok: true, account_deleted: false }));
  yield* app.ui.click(leaveOf("事業所A"));
  yield* app.ui.click(button(/のオーナーを委譲$/));

  yield* app.ui.sees(Locator.text("委譲できるメンバーがいません"));
  yield* app.ui.misses(button(/ に委譲$/));
});
