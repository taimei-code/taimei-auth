import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import * as SentryBun from "@sentry/bun";
import { Effect, Exit } from "effect";
import {
  captureCauseAs,
  captureException,
  captureMessage,
  consoleSentryBackend,
  SENTRY_REQUEST_PRIVACY,
  type SentryEvent,
  setSentryBackend,
  withoutRequestSecrets,
} from "../../src/sentry";
import { captureThrown } from "../../src/handlers/client-facing-error";
import { initBunSentry } from "../sentry-bun";
import { grepFiles, readRepoFile } from "../../src/__tests__/source-scan";
import { dbSuite } from "../../src/__tests__/scenario";
import { recordSentry } from "../../src/__tests__/sentry-recorder";
import { UserRepo } from "../../src/repositories";
import { setEnv } from "../../src/__tests__/live-runner";

const optionsPassedToWorkerSentry = () =>
  [
    ...readRepoFile("src/worker.ts").matchAll(
      /Sentry\.(?:withSentry|instrumentDurableObjectWithSentry)(?:<[^>]*>)?\(\s*(\w+)/g,
    ),
  ].map(([, options]) => options);

describe("captureCauseAs", () => {
  const { exceptions: captured } = recordSentry();
  const run = <A>(program: Effect.Effect<A>) => Effect.runPromiseExit(program);

  test("cause を warning + tags で記録してから渡した値で成功する", async () => {
    const cause = new Error("boom");
    const value = { marker: true };
    const before = captured.length;
    const exit = await run(captureCauseAs(value, { tags: { t: "1" } })({ cause }));
    expect(Exit.isSuccess(exit)).toBe(true);
    if (!Exit.isSuccess(exit)) throw new Error();
    expect(exit.value).toBe(value);
    expect(captured.length).toBe(before + 1);
    expect(captured.at(-1)?.[0]).toBe(cause);
    expect(captured.at(-1)?.[1]).toMatchObject({ level: "warning", tags: { t: "1" } });
  });

  test("context の level は既定の warning を上書きする", async () => {
    const exit = await run(
      captureCauseAs(null, { level: "error", tags: { t: "2" } })({ cause: 1 }),
    );
    expect(Exit.isSuccess(exit)).toBe(true);
    expect(captured.at(-1)?.[1]?.level).toBe("error");
  });
});

describe("captureException と captureMessage", () => {
  const originalError = console.error;
  const logged: unknown[][] = [];
  beforeAll(() => {
    setSentryBackend({
      captureException: () => {
        throw new Error("sdk broken");
      },
      captureMessage: () => {
        throw new Error("sdk broken");
      },
    });
    console.error = (...args: unknown[]) => {
      logged.push(args);
    };
  });
  afterAll(() => {
    setSentryBackend(consoleSentryBackend);
    console.error = originalError;
  });

  test("backend が throw しても captureException / captureMessage は成功で終わる (観測が業務を落とさない)", async () => {
    const exit = await Effect.runPromiseExit(
      Effect.all([captureException(new Error("e")), captureMessage("m")]),
    );
    expect(Exit.isSuccess(exit)).toBe(true);
    expect(logged.length).toBe(2);
  });
});

describe("captureThrown は観測自体の失敗を握る", () => {
  const sentryFailure = new Error("sentry down");
  beforeAll(() =>
    setSentryBackend({
      captureException: () => {
        throw sentryFailure;
      },
      captureMessage: () => {},
    }),
  );
  afterAll(() => setSentryBackend(consoleSentryBackend));

  test("backend が throw しても captureThrown は throw せず、元の error と観測失敗を console.error に残す", () => {
    using spy = spyOn(console, "error").mockImplementation(() => {});
    const original = new Error("x");
    expect(() => captureThrown(original, "better-auth")).not.toThrow();
    expect(spy).toHaveBeenCalledTimes(2);
    expect(spy.mock.calls[0]).toEqual(["[better-auth]", original]);
    expect(spy.mock.calls[1]?.[1]).toBe(sentryFailure);
  });
});

describe("initBunSentry", () => {
  test("SENTRY_DSN が無いと SDK に差し替えず console の記録を残す (DSN 無しで初期化した SDK は例外を捨てる)", () => {
    using _env = setEnv({ SENTRY_DSN: undefined });
    using warn = spyOn(console, "warn").mockImplementation(() => {});

    initBunSentry();

    expect(warn.mock.calls.map(([message]: unknown[]) => message)).toContain(
      "[sentry] SENTRY_DSN is not set, using console fallback",
    );
  });
});

describe("Sentry の SDK は既定で request の header・本文・query を event に載せるので、送る前に secret になりうる部分を落とす", () => {
  test("cookie・本文・query を落とし、method・path・user-agent は残す", () => {
    const event: SentryEvent = {
      message: "m",
      request: {
        method: "POST",
        url: "https://auth.example.com/api/auth/magic-link/verify?token=t1#h",
        headers: {
          cookie: "c1",
          authorization: "a1",
          "user-agent": "ua",
        },
        data: '{"sessionToken":"s1","code":"123456"}',
        cookies: { c: "c1" },
        query_string: "token=t1",
      },
    };

    expect(withoutRequestSecrets(event)).toEqual({
      message: "m",
      request: {
        method: "POST",
        url: "https://auth.example.com/api/auth/magic-link/verify",
        headers: { "user-agent": "ua" },
      },
    });
  });

  test("request を持たない event はそのまま返す", () => {
    const event: SentryEvent = { message: "m" };
    expect(withoutRequestSecrets(event)).toBe(event);
  });

  test("Sentry の SDK を初期化する file はすべて、送る前に request の secret を落とす設定を渡す", () => {
    const initializers = grepFiles(
      "Sentry[A-Za-z]*\\.(init|withSentry|instrumentDurableObjectWithSentry)\\(",
      ["src", "testing"],
      { tests: "exclude" },
    ).sort();
    expect(initializers).toEqual(["src/worker.ts", "testing/sentry-bun.ts"]);
    expect(
      grepFiles("\\.\\.\\.SENTRY_REQUEST_PRIVACY", ["src", "testing"], { tests: "exclude" }).sort(),
    ).toEqual(["src/sentry-options.ts", "testing/sentry-bun.ts"]);
    expect(optionsPassedToWorkerSentry()).toEqual(["sentryOptions", "sentryOptions"]);
  });
});

describe("drizzle の失敗は、patches/ の patch で SQL に渡した値を message に入れない (Sentry は stack の行も message も送り、frame として読んだ行は beforeSend から消せない)", () => {
  const SECRET = "invitee@example.com";
  const { it } = dbSuite("sentry-sql-values-");
  const failedQuery = UserRepo.use((users) =>
    users.findUserById(`${SECRET}\n    at 改行の後の値\0`),
  ).pipe(
    Effect.flip,
    Effect.map(({ cause }) => {
      if (!(cause instanceof Error)) throw new Error("DB の失敗が Error でない");
      return cause;
    }),
  );

  const sentEnvelopes = async (record: (client: SentryBun.NodeClient) => void) => {
    const sent: string[] = [];
    const client = new SentryBun.NodeClient({
      ...SENTRY_REQUEST_PRIVACY,
      dsn: "https://public@sentry.invalid/1",
      integrations: [SentryBun.linkedErrorsIntegration()],
      stackParser: SentryBun.defaultStackParser,
      transport: (options) =>
        SentryBun.createTransport(options, async ({ body }) => {
          sent.push(typeof body === "string" ? body : new TextDecoder().decode(body));
          return { statusCode: 200 };
        }),
    });
    client.init();
    record(client);
    await client.flush(1000);
    return sent.join("\n");
  };

  it.each<[string, (client: SentryBun.NodeClient, error: Error) => void]>([
    ["失敗そのもの", (client, error) => client.captureException(error)],
    [
      "cause の連鎖の途中",
      (client, error) => {
        const originalException = new Error("wrapped", { cause: error });
        client.captureException(originalException, { originalException });
      },
    ],
    [
      "console の breadcrumb と extra",
      (client, error) => {
        const scope = new SentryBun.Scope();
        scope.addBreadcrumb({
          category: "console",
          message: String(error.stack),
          data: { arguments: [error.message, error] },
        });
        scope.setExtra("reason", error);
        client.captureException(new Error(error.message), {}, scope);
      },
    ],
  ])("%sにある時も、値を送らず、SQL の文は残す", function* ([, record]) {
    const error = yield* failedQuery;

    const envelopes = yield* Effect.promise(() => sentEnvelopes((client) => record(client, error)));

    expect(envelopes).not.toContain(SECRET);
    expect(envelopes).not.toContain("改行の後の値");
    expect(envelopes).toContain("= $1");
  });
});
