import { describe, expect, test } from "bun:test";
import { Effect, Schema } from "effect";
import { HtmlLocator } from "effect/ui/html/testing";
import { TestHost } from "effect/ui/testing";

import { runOnTestHost } from "../../shared/__tests__/effect-ui-runners";
import { fetchStub, spaHttpClientOver } from "../../shared/__tests__/replying-spa-http-client";
import { playAuthAppAt } from "./auth-app-play";

const SESSION = { session: { id: "session-1" }, user: { id: "user-1" } };

const AcceptRequest = Schema.fromJsonString(Schema.Struct({ invitation_token: Schema.String }));
const decodeAcceptRequest = Schema.decodeUnknownSync(AcceptRequest);

const bodyOf = async (input: RequestInfo | URL, init: RequestInit | undefined) => {
  if (input instanceof Request) {
    return input.clone().text();
  }
  const body = init?.body;
  if (body instanceof Uint8Array) {
    return new TextDecoder().decode(body);
  }
  return typeof body === "string" ? body : "";
};

type Gate = Readonly<{ opened: Promise<void>; open: () => void }>;

const newGate = (): Gate => {
  const opening = { open: () => {} };
  const opened = new Promise<void>((resolve) => {
    opening.open = resolve;
  });
  return { opened, open: () => opening.open() };
};

const gatedAcceptances = () => {
  const gates = new Map<string, Gate>();
  const received: string[] = [];
  const gateOf = (token: string) => {
    const existing = gates.get(token);
    if (existing !== undefined) {
      return existing;
    }
    const created = newGate();
    gates.set(token, created);
    return created;
  };
  return {
    layer: spaHttpClientOver(
      fetchStub(async (input, init) => {
        const { invitation_token } = decodeAcceptRequest(await bodyOf(input, init));
        received.push(invitation_token);
        await gateOf(invitation_token).opened;
        return Response.json({ ok: true, company_id: "company-1" });
      }),
    ),
    received,
    release: (token: string) => gateOf(token).open(),
  };
};

const ARRIVAL_POLLS = 500;

const arrived = (condition: () => boolean) =>
  Effect.gen(function* () {
    for (let poll = 0; poll < ARRIVAL_POLLS && !condition(); poll += 1) {
      yield* TestHost.settle;
      yield* Effect.promise(() => Bun.sleep(2));
    }
    if (!condition()) {
      return yield* Effect.die(new Error("待っていた応答が届かなかった"));
    }
  });

const acceptUrl = (invitationToken: string, redirectUrl: string) =>
  `/auth/signup/accept-invitation?${new URLSearchParams({
    invitation_token: invitationToken,
    service_name: "taimei",
    redirect_url: redirectUrl,
  })}`;

const FIRST = acceptUrl("token-1", "https://app.taimei-code.com/a");
const SECOND = acceptUrl("token-2", "https://app.taimei-code.com/b");

describe("招待の受諾の画面", () => {
  test("invitation_token と redirect_url が違う URL へ移ると、新しい token で受諾を送る", async () => {
    const acceptances = gatedAcceptances();
    const received = await runOnTestHost(
      playAuthAppAt(
        FIRST,
        ({ play, router }) =>
          Effect.gen(function* () {
            yield* play.expect(HtmlLocator.role("status")).toExist();
            yield* router.navigate(SECOND);
            yield* arrived(() => acceptances.received.length === 2);
            yield* play.expect(HtmlLocator.role("status")).toExist();
            return [...acceptances.received];
          }),
        { spaHttpClient: acceptances.layer, session: SESSION },
      ),
    );
    expect(received).toEqual(["token-1", "token-2"]);
  });

  test("invitation_token と redirect_url が違う URL へ移ると、受諾の後は新しい redirect_url へ移る", async () => {
    const acceptances = gatedAcceptances();
    const documentLeft = await runOnTestHost(
      playAuthAppAt(
        FIRST,
        ({ play, router, documentLeft }) =>
          Effect.gen(function* () {
            yield* router.navigate(SECOND);
            yield* play.expect(HtmlLocator.role("status")).toExist();
            acceptances.release("token-2");
            yield* arrived(() => documentLeft.length > 0);
            yield* play.expect(HtmlLocator.role("status")).toExist();
            return [...documentLeft];
          }),
        { spaHttpClient: acceptances.layer, session: SESSION },
      ),
    );
    expect(documentLeft).toEqual([
      { _tag: "ReplaceDocument", href: "https://app.taimei-code.com/b" },
    ]);
  });

  test("移る前の URL の受諾の遅れた成功は、document を置き換えない", async () => {
    const acceptances = gatedAcceptances();
    const opened = await runOnTestHost(
      playAuthAppAt(
        FIRST,
        ({ play, router, documentLeft }) =>
          Effect.gen(function* () {
            yield* play.expect(HtmlLocator.role("status")).toExist();
            yield* router.navigate(SECOND);
            yield* arrived(() => acceptances.received.length === 2);
            yield* play.expect(HtmlLocator.role("status")).toExist();
            const received = [...acceptances.received];
            acceptances.release("token-1");
            acceptances.release("token-2");
            yield* arrived(() => documentLeft.length > 0);
            yield* play.expect(HtmlLocator.role("status")).toExist();
            return { received, documentLeft: [...documentLeft] };
          }),
        { spaHttpClient: acceptances.layer, session: SESSION },
      ),
    );
    expect(opened).toEqual({
      received: ["token-1", "token-2"],
      documentLeft: [{ _tag: "ReplaceDocument", href: "https://app.taimei-code.com/b" }],
    });
  });

  test("redirect_url だけが違う URL へ移っても、同じ token で受諾を送り直す", async () => {
    const acceptances = gatedAcceptances();
    const received = await runOnTestHost(
      playAuthAppAt(
        FIRST,
        ({ play, router }) =>
          Effect.gen(function* () {
            yield* router.navigate(acceptUrl("token-1", "https://app.taimei-code.com/b"));
            yield* arrived(() => acceptances.received.length === 2);
            yield* play.expect(HtmlLocator.role("status")).toExist();
            return [...acceptances.received];
          }),
        { spaHttpClient: acceptances.layer, session: SESSION },
      ),
    );
    expect(received).toEqual(["token-1", "token-1"]);
  });

  test("戻り先を持たない受諾の URL は、受諾の後に /account へ移る", async () => {
    const acceptances = gatedAcceptances();
    const documentLeft = await runOnTestHost(
      playAuthAppAt(
        "/auth/signup/accept-invitation?invitation_token=token-1",
        ({ play, documentLeft }) =>
          Effect.gen(function* () {
            yield* play.expect(HtmlLocator.role("status")).toExist();
            acceptances.release("token-1");
            yield* arrived(() => documentLeft.length > 0);
            return [...documentLeft];
          }),
        { spaHttpClient: acceptances.layer, session: SESSION },
      ),
    );
    expect(documentLeft).toEqual([{ _tag: "ReplaceDocument", href: "/account" }]);
  });

  test("session が無いと、受諾を送らずに共通のログイン画面へ離れる", async () => {
    const acceptances = gatedAcceptances();
    const left = await runOnTestHost(
      playAuthAppAt(
        FIRST,
        ({ play, documentLeft }) =>
          Effect.gen(function* () {
            yield* arrived(() => documentLeft.length > 0);
            yield* play.expect(HtmlLocator.role("status")).toExist();
            return { documentLeft: [...documentLeft], received: [...acceptances.received] };
          }),
        { spaHttpClient: acceptances.layer, session: null },
      ),
    );
    expect(left).toEqual({ documentLeft: [{ _tag: "LeaveToSignIn" }], received: [] });
  });
});
