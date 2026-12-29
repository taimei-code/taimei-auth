import { describe, expect } from "bun:test";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { accountPageServices } from "../../account/__tests__/account-page";
import {
  answer,
  it,
  refused,
  responseLimitPasses,
  screenOf,
  TIMED_OUT,
  undeclared,
  UNEXPECTED_FAILURE,
  type Wire,
  wire,
} from "../../shared/__tests__/screen";
import { AcceptInvitationPage, AcceptInvitationPageEvents } from "../pages/AcceptInvitation";

const SESSION = "GET /api/auth/get-session";
const ACCEPT = "POST /api/account/accept-invitation";

const STATUS = HtmlLocator.role("status");
const HEADING = HtmlLocator.role("heading", { name: "招待を受諾できませんでした" });

const REDIRECT_URL = "https://app.taimei-code.com/members";
const ACCEPTED = AcceptInvitationPageEvents.AcceptedInvitation({ redirectUrl: REDIRECT_URL });

const wording = (text: string) => Locator.text(text, { exact: true });

const acceptingApi = () => wire({ [ACCEPT]: answer({ ok: true, company_id: "company-a" }) });

const openPage = (api: Wire, ...[invitationToken]: ReadonlyArray<string | undefined>) =>
  screenOf(
    HtmlPlay.make(AcceptInvitationPage.pipe(Component.provide(accountPageServices(api))), {
      invitationToken,
      redirectUrl: REDIRECT_URL,
    }),
    api,
  );

describe("招待の受諾", () => {
  it("開くと受諾を 1 回だけ送り、読み込み中を出したまま、成功で戻り先を知らせる", function* () {
    const api = acceptingApi();
    const accept = api.hold(ACCEPT);
    const { ui, emitted } = yield* openPage(api, "token");
    yield* ui.sees(STATUS);
    yield* ui.misses(HEADING);
    expect(api.bodyOf(ACCEPT)).toEqual({ invitation_token: "token" });
    yield* accept.answer(Response.json({ ok: true, company_id: "company-a" }));
    yield* ui.sees(STATUS);
    expect(emitted).toEqual([ACCEPTED]);
    expect(api.countOf(ACCEPT)).toBe(1);
  });

  it.each([
    ["無い", undefined],
    ["空", ""],
  ])("招待のトークンが%sと、何も送らずに見つからない旨を出す", function* ([, token]) {
    const api = acceptingApi();
    const { ui } = yield* openPage(api, token);
    yield* ui.sees(HEADING, wording("招待トークンが見つかりません。"));
    expect([api.countOf(SESSION), api.countOf(ACCEPT)]).toEqual([0, 0]);
  });

  it.each([
    [
      "EmailMismatch",
      refused("EmailMismatch"),
      "この招待は別のメールアドレス宛です。招待されたアドレスでログインし直してください。",
    ],
    ["ExpiredOrUsed", refused("ExpiredOrUsed"), "この招待は期限切れか、既に使用されています。"],
    ["NotFound", refused("NotFound"), "招待が見つかりません。"],
    ["UnknownError", undeclared(500, "UnknownError"), "招待の受諾に失敗しました。"],
    ["Unexpected", UNEXPECTED_FAILURE, "招待の受諾に失敗しました。"],
  ] as const)(
    "受諾が %s で失敗すると、その文言と /account へ戻る link を出す",
    function* ([, reply, text]) {
      const api = acceptingApi();
      api.on(ACCEPT, reply);
      const { ui, emitted } = yield* openPage(api, "token");
      yield* ui.sees(HEADING, wording(text));
      yield* ui
        .expect(HtmlLocator.role("link", { name: "アカウントに戻る" }))
        .toHaveAttributes({ href: "/account" });
      yield* ui.misses(STATUS);
      expect(emitted).toEqual([]);
    },
  );

  it("session の確認が 500 を返すと、session 切れとみなさず、受諾を送らずに失敗を出す", function* () {
    const api = acceptingApi();
    api.on(SESSION, () => new Response(null, { status: 500 }));
    const { ui } = yield* openPage(api, "token");
    yield* ui.sees(HEADING, wording("招待の受諾に失敗しました。"));
    expect([api.countOf(ACCEPT), api.signInRequired()]).toEqual([0, false]);
  });

  it("受諾の応答が時間切れになると、済んだか確かめられなかった旨を出す", function* () {
    const api = acceptingApi();
    api.hold(ACCEPT);
    const { ui } = yield* openPage(api, "token");
    yield* responseLimitPasses;
    yield* ui.sees(HEADING, wording(TIMED_OUT));
  });

  it.each([
    ["session が無い", SESSION, answer(null), 0],
    ["受諾が Unauthorized を返す", ACCEPT, refused("Unauthorized"), 1],
  ])("%sと、失敗の文言を出さずにログインを頼む", function* ([, request, reply, sent]) {
    const api = acceptingApi();
    api.on(request, reply);
    const { ui, emitted } = yield* openPage(api, "token");
    yield* ui.misses(HEADING);
    expect([emitted, api.signInRequired()]).toEqual([[], true]);
    expect(api.countOf(ACCEPT)).toBe(sent);
  });
});
