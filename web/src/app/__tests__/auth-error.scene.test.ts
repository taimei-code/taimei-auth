import { describe, expect as expectBun, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NOTHING_RELEASED } from "@core/feature-flag-contract";
import { Effect } from "effect";
import type { HtmlHead } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { runOnTestHost, runScoped } from "../../shared/__tests__/effect-ui-runners";
import { LoadReleasedFeatures } from "../../shared/released-features";
import { AuthAppNoDeps } from "../auth/main";
import { authAppPropsAt, authRouteAt, playAuthAppAt } from "./auth-app-play";

const alert = HtmlLocator.role("alert");
const textInAlert = (text: string) => Locator.inside(alert, Locator.text(text));

const sceneAt = (pathAndSearch: string) =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(AuthAppNoDeps, authAppPropsAt(authRouteAt(pathAndSearch)));
    return s.resolve(LoadReleasedFeatures, NOTHING_RELEASED);
  });

describe("エラー画面は理由ごとの文言を alert で出す", () => {
  test.each([
    [
      "signin_failed",
      "ログインに失敗しました",
      "ログイン処理中にエラーが発生しました。再度お試しください。",
    ],
    [
      "signup_already_completed",
      "サインアップ済みです",
      "既に登録済みのアカウントです。ログイン画面からログインしてください。",
    ],
    [
      "invalid_redirect_url",
      "不正なリダイレクト URL",
      "リダイレクト先が許可されていません。ログインリクエストを発行したサービスから再度ログインしてください。",
    ],
  ])("理由 %s は title と description を出す", async (reason, title, description) => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* sceneAt(`/auth/error?reason=${reason}`);
        s.expect(textInAlert(title)).toExist().expect(textInAlert(description)).toExist();
      }),
    );
  });

  test.each([
    ["定義外の理由", "/auth/error?reason=bogus"],
    ["理由なし", "/auth/error"],
  ])("%s は既定の文言を出す", async (_label, href) => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* sceneAt(href);
        s.expect(textInAlert("エラーが発生しました"))
          .toExist()
          .expect(textInAlert("予期せぬエラーが発生しました。時間を置いて再度お試しください。"))
          .toExist();
      }),
    );
  });

  test.each([
    ["/auth の下の知らない path", "/auth/no-such-page"],
    ["/auth と /account の外の path", "/no-such-page"],
    ["root の path", "/"],
  ])("%s は既定の文言を出す", async (_label, href) => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* sceneAt(href);
        s.expect(textInAlert("エラーが発生しました")).toExist();
      }),
    );
  });
});

describe("エラー画面の document", () => {
  test("title は「エラー | taimei-auth」で、canonical と og:url を持たない。html の既定の title は「taimei-auth」で、canonical も og:url も持たない", async () => {
    const head = await runOnTestHost(
      playAuthAppAt("/auth/error?reason=signin_failed", ({ play }) =>
        Effect.succeed(play.root.head<HtmlHead.HtmlHead>()),
      ),
    );
    const html = readFileSync(join(import.meta.dir, "../../../index.html"), "utf8");

    expectBun(head.title).toBe("エラー | taimei-auth");
    expectBun(head.links.filter((link) => link.attributes.rel === "canonical")).toEqual([]);
    expectBun(head.meta.filter((meta) => meta.property === "og:url")).toEqual([]);
    expectBun(html).toContain("<title>taimei-auth</title>");
    expectBun(html).not.toMatch(/canonical|og:url/);
  });
});

describe("エラー画面は URL の理由が替わると文言を替える", () => {
  test("理由だけが違う URL へ移ると、新しい理由の title を出す", async () => {
    await runOnTestHost(
      playAuthAppAt("/auth/error?reason=signin_failed", ({ play, router }) =>
        Effect.gen(function* () {
          yield* router.navigate("/auth/error?reason=signup_already_completed");
          yield* play.expect(textInAlert("サインアップ済みです")).toExist();
          yield* play.expect(textInAlert("ログインに失敗しました")).toBeAbsent();
        }),
      ),
    );
  });
});
