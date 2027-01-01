import { describe, expect } from "bun:test";
import { NOTHING_RELEASED } from "@core/feature-flag-contract";
import { Duration, Effect, Fiber, Layer } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";

import { messageOnFailure, UndistinguishedFailure } from "../spa-contract-failure";
import { RESPONSE_LIMIT } from "../request-rules";
import { SpaHttpClient } from "../spa-http-client";
import { it, passes, refused, wire } from "./screen";

const readReleasedFeatures = Effect.gen(function* () {
  const client = yield* SpaHttpClient;
  return yield* client.releasedFeatures.get();
}).pipe(
  messageOnFailure({
    failure: UndistinguishedFailure,
    asUnexpected: [],
    toMessage: (failure) => ({ failure }),
  }),
);

const readMemberships = Effect.gen(function* () {
  const client = yield* SpaHttpClient;
  return yield* client.account.memberships();
});

const startMfaEnrollment = Effect.gen(function* () {
  const client = yield* SpaHttpClient;
  return yield* client.mfa.enroll();
});

const JUST_BEFORE_THE_LIMIT = Duration.subtract(RESPONSE_LIMIT, Duration.millis(1));

const released = () => Promise.resolve(Response.json(NOTHING_RELEASED));
const neverAnswers = () => new Promise<Response>(() => {});
const bodyNeverEnds = () =>
  Promise.resolve(
    new Response(new ReadableStream({ start: () => {} }), {
      headers: { "content-type": "application/json" },
    }),
  );
const networkDown = () => Promise.reject(new TypeError("network down"));

const watched = Effect.fnUntraced(function* <A, E>(
  request: Effect.Effect<A, E, SpaHttpClient>,
  reply: () => Promise<Response> = released,
) {
  const application = yield* Layer.build(wire({}).layer);
  const calls: Array<Readonly<{ headers: Headers; signal: AbortSignal | null | undefined }>> = [];
  const fetch = new Proxy(globalThis.fetch, {
    apply: (_target, _this, [, init]: Parameters<typeof globalThis.fetch>) => {
      calls.push({ headers: new Headers(init?.headers), signal: init?.signal });
      return reply();
    },
  });
  const effect = request.pipe(
    Effect.provideService(FetchHttpClient.Fetch, fetch),
    Effect.provideContext(application),
  );
  return { calls, effect };
});

const sending = Effect.fnUntraced(function* <A, E>(
  request: Effect.Effect<A, E, SpaHttpClient>,
  reply: () => Promise<Response>,
) {
  const { calls, effect } = yield* watched(request, reply);
  const fiber = yield* Effect.forkScoped(effect);
  yield* passes(0);
  return { fiber, isAborted: () => calls[0]?.signal?.aborted };
});

describe("SPA の API の要求が付ける trace の header", () => {
  it.each([
    ["何もしない", false, []],
    ["伝播を有効にした", true, ["traceparent", "b3"]],
  ] as const)("呼び手が%s要求に付く trace の header", function* ([, enabled, expected]) {
    const { calls, effect } = yield* watched(
      enabled
        ? Effect.provideService(readReleasedFeatures, HttpClient.TracerPropagationEnabled, true)
        : readReleasedFeatures,
    );
    yield* effect;
    const sent = ["traceparent", "b3"].filter((name) => calls[0]?.headers.has(name));
    expect(sent).toEqual([...expected]);
  });
});

describe("SPA の API の要求の上限の時間", () => {
  it.each([
    ["応答が返らない", neverAnswers],
    ["header の後に body が来ない", bodyNeverEnds],
  ])("%s要求は、上限の手前では終わらず、過ぎると時間切れの失敗になる", function* ([, reply]) {
    const { fiber } = yield* sending(readReleasedFeatures, reply);
    yield* passes(JUST_BEFORE_THE_LIMIT);
    expect(fiber.pollUnsafe()).toBeUndefined();
    yield* passes(1);
    expect(yield* Fiber.join(fiber)).toEqual({ failure: "TimedOut" });
  });

  it.each([
    ["上限の内に返った応答は、そのまま読める", released, NOTHING_RELEASED],
    ["接続の失敗は、時間切れではなく想定外の失敗になる", networkDown, { failure: "Unexpected" }],
  ] as const)("%s", function* ([, reply, outcome]) {
    const { fiber } = yield* sending(readReleasedFeatures, reply);
    expect(yield* Fiber.join(fiber)).toEqual(outcome);
  });
});

describe("SPA の API の要求の中断", () => {
  it("GET の要求は、呼び手が中断すると送信を abort して終わる", function* () {
    const { fiber, isAborted } = yield* sending(readReleasedFeatures, neverAnswers);
    fiber.interruptUnsafe();
    yield* passes(0);
    expect(isAborted()).toBe(true);
    expect(fiber.pollUnsafe()).toBeDefined();
  });

  it.each([
    ["応答を待つ", neverAnswers],
    ["応答の body を読んでいる", bodyNeverEnds],
  ])(
    "GET でない要求は、%s間に呼び手が中断しても送信を続け、上限の時間で abort する",
    function* ([, reply]) {
      const { fiber, isAborted } = yield* sending(startMfaEnrollment, reply);
      fiber.interruptUnsafe();
      yield* passes(JUST_BEFORE_THE_LIMIT);
      expect([fiber.pollUnsafe() !== undefined, isAborted()]).toEqual([true, false]);
      yield* passes(1);
      expect(isAborted()).toBe(true);
    },
  );
});

describe("session が切れた応答", () => {
  it.each<[string, string, Effect.Effect<unknown, unknown, SpaHttpClient>]>([
    ["GET", "GET /api/account/memberships", readMemberships],
    ["POST", "POST /api/account/mfa/enroll", startMfaEnrollment],
  ])(
    "%s の Unauthorized は、呼んだ側に返さずにログインを頼み、待っている側は中断できる",
    function* ([, request, call]) {
      const api = wire({ [request]: refused("Unauthorized") });
      const running = yield* Effect.forkScoped(
        Effect.provide(Effect.uninterruptible(call), api.layer),
      );
      yield* api.requested(request);
      expect([running.pollUnsafe(), api.signInRequired()]).toEqual([undefined, true]);
      yield* Fiber.interrupt(running);
    },
  );
});
