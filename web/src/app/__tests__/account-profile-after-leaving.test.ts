import { describe, expect } from "bun:test";
import { HtmlLocator } from "effect/ui/html/testing";

import { button, it, responseLimitPasses, SELF } from "../../shared/__tests__/screen";
import { openAccountApp, SECURITY, SESSION, UPDATE_USER } from "./account-app";

const NAME = HtmlLocator.label("名前");

describe("名前の保存の応答の前に、page を離れて戻る", () => {
  it("保存が済むと、戻った後の画面に保存した名前を出し、そのまま保存しても前の名前に戻さない", function* () {
    const app = yield* openAccountApp("/account");
    const sent = app.hold(UPDATE_USER);
    yield* app.ui.type(NAME, "佐藤");
    yield* app.ui.click(button("保存"));
    yield* app.visit(SECURITY);
    yield* app.visit("/account");
    app.api.on(SESSION, () =>
      Response.json({
        session: { id: "session-1", token: "session-token" },
        user: { ...SELF, name: "佐藤" },
      }),
    );
    yield* sent.answer(Response.json({ status: true }));
    yield* app.ui.click(button("保存"));

    expect(app.api.countOf(UPDATE_USER)).toBe(2);
    expect(app.api.bodyOf(UPDATE_USER)).toEqual({ name: "佐藤" });
    yield* app.ui.expect(NAME).toHaveValue("佐藤");
  });

  it("保存の応答が返らなくても、上限の時間で待つのをやめ、戻った画面に名前を出す", function* () {
    const app = yield* openAccountApp("/account");
    app.hold(UPDATE_USER);
    yield* app.ui.type(NAME, "佐藤");
    yield* app.ui.click(button("保存"));
    yield* app.visit(SECURITY);
    yield* app.visit("/account");
    yield* app.ui.misses(NAME);

    yield* responseLimitPasses;

    yield* app.ui.expect(NAME).toHaveValue(SELF.name);
  });
});
