import { describe, test } from "bun:test";
import { Effect } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { runScoped } from "../../shared/__tests__/effect-ui-runners";
import { LoadSessions, SessionsMessage, SessionsNoDeps } from "../pages/Sessions";

const loadedWith = (result: typeof SessionsMessage.Type) =>
  Effect.map(HtmlScene.make(SessionsNoDeps, {}), (s) => s.resolve(LoadSessions, result));

describe("セッションの画面", () => {
  test("読み込み中は status を出す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(SessionsNoDeps, {});
        s.expect(HtmlLocator.role("heading", { name: "セッション" }))
          .toExist()
          .expect(HtmlLocator.role("status"))
          .toExist();
        s.resolve(LoadSessions, SessionsMessage.FailedLoadSessions());
      }),
    );
  });

  test("better-auth が失敗を返すと失敗の文言を alert で出し、セッションが無いとは出さない", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* loadedWith(SessionsMessage.FailedLoadSessions());
        s.expect(HtmlLocator.role("alert"))
          .toHaveText("セッションの取得に失敗しました")
          .expect(Locator.text("アクティブなセッションはありません。"))
          .toBeAbsent();
      }),
    );
  });

  test("空の一覧ならセッションが無いと出す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* loadedWith(SessionsMessage.SucceededLoadSessions({ sessions: [] }));
        s.expect(Locator.text("アクティブなセッションはありません。")).toExist();
      }),
    );
  });

  test("一覧の session の user agent を出す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* loadedWith(
          SessionsMessage.SucceededLoadSessions({
            sessions: [
              {
                id: "s1",
                userAgent: "Firefox on Linux",
                ipAddress: "127.0.0.1",
                expiresAtLabel: "2026/11/09 9:00",
              },
            ],
          }),
        );
        s.expect(Locator.text("Firefox on Linux")).toExist();
      }),
    );
  });

  test("user agent と IP address の無い session は、不明なデバイスと — を期限と並べて出す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* loadedWith(
          SessionsMessage.SucceededLoadSessions({
            sessions: [
              { id: "s1", userAgent: "", ipAddress: "", expiresAtLabel: "2026/11/09 9:00" },
            ],
          }),
        );
        s.expect(HtmlLocator.role("listitem")).toHaveText(
          "不明なデバイスIP: — ・ 期限: 2026/11/09 9:00",
        );
      }),
    );
  });
});
