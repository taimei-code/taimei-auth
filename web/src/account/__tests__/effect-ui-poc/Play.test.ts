import { describe, expect, test } from "bun:test";
import { Effect, Layer, type Scope } from "effect";
import { TestClock } from "effect/testing";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Story, TestHost } from "effect/ui/testing";

import { ListSessions, RevokeSession, RevokeSessionFailed, Sessions } from "./SessionsUi";
import { BodyReturnsMessage, ProbeInitRuns } from "./TypeProbes";

const firefox = {
  id: "s1",
  userAgent: "Firefox on Linux",
  ipAddress: "127.0.0.1",
  expiresAtLabel: "2026/11/09 9:00",
};

const SessionsWithFakes = Sessions.pipe(
  Component.provide(
    Layer.mergeAll(
      ListSessions.toLayer(() => Effect.succeed([firefox])),
      RevokeSession.toLayer(() =>
        Effect.sleep("2 seconds").pipe(Effect.andThen(Effect.fail(new RevokeSessionFailed()))),
      ),
    ),
  ),
);

const played = <A, E>(body: Effect.Effect<A, E, Scope.Scope | TestHost.TestHost>) =>
  Effect.runPromise(
    Effect.scoped(body).pipe(
      Effect.provide(TestHost.layer().pipe(Layer.provideMerge(TestClock.layer()))),
    ),
  );

describe("effect/ui の Play は bun test で動く", () => {
  test("query の Layer が返した一覧を出し、Command の中の待ちは TestClock で進む", () =>
    played(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(SessionsWithFakes, {});
        yield* play.expect(HtmlLocator.role("listitem")).toHaveText(/Firefox on Linux/);
        yield* play.click(HtmlLocator.role("button", { name: "ログアウト" }));
        yield* play.expect(HtmlLocator.role("note")).toBeAbsent();
        yield* TestClock.adjust("2 seconds");
        yield* play.expect(HtmlLocator.role("note")).toHaveText("ログアウトに失敗しました");
      }),
    ));
});

describe("init は Command を返せる", () => {
  test("mount の時点で Command が保留になる", () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const s = yield* Story.make(ProbeInitRuns, {});
          s.expectExact(BodyReturnsMessage);
          expect(s.model.loaded).toBe(false);
          s.resolve(BodyReturnsMessage, { _tag: "Loaded" });
          expect(s.model.loaded).toBe(true);
        }),
      ),
    ));
});
