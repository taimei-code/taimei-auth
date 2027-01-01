import { describe, expect } from "bun:test";
import { Duration, Effect, Exit, Fiber, Layer, Struct } from "effect";

import { AuthClient, AuthClientFailed, SignInRefused } from "../auth-client";
import { RESPONSE_LIMIT } from "../request-rules";
import { SpaHttpClient } from "../spa-http-client";
import { answer, it, networkDown, passes, responseLimitPasses, SELF, wire } from "./screen";

const MEMBERSHIPS = "GET /api/account/memberships";

type Ask = (auth: AuthClient["Service"]) => Effect.Effect<unknown, unknown>;

const OPERATIONS: Readonly<
  Record<keyof AuthClient["Service"], Readonly<{ request: string; ask: Ask }>>
> = {
  signedInUser: { request: "GET /api/auth/get-session", ask: (auth) => auth.signedInUser },
  sessions: { request: "GET /api/auth/list-sessions", ask: (auth) => auth.sessions },
  linkedAccounts: { request: "GET /api/auth/list-accounts", ask: (auth) => auth.linkedAccounts },
  updateUser: {
    request: "POST /api/auth/update-user",
    ask: (auth) => auth.updateUser({ name: "新しい名前" }),
  },
  signOut: { request: "POST /api/auth/sign-out", ask: (auth) => auth.signOut },
  sendMagicLink: {
    request: "POST /api/auth/sign-in/magic-link",
    ask: (auth) => auth.sendMagicLink({ email: SELF.email, callbackURL: "/" }),
  },
  startGitHubSignIn: {
    request: "POST /api/auth/sign-in/social",
    ask: (auth) => auth.startGitHubSignIn("/"),
  },
};

const rowsOf = (...names: ReadonlyArray<keyof typeof OPERATIONS>) =>
  names.map((name) => [name, OPERATIONS[name].request, OPERATIONS[name].ask] as const);

const EVERY = rowsOf(...Struct.keys(OPERATIONS));
const READS = EVERY.filter(([, request]) => request.startsWith("GET "));
const CHANGES = EVERY.filter(([, request]) => !request.startsWith("GET "));
const SIGNING_IN = rowsOf("sendMagicLink", "startGitHubSignIn");
const OUTSIDE_SESSION = [...rowsOf("signOut"), ...SIGNING_IN];
const INSIDE_SESSION = EVERY.filter(
  ([name]) => !OUTSIDE_SESSION.some(([outside]) => outside === name),
);

const connected = Effect.fnUntraced(function* (api: ReturnType<typeof wire>) {
  const application = yield* Layer.build(api.layer);
  return <A, E>(effect: Effect.Effect<A, E, AuthClient | SpaHttpClient>) =>
    Effect.forkScoped(Effect.exit(Effect.provideContext(effect, application)));
});

const asking = Effect.fnUntraced(function* (api: ReturnType<typeof wire>, ask: Ask) {
  const send = yield* connected(api);
  const fiber = yield* send(AuthClient.use(ask));
  yield* passes(0);
  return { fiber, send };
});

describe("better-auth を通る要求の上限の時間と失敗", () => {
  it.each(EVERY)(
    "%sは、応答が返らないと、上限の手前では終わらず、過ぎると要求を止めて時間切れの失敗になる",
    function* ([, request, ask]) {
      const api = wire({});
      api.hold(request);
      const { fiber } = yield* asking(api, ask);
      yield* passes(Duration.subtract(RESPONSE_LIMIT, Duration.millis(1)));
      expect([fiber.pollUnsafe(), api.isAborted(request)]).toEqual([undefined, false]);
      yield* passes(1);
      expect(api.isAborted(request)).toBe(true);
      expect(yield* Fiber.join(fiber)).toEqual(
        Exit.fail(new AuthClientFailed({ outcome: "TimedOut" })),
      );
    },
  );

  it.each(
    EVERY.flatMap(([name, request, ask]) => [
      [`${name}の失敗の応答`, request, ask, () => Response.json({}, { status: 500 })] as const,
      [`${name}の通信の失敗`, request, ask, networkDown] as const,
    ]),
  )("%sは、想定外の失敗になる", function* ([, request, ask, reply]) {
    const { fiber } = yield* asking(wire({ [request]: reply }), ask);
    expect(yield* Fiber.join(fiber)).toEqual(
      Exit.fail(new AuthClientFailed({ outcome: "Unexpected" })),
    );
  });

  it.each(SIGNING_IN)(
    "%sを server が文言つきで断ると、その文言を返す",
    function* ([, request, ask]) {
      const refusal = () => Response.json({ message: "送れません" }, { status: 400 });
      const { fiber } = yield* asking(wire({ [request]: refusal }), ask);
      expect(yield* Fiber.join(fiber)).toEqual(
        Exit.fail(new SignInRefused({ message: "送れません" })),
      );
    },
  );
});

describe("better-auth を通る要求の session 切れ", () => {
  it.each([
    ...INSIDE_SESSION.map(
      ([name, request, ask]) =>
        [`${name}が 401 を返す`, request, ask, () => Response.json({}, { status: 401 })] as const,
    ),
    ...rowsOf("signedInUser").map(
      ([name, request, ask]) =>
        [`${name}が、利用者はいないと返す`, request, ask, answer(null)] as const,
    ),
  ])("%sと、呼んだ側に返さずにログインを頼む", function* ([, request, ask, reply]) {
    const api = wire({ [request]: reply });
    const { fiber } = yield* asking(api, ask);
    yield* responseLimitPasses;
    expect([fiber.pollUnsafe(), api.signInRequired()]).toEqual([undefined, true]);
  });

  it.each(OUTSIDE_SESSION)(
    "%sの 401 は、ログインを頼まず、失敗として返す",
    function* ([, request, ask]) {
      const api = wire({ [request]: () => Response.json({}, { status: 401 }) });
      const { fiber } = yield* asking(api, ask);
      expect(yield* Fiber.join(fiber)).toEqual(
        Exit.fail(new AuthClientFailed({ outcome: "Unexpected" })),
      );
      expect(api.signInRequired()).toBe(false);
    },
  );
});

describe("変更と取得の順番", () => {
  const noMemberships = answer({ current_company_id: null, memberships: [] });
  const readMemberships = SpaHttpClient.use((client) => client.account.memberships());

  it.each(CHANGES)(
    "GET でない要求 (%s) は、頼んだ側が止めても最後まで送り、済むまで、もう一方の client の取得を送らない",
    function* ([, request, ask]) {
      const api = wire({ [MEMBERSHIPS]: noMemberships });
      const changing = api.hold(request);
      const { fiber, send } = yield* asking(api, ask);
      yield* Fiber.interrupt(fiber);
      yield* send(readMemberships);
      yield* passes(0);
      expect([api.isAborted(request), api.countOf(MEMBERSHIPS)]).toEqual([false, 0]);
      yield* changing.answer(Response.json({ status: true }));
      expect(api.countOf(MEMBERSHIPS)).toBe(1);
    },
  );

  it.each(READS)(
    "GET の要求 (%s) は、もう一方の client の変更が済むまで送らず、頼んだ側が止めると一緒に止まる",
    function* ([, request, ask]) {
      const api = wire({});
      const switching = api.hold("POST /api/account/current-company");
      const reading = api.hold(request);
      const { send } = yield* asking(api, () => Effect.void);
      yield* send(
        SpaHttpClient.use((client) =>
          client.account.switchCompany({ payload: { companyId: "company-1" } }),
        ),
      );
      const fiber = yield* send(AuthClient.use(ask));
      yield* passes(0);
      expect(api.countOf(request)).toBe(0);
      yield* switching.answer(Response.json({ ok: true }));
      expect([api.countOf(request), api.isAborted(request)]).toEqual([1, false]);
      yield* Fiber.interrupt(fiber);
      expect(api.isAborted(request)).toBe(true);
      yield* reading.answer(Response.json(null));
    },
  );

  it("変更の応答で session が切れていても、後の取得は止まらない", function* () {
    const { request, ask } = OPERATIONS.updateUser;
    const api = wire({
      [request]: () => Response.json({}, { status: 401 }),
      [MEMBERSHIPS]: noMemberships,
    });
    const { send } = yield* asking(api, ask);
    yield* send(readMemberships);
    yield* passes(0);
    expect(api.countOf(MEMBERSHIPS)).toBe(1);
  });
});
