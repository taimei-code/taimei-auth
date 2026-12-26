import { describe, expect } from "bun:test";
import { Effect } from "effect";

import { SpaHttpClient } from "../spa-http-client";
import {
  answer,
  it,
  networkDown,
  passes,
  refused,
  type Reply,
  UNEXPECTED_FAILURE,
  wire,
} from "./screen";

const MEMBERS = "GET /api/account/companies/company-a/members";
const REPORT = "POST /api/unreadable-responses";
const SECRET = "secret@example.com";

const readMembers = SpaHttpClient.use((client) =>
  client.membership.list({ params: { companyId: "company-a" } }),
);

const readingWith = Effect.fnUntraced(function* (
  reply: Reply,
  reportReply: Reply = answer({ ok: true }),
) {
  const api = wire({ [MEMBERS]: reply, [REPORT]: reportReply });
  const exit = yield* readMembers.pipe(Effect.provide(api.layer), Effect.exit);
  yield* passes(0);
  return { api, exit };
});

const brokenRows = answer({
  members: [
    { user_id: 1, email: SECRET, name: "a", role: "KING" },
    { user_id: 2, email: SECRET, name: "b", role: "KING" },
  ],
});

describe("SPA が読めなかった応答の報告", () => {
  it("形の合わない応答は、要求の method と path と、合わなかった項目の位置だけを 1 回送り、値は送らない", function* () {
    const { api } = yield* readingWith(brokenRows);

    expect(api.countOf(REPORT)).toBe(1);
    const body = api.bodyOf(REPORT);
    expect(body).toMatchObject({
      method: "GET",
      path: "/api/account/companies/company-a/members",
    });
    expect(JSON.stringify(body)).toContain("members.[].");
    expect(JSON.stringify(body)).not.toContain(SECRET);
    expect(JSON.stringify(body)).not.toContain("KING");
  });

  it("成功の応答の本文が JSON として読めない時は、本文全体を位置として送る", function* () {
    const { api } = yield* readingWith(() =>
      Promise.resolve(new Response("<html>", { headers: { "content-type": "application/json" } })),
    );

    expect(api.bodyOf(REPORT)).toMatchObject({ positions: ["(body)"] });
  });

  it.each([
    ["宣言した status", 403],
    ["宣言していない status", 409],
  ])("%sで、契約に無い種類の失敗が届いた時も送る", function* ([, status]) {
    const { api } = yield* readingWith(() => Response.json({ _tag: "AddedLater" }, { status }));

    expect(api.countOf(REPORT)).toBe(1);
  });

  it.each([
    ["契約にある失敗", refused("Forbidden")],
    ["想定外の失敗", UNEXPECTED_FAILURE],
    ["通信の失敗", networkDown],
  ] as const)("%sは送らない", function* ([, reply]) {
    const { api } = yield* readingWith(reply);

    expect(api.countOf(REPORT)).toBe(0);
  });

  it("報告も失敗した時は、もう一度は送らず、元の失敗も変えない", function* () {
    const reported = yield* readingWith(brokenRows);
    const { api, exit } = yield* readingWith(brokenRows, networkDown);

    expect(api.countOf(REPORT)).toBe(1);
    expect(yield* Effect.flip(exit)).toEqual(yield* Effect.flip(reported.exit));
  });
});
