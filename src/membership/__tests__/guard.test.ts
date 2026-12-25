import { describe, expect, test } from "bun:test";
import type { Role } from "@/db/repositories/membership";
import { Effect, Layer } from "effect";
import { recordSentry } from "../../__tests__/sentry-recorder";
import { requireActor, requireMembershipOf } from "../guard";
import {
  authFailing,
  authLayer,
  membershipRepoLayer,
  sessionOf,
  signedOut,
  userRepoFailing,
  userRepoLayer,
  userRowOf,
} from "./test-layers";

const { exceptions: captured } = recordSentry();
const headers = new Headers();
const storeDown = new Error("ttl store down");
const dbDown = new Error("db down");
const guardTags = { component: "membership-guard" };

describe("requireActor", () => {
  test("Actor と、認証が解決した session の id と、延長で動かない createdAt を発行時刻として返す", async () => {
    const createdAt = new Date("2026-11-24T00:00:00.000Z");
    const issued = sessionOf("u1", { id: "s1" });
    const session = { ...issued.session, createdAt, updatedAt: new Date() };
    const layer = Layer.mergeAll(
      authLayer(() => ({ ...issued, session })),
      userRepoLayer([userRowOf("u1", { email: "a@x.jp" })]),
    );
    expect(await Effect.runPromise(requireActor(headers).pipe(Effect.provide([layer])))).toEqual({
      actor: { id: "u1", email: "a@x.jp", lastUsedCompanyId: null },
      session: { id: "s1", issuedAt: createdAt },
    });
  });

  test.each([
    ["session が無ければ、Sentry に送らず Unauthorized", signedOut(), []],
    [
      "session があっても user の行が無ければ Unauthorized",
      Layer.mergeAll(
        authLayer(() => sessionOf("gone")),
        userRepoLayer([]),
      ),
      [],
    ],
    [
      "認証が失敗したら Unauthorized にして、原因を Sentry に送る",
      Layer.mergeAll(authFailing(storeDown), userRepoLayer([])),
      [[storeDown, guardTags]],
    ],
    [
      "user を読めなければ Unauthorized にして、原因を Sentry に送る",
      Layer.mergeAll(
        authLayer(() => sessionOf("u1")),
        userRepoFailing(dbDown),
      ),
      [[dbDown, guardTags]],
    ],
  ] as const)("%s", async (_, layer, sent) => {
    const failure = await Effect.runPromise(
      Effect.flip(requireActor(headers)).pipe(Effect.provide([layer])),
    );
    expect(failure._tag).toBe("Unauthorized");
    expect(captured.map(([error, context]) => [error, context?.tags])).toEqual<unknown>(sent);
  });
});

const actor = { id: "u1", email: "u1@example.com", lastUsedCompanyId: null };

describe("requireMembershipOf", () => {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- DB に Role の外の文字列が入った時に fail-closed になることを試すため、型の外の値を Role として渡す
  const unknownRole = "SUPERUSER" as Role;

  test.each([
    [undefined, "MEMBER", "Forbidden"],
    ["MEMBER", "MEMBER", "MEMBER"],
    ["MEMBER", "ADMIN", "Forbidden"],
    ["ADMIN", "ADMIN", "ADMIN"],
    ["ADMIN", "OWNER", "Forbidden"],
    ["OWNER", "MEMBER", "OWNER"],
    ["OWNER", "ADMIN", "OWNER"],
    ["OWNER", "OWNER", "OWNER"],
    [unknownRole, "MEMBER", "Forbidden"],
  ] as const)("所属の role が %s の人の %s 以上の要求は %s", async (role, minRole, expected) => {
    const rows = role ? [{ userId: "u1", companyId: "c1", role }] : [];
    const outcome = await Effect.runPromise(
      requireMembershipOf(actor, "c1", minRole).pipe(
        Effect.match({ onFailure: (e) => e._tag, onSuccess: (member) => member.role }),
        Effect.provide(membershipRepoLayer(rows)),
      ),
    );
    expect(outcome).toBe(expected);
  });
});
