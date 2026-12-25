import { describe, expect } from "bun:test";
import { Effect, type Scope } from "effect";
import type { Locator, TestHost } from "effect/ui/testing";

import { failureNamed, it, refused, responseLimitPasses, type Screen } from "./screen";

type Step = Effect.Effect<unknown, unknown, Scope.Scope | TestHost.TestHost>;

type Start =
  | Readonly<{ button: Locator.Locator }>
  | Readonly<{ form: Locator.Locator; button: Locator.Locator }>
  | Readonly<{ select: Locator.Locator; value: string }>;

type Operation<Opened extends Screen> = Readonly<{
  open: () => Effect.Effect<Opened, unknown, Scope.Scope | TestHost.TestHost>;
  start: Start;
  request: string;
  failures: ReadonlyArray<readonly [tag: string, text: string]>;
  timedOut: string;
  shows: (opened: Opened, text: string) => Step;
  signInRequired: unknown;
}>;

export const describeOperation = <Opened extends Screen>(
  name: string,
  { open, start, request, failures, timedOut, shows, signInRequired }: Operation<Opened>,
) => {
  const startOnce = ({ ui }: Screen) => {
    if ("select" in start) {
      return ui.change(start.select, start.value);
    }
    return "form" in start ? ui.submit(start.form) : ui.click(start.button);
  };
  const startTwice = (opened: Screen) => {
    if ("select" in start) {
      return Effect.andThen(startOnce(opened), startOnce(opened));
    }
    return "form" in start
      ? opened.ui.submitTwiceAtOnce(start.form)
      : opened.ui.clickTwiceAtOnce(start.button);
  };

  describe(`${name}の決まり`, () => {
    it("続けて 2 回始めても 1 回だけ送り、応答が届くまで受け付けない", function* () {
      const opened = yield* open();
      opened.api.hold(request);
      yield* startTwice(opened);
      yield* opened.ui.blocked("select" in start ? start.select : start.button);
      expect(opened.api.countOf(request)).toBe(1);
    });

    it.each(failures)("%s で失敗すると、その失敗の文言を出す", function* ([tag, text]) {
      const opened = yield* open();
      opened.api.on(request, failureNamed(tag));
      yield* startOnce(opened);
      yield* shows(opened, text);
    });

    it("応答が時間切れになると、済んだか確かめられなかった旨を出す", function* () {
      const opened = yield* open();
      opened.api.hold(request);
      yield* startOnce(opened);
      yield* responseLimitPasses;
      yield* shows(opened, timedOut);
    });

    it("session が切れていたら、文言を出さずにログインを頼む", function* () {
      const opened = yield* open();
      opened.api.on(request, refused("Unauthorized"));
      yield* startOnce(opened);
      expect(opened.emitted).toEqual([signInRequired]);
    });
  });
};
