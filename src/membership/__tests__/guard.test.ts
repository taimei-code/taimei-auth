import { describe, expect, test } from "bun:test";
import type { Role } from "@/db/repositories/membership";
import { Effect, Layer } from "effect";
import { recordSentry } from "../../__tests__/sentry-recorder";
import { tryAuthApi } from "../../errors";
import { requireActor, requireMembershipOf } from "../guard";
import {
  authFailing,
  authLayer,
  membershipRepoLayer,
  run,
  runOk,
  sessionOf,
  signedIn,
  signedOut,
  userRowOf,
  userRepoFailing,
  userRepoLayer,
} from "./test-layers";

const { exceptions: captured } = recordSentry();
const headers = new Headers();

describe("requireActor", () => {
  test("session 無し → Unauthorized (401)", async () => {
    const e = await run(requireActor(headers).pipe(Effect.provide(signedOut())));
    expect(e._tag).toBe("Unauthorized");
  });

  test("session + user 行 → Actor (id / email / lastUsedCompanyId)", async () => {
    const { actor } = await runOk(
      requireActor(headers).pipe(Effect.provide(signedIn("u1", "a@x.jp"))),
    );
    expect(actor).toEqual({ id: "u1", email: "a@x.jp", lastUsedCompanyId: null });
  });

  test("session + user 行 → 認証が解決した session の id を返す (session ごとの試行枠の主体になる)", async () => {
    const { session } = await runOk(
      requireActor(new Headers({ cookie: "__Secure-better-auth.session_token=one" })).pipe(
        Effect.provide(signedIn("u1", "a@x.jp")),
      ),
    );
    expect(session.id).toBe("s-u1-one");
  });

  test("session の発行時刻は better-auth の session の createdAt から取る (延長で動く updatedAt は使わない)", async () => {
    const createdAt = new Date("2026-11-24T00:00:00.000Z");
    const issued = sessionOf("u1");
    const layer = Layer.mergeAll(
      authLayer(() => ({
        ...issued,
        session: { ...issued.session, createdAt, updatedAt: new Date() },
      })),
      userRepoLayer([userRowOf("u1", { email: "a@x.jp" })]),
    );
    const { session } = await runOk(requireActor(headers).pipe(Effect.provide(layer)));
    expect(session.issuedAt).toEqual(createdAt);
  });

  test("session はあるが user 行が無い (TTL store に session が残った) → Unauthorized (fail-closed)", async () => {
    const layer = Layer.mergeAll(
      authLayer(() => sessionOf("gone")),
      userRepoLayer([]),
    );
    const e = await run(requireActor(headers).pipe(Effect.provide(layer)));
    expect(e._tag).toBe("Unauthorized");
  });

  test("Auth が AuthApiError → Unauthorized (fail-closed: 誤って通さず拒否)", async () => {
    const layer = Layer.mergeAll(authFailing(new Error("ttl store down")), userRepoLayer([]));
    const e = await run(requireActor(headers).pipe(Effect.provide(layer)));
    expect(e._tag).toBe("Unauthorized");
  });

  test("Auth が AuthApiError → Sentry に cause を component=membership-guard で記録する", async () => {
    captured.length = 0;
    const cause = new Error("ttl store down");
    const layer = Layer.mergeAll(authFailing(cause), userRepoLayer([]));
    await run(requireActor(headers).pipe(Effect.provide(layer)));
    expect(captured.length).toBe(1);
    expect(captured[0]?.[0]).toBe(cause);
    expect(captured[0]?.[1]?.tags).toEqual({ component: "membership-guard" });
  });

  test("session 無し (未認証) → Sentry には記録しない", async () => {
    captured.length = 0;
    await run(requireActor(headers).pipe(Effect.provide(signedOut())));
    expect(captured.length).toBe(0);
  });

  test("AuthApi の thunk が同期 throw → Unauthorized (fail-closed、tryAuthApi が E に載せる)", async () => {
    captured.length = 0;
    const boom = new Error("sync throw");
    const layer = Layer.mergeAll(
      authLayer(() =>
        tryAuthApi(() => {
          throw boom;
        }),
      ),
      userRepoLayer([]),
    );
    const e = await run(requireActor(headers).pipe(Effect.provide(layer)));
    expect(e._tag).toBe("Unauthorized");
    expect(captured[0]?.[0]).toBe(boom);
  });

  test("UserRepo が DbError → Unauthorized (fail-closed、Sentry 記録あり)", async () => {
    captured.length = 0;
    const cause = new Error("db down");
    const layer = Layer.mergeAll(
      authLayer(() => sessionOf("u1")),
      userRepoFailing(cause),
    );
    const e = await run(requireActor(headers).pipe(Effect.provide(layer)));
    expect(e._tag).toBe("Unauthorized");
    expect(captured[0]?.[0]).toBe(cause);
  });
});

const actor = { id: "u1", email: "u1@example.com", lastUsedCompanyId: null };

describe("requireMembershipOf", () => {
  const rows = (role: Role) => membershipRepoLayer([{ userId: "u1", companyId: "c1", role }]);

  test("非所属 → Forbidden (403)", async () => {
    const e = await run(
      requireMembershipOf(actor, "c1", "MEMBER").pipe(Effect.provide(membershipRepoLayer([]))),
    );
    expect(e._tag).toBe("Forbidden");
  });

  test("所属あり minRole が MEMBER → role (MEMBER でも通る)", async () => {
    const member = await runOk(
      requireMembershipOf(actor, "c1", "MEMBER").pipe(Effect.provide(rows("MEMBER"))),
    );
    expect(member.role).toBe("MEMBER");
  });

  test("MEMBER が ADMIN 要求 → Forbidden", async () => {
    const e = await run(
      requireMembershipOf(actor, "c1", "ADMIN").pipe(Effect.provide(rows("MEMBER"))),
    );
    expect(e._tag).toBe("Forbidden");
  });

  test("ADMIN が ADMIN 要求 → ok", async () => {
    expect(
      (await runOk(requireMembershipOf(actor, "c1", "ADMIN").pipe(Effect.provide(rows("ADMIN")))))
        .role,
    ).toBe("ADMIN");
  });

  test("ADMIN が OWNER 要求 → Forbidden", async () => {
    const e = await run(
      requireMembershipOf(actor, "c1", "OWNER").pipe(Effect.provide(rows("ADMIN"))),
    );
    expect(e._tag).toBe("Forbidden");
  });

  test("OWNER は全 minRole を満たす", async () => {
    for (const min of ["MEMBER", "ADMIN", "OWNER"] as const) {
      expect(
        (await runOk(requireMembershipOf(actor, "c1", min).pipe(Effect.provide(rows("OWNER")))))
          .role,
      ).toBe("OWNER");
    }
  });

  test("minRole 指定 + 想定外 role 文字列 → Forbidden (fail-closed)", async () => {
    const e = await run(
      requireMembershipOf(actor, "c1", "MEMBER").pipe(
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- DB に Role の外の文字列が入った時に fail-closed になることを試すため、型の外の値を Role として渡す
        Effect.provide(rows("SUPERUSER" as Role)),
      ),
    );
    expect(e._tag).toBe("Forbidden");
  });
});
