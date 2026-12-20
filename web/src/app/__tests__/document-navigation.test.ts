import { afterEach, describe, expect, test } from "bun:test";
import { Effect } from "effect";

import {
  DocumentNavigation,
  LeaveToSignIn,
  LoadDocument,
  ReplaceDocument,
} from "../document-navigation";

const ORIGIN = "http://auth.taimei-code.localhost:3100";
const originalWindow = globalThis.window;

afterEach(() => {
  globalThis.window = originalWindow;
});

const stubWindowAt = (pathname: string) => {
  const leaves: Array<readonly [string, string]> = [];
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    writable: true,
    value: {
      location: {
        origin: ORIGIN,
        pathname,
        search: "",
        hash: "",
        assign: (href: string) => leaves.push(["assign", href]),
        replace: (href: string) => leaves.push(["replace", href]),
      },
    },
  });
  return leaves;
};

const runIssued = (issued: {
  readonly effect: Effect.Effect<unknown, never, LoadDocument | ReplaceDocument | LeaveToSignIn>;
}) => Effect.runPromise(issued.effect.pipe(Effect.provide(DocumentNavigation)));

describe("document を離れる Command", () => {
  test("名前と args を持つ", () => {
    expect([
      [LoadDocument.make({ href: "/account" }).name, LoadDocument.make({ href: "/account" }).args],
      [
        ReplaceDocument.make({ href: "/account" }).name,
        ReplaceDocument.make({ href: "/account" }).args,
      ],
      [LeaveToSignIn.make().name, LeaveToSignIn.make().args],
    ]).toEqual([
      ["app/LoadDocument", { href: "/account" }],
      ["app/ReplaceDocument", { href: "/account" }],
      ["app/LeaveToSignIn", {}],
    ]);
  });

  test("LoadDocument は履歴に残して document を読み直す", async () => {
    const leaves = stubWindowAt("/auth/error");
    await runIssued(LoadDocument.make({ href: "https://example.com/" }));
    expect(leaves).toEqual([["assign", "https://example.com/"]]);
  });

  test("ReplaceDocument は履歴を積まずに document を移す", async () => {
    const leaves = stubWindowAt("/auth/mfa");
    await runIssued(ReplaceDocument.make({ href: "https://app.taimei-code.com/dashboard" }));
    expect(leaves).toEqual([["replace", "https://app.taimei-code.com/dashboard"]]);
  });

  test("LeaveToSignIn は今の画面に戻るログインの URL へ document を移す", async () => {
    const leaves = stubWindowAt("/auth/mfa");
    await runIssued(LeaveToSignIn.make());
    expect(leaves).toEqual([
      [
        "replace",
        `/auth/?service_name=accounts&redirect_url=${encodeURIComponent(`${ORIGIN}/auth/mfa`)}`,
      ],
    ]);
  });
});
