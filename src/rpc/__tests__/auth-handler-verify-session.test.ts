import { beforeEach, describe, expect, mock, test } from "bun:test";
import { Effect, Layer } from "effect";
import type { UserRow } from "@/db/repositories/user";
import { UserRepo } from "../../account/ports";
import type { Session } from "../../auth";
import { AuthApi } from "../../auth-service";
import { AuthApiError } from "../../errors";
import type { MembershipRepo } from "../../membership/ports";
import {
  type Membership,
  membershipRepoFailing,
  membershipRepoLayer,
  authLayer as sharedAuthLayer,
  sessionOf,
  userRepoLayer,
  userRowOf,
} from "../../membership/__tests__/test-layers";
import { Role as ProtoRole, Result, type VerifySessionResponse } from "../../gen/auth/v1/auth_pb";
import { SentryLive } from "../../sentry";
import { recordSentry } from "../../__tests__/sentry-recorder";
import { verifySessionProgram } from "../auth-handler";

const mockSignOut = mock();

beforeEach(() => {
  mockSignOut.mockReset();
});

const signOut = () =>
  Effect.tryPromise({
    try: () => Promise.resolve(mockSignOut()),
    catch: (cause) => new AuthApiError({ cause }),
  });

const authLayer = (getSession: () => Session | null): Layer.Layer<AuthApi> =>
  sharedAuthLayer(getSession, signOut);

const run = (
  layers: Layer.Layer<AuthApi | UserRepo>,
  membershipRepo: Layer.Layer<MembershipRepo> = membershipRepoLayer([]),
): Promise<VerifySessionResponse> =>
  Effect.runPromise(
    Effect.provide(
      verifySessionProgram({ sessionToken: "x" }),
      Layer.mergeAll(layers, membershipRepo, SentryLive),
    ),
  );

const currentRoleOf = async (user: UserRow, memberships: Membership[]) => {
  const res = await run(
    Layer.mergeAll(
      authLayer(() => sessionOf("u1", { revision: 7 })),
      userRepoLayer([user]),
    ),
    membershipRepoLayer(memberships),
  );
  if (res.outcome.case !== "ok") throw new Error();
  return res.outcome.value.currentRole;
};

describe("verifySession currentRole", () => {
  test("returns the role in the user's current company", async () => {
    const role = await currentRoleOf(userRowOf("u1", { revision: 7, lastUsedCompanyId: "c1" }), [
      { userId: "u1", companyId: "c2", role: "OWNER" },
      { userId: "u1", companyId: "c1", role: "ADMIN" },
    ]);
    expect(role).toBe(ProtoRole.ADMIN);
  });

  test("leaves currentRole empty when the user has no current company", async () => {
    const role = await currentRoleOf(userRowOf("u1", { revision: 7 }), [
      { userId: "u1", companyId: "c1", role: "ADMIN" },
    ]);
    expect(role).toBeUndefined();
  });

  test("leaves currentRole empty when the membership is gone after the user row was read", async () => {
    const role = await currentRoleOf(userRowOf("u1", { revision: 7, lastUsedCompanyId: "c1" }), []);
    expect(role).toBeUndefined();
  });
});

describe("verifySession currentRole の前提と失敗", () => {
  const userInCompany = () =>
    Layer.mergeAll(
      authLayer(() => sessionOf("u1", { revision: 7 })),
      userRepoLayer([userRowOf("u1", { revision: 7, lastUsedCompanyId: "c1" })]),
    );

  test("Session.company_id は空のまま返す (SDK は companyId を session.companyId 優先で決めるので、埋めると currentRole と別の事業所を指す)", async () => {
    const res = await run(
      userInCompany(),
      membershipRepoLayer([{ userId: "u1", companyId: "c1", role: "ADMIN" }]),
    );
    if (res.outcome.case !== "ok") throw new Error();
    expect(res.outcome.value.user?.defaultCompanyId).toBe("c1");
    expect(res.outcome.value.session?.companyId).toBeUndefined();
  });

  test("membership の読み取りが失敗したら、空の role に縮退せず RPC 全体を失敗させる", async () => {
    await expect(
      run(userInCompany(), membershipRepoFailing(new Error("db down"))),
    ).rejects.toThrow();
  });

  test("user 削除と revision 不一致の応答では membership を読まない", async () => {
    mockSignOut.mockResolvedValue(undefined);
    const failing = membershipRepoFailing(new Error("must not be read"));
    const deleted = await run(
      Layer.mergeAll(
        authLayer(() => sessionOf("u1")),
        userRepoLayer([]),
      ),
      failing,
    );
    const outdated = await run(
      Layer.mergeAll(
        authLayer(() => sessionOf("u1", { revision: 3 })),
        userRepoLayer([userRowOf("u1", { revision: 5, lastUsedCompanyId: "c1" })]),
      ),
      failing,
    );
    const reasons = [deleted, outdated].map((res) =>
      res.outcome.case === "error" ? res.outcome.value.reason : res.outcome.case,
    );
    expect(reasons).toEqual([Result.USER_DELETED, Result.REVISION_OUTDATED]);
  });
});

describe("verifySession outcome", () => {
  const { exceptions: captured } = recordSentry();
  test("returns SESSION_NOT_FOUND when getSession returns null", async () => {
    const res = await run(
      Layer.mergeAll(
        authLayer(() => null),
        userRepoLayer([]),
      ),
    );
    expect(res.outcome.case).toBe("error");
    if (res.outcome.case !== "error") throw new Error();
    expect(res.outcome.value.reason).toBe(Result.SESSION_NOT_FOUND);
  });

  test("returns USER_DELETED when DB user is gone", async () => {
    const res = await run(
      Layer.mergeAll(
        authLayer(() => sessionOf("u1")),
        userRepoLayer([]),
      ),
    );
    expect(res.outcome.case).toBe("error");
    if (res.outcome.case !== "error") throw new Error();
    expect(res.outcome.value.reason).toBe(Result.USER_DELETED);
  });

  test("returns REVISION_OUTDATED and calls signOut on revision mismatch", async () => {
    mockSignOut.mockResolvedValue(undefined);
    const res = await run(
      Layer.mergeAll(
        authLayer(() => sessionOf("u1", { revision: 3 })),
        userRepoLayer([userRowOf("u1", { revision: 5 })]),
      ),
    );
    expect(res.outcome.case).toBe("error");
    if (res.outcome.case !== "error") throw new Error();
    expect(res.outcome.value.reason).toBe(Result.REVISION_OUTDATED);
    expect(mockSignOut).toHaveBeenCalled();
  });

  test("returns ok with user/session when revision matches", async () => {
    const res = await run(
      Layer.mergeAll(
        authLayer(() => sessionOf("u1", { revision: 7 })),
        userRepoLayer([userRowOf("u1", { revision: 7 })]),
      ),
    );
    expect(res.outcome.case).toBe("ok");
    if (res.outcome.case !== "ok") throw new Error();
    expect(res.outcome.value.user?.id).toBe("u1");
    expect(res.outcome.value.user?.revision).toBe(7);
    expect(res.outcome.value.session?.sessionKind).toBe("user");
  });

  test("signOut throws → still returns REVISION_OUTDATED and records the cause to Sentry", async () => {
    const cause = new Error("ttl store down");
    mockSignOut.mockRejectedValue(cause);
    const before = captured.length;
    const res = await run(
      Layer.mergeAll(
        authLayer(() => sessionOf("u1", { revision: 3 })),
        userRepoLayer([userRowOf("u1", { revision: 5 })]),
      ),
    );
    expect(res.outcome.case).toBe("error");
    if (res.outcome.case !== "error") throw new Error();
    expect(res.outcome.value.reason).toBe(Result.REVISION_OUTDATED);
    expect(captured.length).toBe(before + 1);
    expect(captured.at(-1)?.[0]).toBe(cause);
    expect(captured.at(-1)?.[1]).toMatchObject({
      level: "warning",
      tags: { handler: "verifySession" },
    });
  });
});
