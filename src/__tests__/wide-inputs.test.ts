import { describe } from "bun:test";
import { Arbitrary, Effect, Exit, Schema } from "effect";
import { ATTEMPT_BUDGETS, attemptBudgetKey, spendAttemptBudgetFailClosed } from "../attempt-budget";
import { resolveBunClientIp } from "../request-context";
import { mergeSessionCopy } from "../session-copy";
import { mergeSessionIndex, SessionIndexJson } from "../session-index";
import { SERVICE_NAMES } from "../services";
import { validateSignInRedirect } from "../sign-in-redirect";
import { validateRedirectUrl } from "../url-allowlist";
import { envForEachTest } from "./live-runner";
import { recordSentry } from "./sentry-recorder";
import { testKvStore, testTtlStoreLayer } from "./test-ttl-store";
import { joined, oneOf, property } from "./wide-inputs";

const URL_HEADS = [
  "",
  "/",
  "//",
  "/account",
  "https:",
  "https://",
  "https://app.taimei-code.com",
  "https://auth.taimei-code.com",
  "HTTPS://APP.TAIMEI-CODE.COM",
  "http://localhost",
] as const;
const URL_PIECES: readonly [string, ...string[]] = [
  "@",
  ...Array.from("@:/\\.?#&=%;,-_~ \t\n\r\0"),
  "//",
  "..",
  "%2f",
  "%5C",
  "%2E",
  "%00",
  ":443",
  "app.taimei-code.com",
  "auth.taimei-code.com",
  "localhost",
  "evil.com",
  "javascript:",
  "a",
  "\u3002",
  "\uff0f",
  "\u0430",
  "\u200b",
  "\u00ad",
  "[::1]",
  "0x7f.1",
  "xn--",
] as const;
const urls = Arbitrary.all([oneOf(URL_HEADS), joined([...URL_PIECES], 9)]).pipe(
  Arbitrary.map((parts) => parts.join("")),
);

describe("ログイン後の移り先", () => {
  const TRUSTED = ["https://app.taimei-code.com", "https://auth.taimei-code.com"];
  recordSentry();
  envForEachTest({ AUTH_TRUSTED_ORIGINS: TRUSTED.join(",") });

  property(
    "どんな文字列を渡しても、移り先を auth ホストで開いた origin は、許した origin のどれかで、userinfo を持たない",
    urls,
    (raw) =>
      Effect.map(validateSignInRedirect(raw), (target) => {
        const { origin, username, password } = new URL(target, "https://auth.taimei-code.com");
        return TRUSTED.includes(origin) && `${username}${password}` === "";
      }),
    (raw) => TRUSTED.some((origin) => raw.startsWith(origin)),
  );

  const HOSTS = {
    taimei: ["app.taimei-code.com", "app.taimei-code.localhost", "localhost"],
    accounts: ["auth.taimei-code.com", "auth.taimei-code.localhost", "localhost"],
  };

  property(
    "redirect_url の検査を通る URL は、http か https で、service の host を指し、userinfo を持たない",
    Arbitrary.all([urls, oneOf(SERVICE_NAMES)]),
    ([raw, service]) => {
      if (!validateRedirectUrl(raw, service)) return true;
      const { protocol, hostname, username, password } = new URL(raw);
      return (
        ["http:", "https:"].includes(protocol) &&
        HOSTS[service].includes(hostname.replace(/\.$/, "")) &&
        `${username}${password}` === ""
      );
    },
    ([raw, service]) => validateRedirectUrl(raw, service),
  );
});

describe("session の写しと一覧", () => {
  const ORIGIN = Date.parse("2026-09-20T00:00:00Z");
  const version = oneOf([0, 1, 2, 3, 4]);
  const copyOf = (revision: number, updated: number) =>
    JSON.stringify({
      session: { updatedAt: new Date(ORIGIN + updated * 1000).toISOString(), expiresAt: updated },
      user: { revision, name: `name-${revision}` },
    });

  property(
    "写しは、どの順で届いても、いちばん新しい user と、いちばん新しい session の項目に落ち着く",
    Arbitrary.array(Arbitrary.all([version, version]), { minLength: 1, maxLength: 7 }),
    (versions) => {
      const settled = versions.reduce<string | null>(
        (stored, [revision, updated]) => mergeSessionCopy(stored, copyOf(revision, updated)).value,
        null,
      );
      const newestUser = Math.max(...versions.map(([revision]) => revision));
      const newestSession = Math.max(...versions.map(([, updated]) => updated));
      return settled === copyOf(newestUser, newestSession);
    },
  );

  const entry = Arbitrary.all([oneOf(["a", "b", "c", "d"]), oneOf([-5, 0, 1, 60, 600, 604_800])]);
  const decode = Schema.decodeUnknownSync(SessionIndexJson);

  property(
    "一覧は、届く順番と重複に左右されず、生きている session を遅いほうの期限ですべて残す",
    Arbitrary.array(Arbitrary.array(entry, { maxLength: 5 }), { minLength: 1, maxLength: 5 }),
    (writes) => {
      const lists = writes.map((entries) =>
        JSON.stringify(
          entries.map(([token, seconds]) => ({ token, expiresAt: ORIGIN + seconds * 1000 })),
        ),
      );
      const settle = (order: readonly string[]) =>
        decode(
          order.reduce<string>(
            (stored, incoming) => mergeSessionIndex(stored, incoming, ORIGIN).value,
            "[]",
          ),
        )
          .map(({ token, expiresAt }) => `${token} ${expiresAt}`)
          .sort();
      const latest = new Map<string, number>();
      for (const [token, seconds] of writes.flat())
        if (seconds > 0)
          latest.set(token, Math.max(latest.get(token) ?? 0, ORIGIN + seconds * 1000));
      const expected = [...latest].map((kept) => kept.join(" ")).sort();
      return [lists, lists.toReversed(), [...lists, ...lists]].every((order) =>
        Bun.deepEquals(settle(order), expected),
      );
    },
  );
});

describe("client IP", () => {
  const hop = oneOf([
    "203.0.113.9",
    "203.0.113.9:1234",
    "10.0.0.1",
    "::1",
    "[2001:db8::1]:443",
    "fe80::1%eth0",
    "999.1.1.1",
    "evil",
    "",
    " ",
  ]);

  property(
    "信頼した段数より外に書き足した値で、答えは変わらない",
    Arbitrary.all([
      Arbitrary.array(hop, { maxLength: 4 }),
      Arbitrary.array(hop, { minLength: 1, maxLength: 3 }),
      oneOf(["", "203.0.113.9", "10.0.0.1"]),
    ]),
    ([forged, trusted, realIp]) => {
      const resolve = (chain: readonly string[]) => {
        const headers = new Headers({ "x-forwarded-for": chain.join(",") });
        if (realIp !== "") headers.set("x-real-ip", realIp);
        return resolveBunClientIp(headers, null, { _tag: "BehindProxy", hops: trusted.length });
      };
      return resolve([...forged, ...trusted]) === resolve(trusted);
    },
  );
});

describe("試行枠", () => {
  property(
    "同時に何回試しても、通るのはちょうど上限までで、数えた回数は試した回数と同じ",
    Arbitrary.all([
      Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 8 }))),
      Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 20 }))),
    ]),
    Effect.fnUntraced(function* ([limit, attempts]) {
      const budget = { ...ATTEMPT_BUDGETS.mfaLoginChallenge, maxAttempts: () => limit };
      const key = attemptBudgetKey(budget, "subject");
      testKvStore.delete(key);
      const answers = yield* Effect.forEach(
        Array.from({ length: attempts }),
        () => Effect.exit(spendAttemptBudgetFailClosed(budget, "subject")),
        { concurrency: "unbounded" },
      ).pipe(Effect.provide(testTtlStoreLayer));
      return (
        answers.filter(Exit.isSuccess).length === Math.min(limit, attempts) &&
        testKvStore.get(key) === String(attempts)
      );
    }),
  );
});
