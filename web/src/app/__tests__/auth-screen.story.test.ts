import { describe, expect, test } from "bun:test";
import { Effect, Schema, type Scope } from "effect";
import { HtmlLocator } from "effect/ui/html/testing";
import { Locator, type TestHost } from "effect/ui/testing";

import { runOnTestHost } from "../../shared/__tests__/effect-ui-runners";
import {
  answeringFetchWith,
  fetchStub,
  spaHttpClientOver,
} from "../../shared/__tests__/replying-spa-http-client";
import { playAuthAppAt } from "./auth-app-play";
import { arrivedWithin, decodeMagicLinkRequest, MAGIC_LINK_SENT } from "./sign-in-fakes";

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
    releaseAll: Effect.sync(() => {
      for (const gate of gates.values()) {
        gate.open();
      }
    }),
  };
};

const runGatingAcceptances = <A, E>(
  body: (
    acceptances: ReturnType<typeof gatedAcceptances>,
  ) => Effect.Effect<A, E, Scope.Scope | TestHost.TestHost>,
): Promise<A> => {
  const acceptances = gatedAcceptances();
  return runOnTestHost(Effect.ensuring(body(acceptances), acceptances.releaseAll));
};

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
    const received = await runGatingAcceptances((acceptances) =>
      playAuthAppAt(
        FIRST,
        ({ play, router }) =>
          Effect.gen(function* () {
            yield* play.expect(HtmlLocator.role("status")).toExist();
            yield* router.navigate(SECOND);
            yield* arrivedWithin(() => acceptances.received.length === 2);
            yield* play.expect(HtmlLocator.role("status")).toExist();
            return [...acceptances.received];
          }),
        { spaHttpClient: acceptances.layer, session: SESSION },
      ),
    );
    expect(received).toEqual(["token-1", "token-2"]);
  });

  test("invitation_token と redirect_url が違う URL へ移ると、受諾の後は新しい redirect_url へ移る", async () => {
    const documentLeft = await runGatingAcceptances((acceptances) =>
      playAuthAppAt(
        FIRST,
        ({ play, router, documentLeft }) =>
          Effect.gen(function* () {
            yield* router.navigate(SECOND);
            yield* play.expect(HtmlLocator.role("status")).toExist();
            acceptances.release("token-2");
            yield* arrivedWithin(() => documentLeft.length > 0);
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
    const opened = await runGatingAcceptances((acceptances) =>
      playAuthAppAt(
        FIRST,
        ({ play, router, documentLeft }) =>
          Effect.gen(function* () {
            yield* play.expect(HtmlLocator.role("status")).toExist();
            yield* router.navigate(SECOND);
            yield* arrivedWithin(() => acceptances.received.length === 2);
            yield* play.expect(HtmlLocator.role("status")).toExist();
            const received = [...acceptances.received];
            acceptances.release("token-1");
            acceptances.release("token-2");
            yield* arrivedWithin(() => documentLeft.length > 0);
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
    const received = await runGatingAcceptances((acceptances) =>
      playAuthAppAt(
        FIRST,
        ({ play, router }) =>
          Effect.gen(function* () {
            yield* router.navigate(acceptUrl("token-1", "https://app.taimei-code.com/b"));
            yield* arrivedWithin(() => acceptances.received.length === 2);
            yield* play.expect(HtmlLocator.role("status")).toExist();
            return [...acceptances.received];
          }),
        { spaHttpClient: acceptances.layer, session: SESSION },
      ),
    );
    expect(received).toEqual(["token-1", "token-1"]);
  });

  test("戻り先を持たない受諾の URL は、受諾の後に /account へ移る", async () => {
    const documentLeft = await runGatingAcceptances((acceptances) =>
      playAuthAppAt(
        "/auth/signup/accept-invitation?invitation_token=token-1",
        ({ play, documentLeft }) =>
          Effect.gen(function* () {
            yield* play.expect(HtmlLocator.role("status")).toExist();
            acceptances.release("token-1");
            yield* arrivedWithin(() => documentLeft.length > 0);
            return [...documentLeft];
          }),
        { spaHttpClient: acceptances.layer, session: SESSION },
      ),
    );
    expect(documentLeft).toEqual([{ _tag: "ReplaceDocument", href: "/account" }]);
  });

  test("session が無いと、受諾を送らずに共通のログイン画面へ離れる", async () => {
    const left = await runGatingAcceptances((acceptances) =>
      playAuthAppAt(
        FIRST,
        ({ play, documentLeft }) =>
          Effect.gen(function* () {
            yield* arrivedWithin(() => documentLeft.length > 0);
            yield* play.expect(HtmlLocator.role("status")).toExist();
            return { documentLeft: [...documentLeft], received: [...acceptances.received] };
          }),
        { spaHttpClient: acceptances.layer, session: null },
      ),
    );
    expect(left).toEqual({ documentLeft: [{ _tag: "LeaveToSignIn" }], received: [] });
  });
});

const AUTH_ORIGIN = "https://auth.taimei-code.com";
const SIGN_IN_SEARCH = new URLSearchParams({
  service_name: "taimei",
  redirect_url: "https://app.taimei-code.com/",
}).toString();

const sendingMagicLinkTo = (bodies: Array<string>) =>
  answeringFetchWith(async ({ body }) => {
    bodies.push(body);
    return Response.json(MAGIC_LINK_SENT);
  });

describe("同じ種類の画面へ、query だけが違う URL で移る", () => {
  const OTHER_SEARCH = new URLSearchParams({
    service_name: "accounts",
    redirect_url: `${AUTH_ORIGIN}/account`,
  }).toString();

  const email = HtmlLocator.label("メールアドレス");

  test("ログイン画面は、service_name と redirect_url が違う URL へ移ると、入力中のメールアドレスを空に戻して作り直し、新規登録への link も新しい query にする", async () => {
    await runOnTestHost(
      playAuthAppAt(`/auth?${SIGN_IN_SEARCH}`, ({ play, router }) =>
        Effect.gen(function* () {
          yield* play.type(email, "user@example.com");
          yield* router.navigate(`/auth?${OTHER_SEARCH}`);
          yield* play.expect(Locator.text("taimei-auth にログイン")).toExist();
          yield* play.expect(email).toHaveValue("");
          yield* play
            .expect(HtmlLocator.role("link", { name: "新規登録" }))
            .toHaveAttribute("href", `/auth/signup?${OTHER_SEARCH}`);
        }),
      ),
    );
  });

  test("ログイン画面は、redirect_url だけが違う URL へ移った後に Magic Link を送ると、新しい redirect_url を callback にする", async () => {
    const searchOf = (redirectUrl: string) =>
      new URLSearchParams({ service_name: "taimei", redirect_url: redirectUrl }).toString();
    const bodies: Array<string> = [];
    const callbackUrl = await runOnTestHost(
      playAuthAppAt(`/auth?${searchOf("https://app.taimei-code.com/a")}`, ({ play, router }) =>
        Effect.gen(function* () {
          yield* sendingMagicLinkTo(bodies);
          yield* play.type(email, "user@example.com");
          yield* router.navigate(`/auth?${searchOf("https://app.taimei-code.com/b")}`);
          yield* play.expect(email).toHaveValue("");
          yield* play.type(email, "user@example.com");
          yield* play.submit(HtmlLocator.role("form"));
          yield* arrivedWithin(() => bodies.length === 1);
          yield* play.expect(Locator.text("Magic Link を送信しました")).toExist();
          return decodeMagicLinkRequest(bodies[0]).callbackURL;
        }),
      ),
    );
    expect(callbackUrl).toBe("https://app.taimei-code.com/b");
  });

  test("ログイン画面は、宣言していない query だけが違う URL へ移っても、画面を入れ直さず入力中のメールアドレスを保つ", async () => {
    await runOnTestHost(
      playAuthAppAt(`/auth?${SIGN_IN_SEARCH}`, ({ play, router }) =>
        Effect.gen(function* () {
          yield* play.type(email, "user@example.com");
          yield* router.navigate(`/auth?${SIGN_IN_SEARCH}&error=signin_failed`);
          yield* play.expect(Locator.text("taimei にログイン")).toExist();
          yield* play.expect(email).toHaveValue("user@example.com");
        }),
      ),
    );
  });
});

test("ログイン画面から新規登録画面へ移ると、入力を引き継がずに作り直し、新規登録の見出しを出す", async () => {
  const email = HtmlLocator.label("メールアドレス");
  await runOnTestHost(
    playAuthAppAt(`/auth?${SIGN_IN_SEARCH}`, ({ play, router }) =>
      Effect.gen(function* () {
        yield* play.type(email, "user@example.com");
        yield* router.navigate(`/auth/signup?${SIGN_IN_SEARCH}`);
        yield* play.expect(Locator.text("taimei に登録")).toExist();
        yield* play.expect(email).toHaveValue("");
      }),
    ),
  );
});
