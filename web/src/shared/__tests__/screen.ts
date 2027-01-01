import { test } from "bun:test";
import { spaEndpointTable } from "@core/spa-contract-table";
import { Deferred, type Duration, Effect, Layer, type Scope } from "effect";
import { FetchHttpClient } from "effect/http";
import { HtmlLocator, type HtmlPlay } from "effect/ui/html/testing";
import { Locator, type Play, TestHost } from "effect/ui/testing";

import { RESPONSE_LIMIT } from "../request-rules";
import { requests } from "../requests";
import { SessionExpiry, sessionExpiryOf } from "../session-expiry";
import { advanceClock, runOnTestHost } from "./effect-ui-runners";
import { dispatchToMounted } from "./mounted-component";

type Failure = Readonly<{ tag: string; status?: number }>;

export type Reply = (() => Response | Promise<Response>) | Failure;

type Steps = Generator<
  Effect.Effect<unknown, unknown, Scope.Scope | TestHost.TestHost>,
  void,
  never
>;

const run = (body: () => Steps) => runOnTestHost(Effect.gen(body));

export const it = Object.assign(
  (title: string, body: () => Steps) => test(title, () => run(body)),
  {
    each:
      <const Row extends readonly [unknown, ...unknown[]]>(rows: ReadonlyArray<Row>) =>
      (title: string, body: (row: Row) => Steps) =>
        test.each(rows.map((row) => [row[0], row] as const))(title, (_, row) =>
          run(() => body(row)),
        ),
  },
);

export const SELF = { id: "user-self", name: "山田", email: "yamada@example.com", image: null };

const SIGNED_IN: Readonly<Record<string, Reply>> = {
  "GET /api/auth/get-session": () =>
    Response.json({ session: { id: "session-1", token: "session-token" }, user: SELF }),
};

export const TIMED_OUT =
  "応答が時間切れになったため、操作が済んだか確かめられませんでした。ページを再読み込みして確かめてください。";

export const answer = (body: unknown) => () => Response.json(body);

export const refused = (tag: string): Failure => ({ tag });
export const undeclared = (status: number, tag: string): Failure => ({ tag, status });
export const UNEXPECTED_FAILURE = undeclared(500, "Unexpected");
export const failureNamed = (tag: string) =>
  tag === UNEXPECTED_FAILURE.tag ? UNEXPECTED_FAILURE : refused(tag);

const ENDPOINTS = spaEndpointTable().map(({ method, path, failures }) => ({
  request: `${method} ${path}`,
  pattern: new RegExp(`^${method} ${path.replace(/:\w+/g, "[^/]+")}$`),
  failures,
}));

const statusOf = (request: string, { tag, status }: Failure) => {
  const endpoint =
    ENDPOINTS.find((each) => each.request === request) ??
    ENDPOINTS.find((each) => each.pattern.test(request));
  const declared = endpoint?.failures.get(tag);
  if (status === undefined && declared !== undefined) {
    return declared;
  }
  if (status !== undefined && declared === undefined) {
    return status;
  }
  throw new Error(
    declared === undefined
      ? `${request} の契約に ${tag} は無い`
      : `${request} の ${tag} は契約にあるので refused で返す`,
  );
};

const answering = (request: string, reply: Reply) => {
  if (typeof reply === "function") {
    return reply;
  }
  const status = statusOf(request, reply);
  return () => Response.json({ _tag: reply.tag }, { status });
};

export const networkDown = () => Promise.reject(new TypeError("network down"));

const arrived = Effect.gen(function* () {
  for (let turn = 0; turn < 3; turn += 1) {
    yield* Effect.promise(() => new Promise((resolve) => setImmediate(resolve)));
    yield* TestHost.settle;
  }
});

export const passes = (duration: Duration.Input) =>
  Effect.suspend(() => Effect.andThen(advanceClock(duration), arrived));

export const responseLimitPasses = passes(RESPONSE_LIMIT);

export const wire = (routes: Readonly<Record<string, Reply>>) => {
  const replies = new Map(
    Object.entries({ ...SIGNED_IN, ...routes }).map(([request, reply]) => [
      request,
      answering(request, reply),
    ]),
  );
  const expired = Deferred.makeUnsafe<void>();
  const sent: Array<
    Readonly<{ request: string; body: string; signal: AbortSignal | null | undefined }>
  > = [];
  const waiting = new Set<(response: Response) => void>();
  const arrivals = new Map<string, ReturnType<typeof Promise.withResolvers<void>>>();
  const arrivalOf = (request: string) => {
    const arrival = arrivals.get(request) ?? Promise.withResolvers<void>();
    arrivals.set(request, arrival);
    return arrival;
  };
  const send = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input, "http://localhost");
    const request = `${init?.method ?? "GET"} ${url.pathname}`;
    sent.push({ request, body: await new Response(init?.body).text(), signal: init?.signal });
    arrivalOf(request).resolve();
    return replies.get(request)?.() ?? new Response(null, { status: 404 });
  };
  const fetch = Object.assign(send, { preconnect: globalThis.fetch.preconnect });
  const hold = (request: string) => {
    const held: Array<(response: Response | Promise<Response>) => void> = [];
    replies.set(
      request,
      () =>
        new Promise<Response>((resolve) => {
          held.push(resolve);
          waiting.add(resolve);
        }),
    );
    return {
      answer: (reply: Response | Reply) =>
        Effect.suspend(() => {
          const response = reply instanceof Response ? reply : answering(request, reply)();
          const next = held.shift();
          if (next === undefined) {
            throw new Error(`${request} を待っている要求が無い`);
          }
          next(response);
          return arrived;
        }),
    };
  };
  return {
    hold,
    requested: (request: string) =>
      Effect.andThen(
        Effect.promise(() => arrivalOf(request).promise),
        arrived,
      ),
    on: (request: string, reply: Reply) => {
      replies.set(request, answering(request, reply));
    },
    countOf: (request: string) => sent.filter((each) => each.request === request).length,
    bodyOf: (request: string): unknown =>
      JSON.parse(sent.findLast((each) => each.request === request)?.body ?? "null"),
    isAborted: (request: string) =>
      sent.findLast((each) => each.request === request)?.signal?.aborted === true,
    signInRequired: () => Deferred.isDoneUnsafe(expired),
    layer: requests("http://localhost").pipe(
      Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetch)),
      Layer.provideMerge(Layer.succeed(SessionExpiry, sessionExpiryOf(expired))),
    ),
    connected: Effect.acquireRelease(
      Effect.sync(() => {
        const before = globalThis.fetch;
        globalThis.fetch = fetch;
        return before;
      }),
      (before) =>
        Effect.sync(() => {
          globalThis.fetch = before;
        }),
    ),
    answersWaitingAtEnd: Effect.addFinalizer(() =>
      Effect.sync(() => {
        for (const release of waiting) {
          release(new Response(null, { status: 500 }));
        }
      }),
    ),
  };
};

export type Wire = ReturnType<typeof wire>;

export const button = (name: string | RegExp) => HtmlLocator.role("button", { name });
export const ALERT = HtmlLocator.role("alert");
export const SPINNER = Locator.className("animate-spin");

export const rowWith = (rows: Locator.Locator, text: string) =>
  Locator.make(`${text} の行`, (root) =>
    Locator.all(root, rows).filter((row) => Locator.textOf(row).includes(text)),
  );

const BLOCKED = { "aria-disabled": "true" };
const ENABLED = { disabled: false, "aria-disabled": false } as const;

export const screenOf = <Model, Msg, Events, Props>(
  opening: Effect.Effect<
    HtmlPlay.HtmlPlay<Model, Msg, Events, Props>,
    Play.StepError,
    Scope.Scope | TestHost.TestHost
  >,
  api: Wire,
) =>
  Effect.gen(function* () {
    yield* api.connected;
    const play = yield* opening;
    yield* api.answersWaitingAtEnd;
    yield* arrived;
    const settled = <E, R>(step: Effect.Effect<void, E, R>) => Effect.andThen(step, arrived);
    const twiceAtOnce = (target: Locator.Locator, event: "click" | "submit") =>
      settled(
        Effect.sync(() => {
          const node = play.root.get(target);
          Locator.fire(node, event);
          Locator.fire(node, event);
        }),
      );
    const each =
      (check: (expected: HtmlPlay.Expect) => Effect.Effect<void, Play.StepError>) =>
      (...locators: ReadonlyArray<Locator.Locator>) =>
        Effect.forEach(locators, (locator) => check(play.expect(locator)), { discard: true });
    return {
      api,
      emitted: play.root.emitted,
      head: play.root.head,
      ui: {
        click: (target: Locator.Locator) => settled(play.click(target)),
        clickTwiceAtOnce: (target: Locator.Locator) => twiceAtOnce(target, "click"),
        submitTwiceAtOnce: (form: Locator.Locator) => twiceAtOnce(form, "submit"),
        type: (field: Locator.Locator, value: string) => settled(play.type(field, value)),
        change: (field: Locator.Locator, value: Parameters<typeof play.change>[1]) =>
          settled(play.change(field, value)),
        submit: (form: Locator.Locator) => settled(play.submit(form)),
        focus: (target: Locator.Locator) => settled(play.focus(target)),
        keydown: (target: Locator.Locator, key: string) => settled(play.keydown(target, key)),
        press: (key: string) => settled(play.press(key)),
        finishClosingDialog: settled(
          Effect.andThen(
            dispatchToMounted(play.root, "Dialog", { _tag: "ShowedPortal" }),
            dispatchToMounted(play.root, "Dialog", { _tag: "FinishedTransition", open: false }),
          ),
        ),
        expect: (target: Locator.Locator) => play.expect(target),
        sees: each((expected) => expected.toExist()),
        misses: each((expected) => expected.toBeAbsent()),
        blocked: each((expected) => expected.toHaveAttributes(BLOCKED)),
        enabled: each((expected) => expected.toHaveAttributes(ENABLED)),
      },
      setProps: (props: Props) => settled(Effect.sync(() => play.root.setProps(props))),
    };
  });

export type Screen = Pick<
  Effect.Success<ReturnType<typeof screenOf<unknown, never, unknown, never>>>,
  "api" | "emitted" | "ui"
>;
