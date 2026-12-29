import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { Cause, Schema } from "effect";
import * as companyErrors from "../../company/errors";
import { DbError } from "../../errors";
import * as failures from "../../failures";
import { Forbidden, InvalidArgument, NotFound } from "../../failures";
import * as invitationErrors from "../../invitation/errors";
import * as membershipErrors from "../../membership/errors";
import * as mfaErrors from "../../mfa/errors";
import { recordSentry } from "../../__tests__/sentry-recorder";
import {
  captureThrown,
  clientFacingErrorResponse,
  parseClientFacingError,
  settleCause,
} from "../client-facing-error";

describe("clientFacingErrorResponse", () => {
  const details = { formErrors: [], fieldErrors: { email: ["x"] } };
  test.each([
    ["details の無い InvalidArgument", new InvalidArgument({}), 400, { _tag: "InvalidArgument" }],
    [
      "details の有る InvalidArgument",
      new InvalidArgument({ details }),
      400,
      { _tag: "InvalidArgument", details },
    ],
  ])(
    "%s は、encode した値を charset の無い application/json で返す",
    async (_, failure, ...expected) => {
      const parsed = parseClientFacingError(failure);
      if (!parsed) throw new Error("client-facing でない");
      const res = clientFacingErrorResponse(parsed);
      expect([res.status, await res.json<unknown>()]).toEqual<unknown>(expected);
      expect(res.headers.get("content-type")).toBe("application/json");
    },
  );
});

describe("parseClientFacingError", () => {
  test("境界の失敗と、失敗の class でない値は client-facing ではない", () => {
    const others: unknown[] = [
      new DbError({ cause: "x" }),
      { error: "x", status: 400 },
      { _tag: "Forbidden" },
      null,
      undefined,
      "x",
      new Error("x"),
    ];
    expect(others.filter((value) => parseClientFacingError(value) !== undefined)).toEqual([]);
  });
});

describe("失敗の宣言", () => {
  test("失敗の module が export する Schema の class は、どれも次の httpApiStatus を持つ", () => {
    const classes = [failures, membershipErrors, companyErrors, invitationErrors, mfaErrors]
      .flatMap((module): unknown[] => Object.values(module))
      .filter(Schema.isSchema);
    const statusByTag = Object.fromEntries<unknown>(
      classes.map((cls) => [
        Schema.decodeUnknownSync(Schema.String)(cls.ast.annotations?.identifier),
        cls.ast.annotations?.httpApiStatus,
      ]),
    );
    expect(statusByTag).toStrictEqual({
      AlreadyOwner: 400,
      EmailMismatch: 403,
      ExpiredOrUsed: 410,
      FeatureUnavailable: 403,
      Forbidden: 403,
      InvalidArgument: 400,
      NotFound: 404,
      RateLimited: 429,
      ReauthenticationRequired: 403,
      Unauthorized: 401,
      LastOwner: 409,
      AlreadyExists: 409,
      NotFoundOrNotPending: 404,
      AlreadyEnabled: 409,
      ChallengeExpired: 401,
      EnrollmentChanged: 409,
      InvalidCode: 400,
      Locked: 429,
      NotEnabled: 409,
    });
  });
});

describe("settleCause", () => {
  const { exceptions: captured, failNextCapture } = recordSentry();
  const report = { label: "[t]", tags: { handler: "runRoute" } } as const;
  let spy: ReturnType<typeof spyOn<Console, "error">>;
  beforeEach(() => {
    spy = spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => spy.mockRestore());

  test("boundary failure と client-facing failure が同居すると client-facing を返し boundary の cause を warning で送る", () => {
    const cause = new Error("pg down");
    const settled = settleCause(
      Cause.combine(Cause.fail(new DbError({ cause })), Cause.fail(new Forbidden())),
      report,
    );
    expect(settled?.tag).toBe("Forbidden");
    expect(captured).toEqual([[cause, { tags: report.tags, level: "warning" }]]);
  });

  test("client-facing failure は Sentry に送らず、2 つあれば最初の 1 つを返す", () => {
    const both = Cause.combine(Cause.fail(new Forbidden()), Cause.fail(new NotFound()));
    expect(settleCause(both, report)?.tag).toBe("Forbidden");
    expect(captured).toEqual([]);
  });

  test("Sentry への送信が例外を投げても外に漏らさず、client-facing の失敗を返し、残りの失敗は送り、送れなかったことを console に残す", () => {
    const reportDown = new Error("sentry down");
    failNextCapture(reportDown);
    const [lost, sent] = [new Error("lost"), new Error("sent")];
    const settled = settleCause(
      Cause.combine(Cause.die(lost), Cause.combine(Cause.die(sent), Cause.fail(new Forbidden()))),
      report,
    );
    expect(settled?.tag).toBe("Forbidden");
    expect(captured.map(([e]) => e)).toEqual([sent]);
    expect(spy.mock.calls).toEqual([
      ["[t]", lost],
      ["[t] failed to report to Sentry", reportDown],
      ["[t]", sent],
    ]);
  });
});

describe("captureThrown", () => {
  const { exceptions: captured } = recordSentry();
  const cause = new Error("pg down");
  const bug = new Error("bug");
  const forbidden = new Forbidden();

  test.each([
    ["境界の失敗は、grouping を保つ cause を", new DbError({ cause }), cause, "warning"],
    ["境界の失敗でない Error は、そのまま", bug, bug, "error"],
    ["client-facing の失敗も落とさず", forbidden, forbidden, "error"],
  ] as const)(
    "%s %s で Sentry に送り、console に [component] 付きで 1 回残す",
    (_, thrown, reported, level) => {
      using spy = spyOn(console, "error").mockImplementation(() => {});
      captureThrown(thrown, "better-auth");
      expect(captured).toEqual([[reported, { level, tags: { component: "better-auth" } }]]);
      expect(spy.mock.calls).toEqual([["[better-auth]", reported]]);
    },
  );
});
