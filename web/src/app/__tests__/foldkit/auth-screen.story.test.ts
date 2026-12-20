import { describe, expect, test } from "bun:test";
import { Option } from "effect";
import {
  expect as expectScene,
  given as givenScene,
  label,
  role,
  scene,
  text,
} from "foldkit/scene";
import { Command, given, message, story } from "foldkit/story";
import { fromString, type Url } from "foldkit/url";

import * as SignInOrSignUp from "../../../auth/pages/foldkit/SignInOrSignUp";
import * as AcceptInvitation from "../../../invitation/pages/foldkit/AcceptInvitation";
import { init, Message, type Model, update, view } from "../../auth/foldkit/main";
import { ReplaceDocument, Message as NavigationMessage } from "../../foldkit/document-navigation";

const ORIGIN = "https://auth.taimei-code.com";
const SEARCH = new URLSearchParams({
  service_name: "taimei",
  redirect_url: "https://app.taimei-code.com/",
}).toString();

const urlOf = (href: string): Url =>
  Option.getOrThrowWith(fromString(href), () => new Error(`URL として読めない: ${href}`));

const modelAt = (path: string): Model => init(urlOf(`${ORIGIN}${path}`)).model;

describe("同じ種類の画面へ、query だけが違う URL で移る", () => {
  const OTHER_SEARCH = new URLSearchParams({
    service_name: "accounts",
    redirect_url: `${ORIGIN}/account`,
  }).toString();

  const typedEmailOn = (opened: Model) =>
    update(
      opened,
      Message.GotSignInOrSignUpMessage({
        message: SignInOrSignUp.Message.UpdatedEmail({ value: "user@example.com" }),
      }),
    ).model;

  const movedTo = (current: Model, href: string) =>
    update(current, Message.ChangedUrl({ url: urlOf(href) }));

  const callbackUrlSentFrom = (current: Model): unknown => {
    const submitted = update(
      current,
      Message.GotSignInOrSignUpMessage({
        message: SignInOrSignUp.Message.SubmittedMagicLinkForm(),
      }),
    );
    return (submitted.commands ?? []).find(
      (command) => command.name === SignInOrSignUp.SendMagicLink.name,
    )?.args?.["callbackUrl"];
  };

  test("ログイン画面は、service_name と redirect_url が違う URL へ移ると、入力中のメールアドレスを空に戻して作り直し、新規登録への link も新しい query にする", () => {
    const { model: next } = movedTo(
      typedEmailOn(modelAt(`/auth?${SEARCH}`)),
      `${ORIGIN}/auth?${OTHER_SEARCH}`,
    );
    scene(
      { update, view },
      givenScene(next),
      expectScene(text("taimei-auth にログイン")).toExist(),
      expectScene(label("メールアドレス")).toHaveValue(""),
      expectScene(role("link", { name: "新規登録" })).toHaveAttr(
        "href",
        `/auth/signup?${OTHER_SEARCH}`,
      ),
    );
  });

  test("ログイン画面は、redirect_url だけが違う URL へ移った後に Magic Link を送ると、新しい redirect_url を callback にする", () => {
    const searchOf = (redirectUrl: string) =>
      new URLSearchParams({ service_name: "taimei", redirect_url: redirectUrl }).toString();
    const { model: next } = movedTo(
      typedEmailOn(modelAt(`/auth?${searchOf("https://app.taimei-code.com/a")}`)),
      `${ORIGIN}/auth?${searchOf("https://app.taimei-code.com/b")}`,
    );
    expect(callbackUrlSentFrom(typedEmailOn(next))).toBe("https://app.taimei-code.com/b");
  });

  test("ログイン画面は、宣言していない query だけが違う URL へ移っても、画面を入れ直さず入力中のメールアドレスを保つ", () => {
    const typed = typedEmailOn(modelAt(`/auth?${SEARCH}`));
    const moved = movedTo(typed, `${ORIGIN}/auth?${SEARCH}&error=signin_failed`);
    expect(moved.commands ?? []).toEqual([]);
    expect(moved.model.pageVisit).toBe(typed.pageVisit);
    scene(
      { update, view },
      givenScene(moved.model),
      expectScene(label("メールアドレス")).toHaveValue("user@example.com"),
    );
  });

  describe("招待の受諾の画面", () => {
    const acceptUrl = (invitationToken: string, redirectUrl: string) =>
      `${ORIGIN}/auth/signup/accept-invitation?${new URLSearchParams({
        invitation_token: invitationToken,
        service_name: "taimei",
        redirect_url: redirectUrl,
      })}`;
    const FIRST = acceptUrl("token-1", "https://app.taimei-code.com/a");
    const SECOND = acceptUrl("token-2", "https://app.taimei-code.com/b");

    test("invitation_token と redirect_url が違う URL へ移ると、新しい token で受諾を送る", () => {
      const moved = movedTo(init(urlOf(FIRST)).model, SECOND);
      expect(moved.commands).toMatchObject([
        { name: AcceptInvitation.AcceptInvitation.name, args: { invitationToken: "token-2" } },
      ]);
    });

    test("invitation_token と redirect_url が違う URL へ移ると、受諾の後は新しい redirect_url へ移る", () => {
      const moved = movedTo(init(urlOf(FIRST)).model, SECOND);
      story(
        update,
        given(moved.model),
        message(
          Message.GotAcceptInvitationMessage({
            message: AcceptInvitation.Message.SucceededAcceptInvitation({
              visit: moved.model.pageVisit,
            }),
          }),
        ),
        Command.expectExact(ReplaceDocument({ href: "https://app.taimei-code.com/b" })),
        Command.resolve(ReplaceDocument, NavigationMessage.CompletedReplaceDocument()),
      );
    });
  });

  test("ログイン画面から新規登録画面へ移ると、入力を引き継がずに作り直し、新規登録の見出しを出す", () => {
    const { model: next } = movedTo(
      typedEmailOn(modelAt(`/auth?${SEARCH}`)),
      `${ORIGIN}/auth/signup?${SEARCH}`,
    );
    scene(
      { update, view },
      givenScene(next),
      expectScene(text("taimei に登録")).toExist(),
      expectScene(label("メールアドレス")).toHaveValue(""),
    );
  });
});
