import { describe, expect, mock, test } from "bun:test";
import { createAuthGuard } from "../guard";
import { Result, Role as ProtoRole } from "../gen/auth/v1/auth_pb";

type SessionTokenArgs = { sessionToken: string };

function makeClient(getSession: (args: SessionTokenArgs) => Promise<unknown>) {
  return {
    authService: { getSession },
    userService: {},
  } as unknown as Parameters<typeof createAuthGuard>[0]["client"];
}

const validUser = {
  id: "user-1",
  name: "Alice",
  email: "alice@example.com",
  emailVerified: true,
  image: "https://example.com/a.png",
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-02T00:00:00Z",
  defaultCompanyId: "cmp_abcdefghijklmnopqrstuvwx",
};

const validSession = {
  id: "sess-1",
  expiresAt: "2026-12-31T00:00:00Z",
  sessionKind: "user",
};

const okResponse = {
  outcome: {
    case: "ok" as const,
    value: { user: validUser, session: validSession, members: [] },
  },
};

describe("createAuthGuard.getSession", () => {
  test("token があれば GetSession をその token で 1 回呼び、VerifySession は呼ばない", async () => {
    const getSession = mock(async (_: SessionTokenArgs) => okResponse);
    const verifySession = mock(async (_: SessionTokenArgs) => okResponse);
    const guard = createAuthGuard({
      client: {
        authService: { getSession, verifySession },
        userService: {},
      } as unknown as Parameters<typeof createAuthGuard>[0]["client"],
      getSessionToken: async () => "valid-token",
    });

    await guard.getSession();

    expect(getSession.mock.calls).toEqual([[{ sessionToken: "valid-token" }]]);
    expect(verifySession).not.toHaveBeenCalled();
  });

  test("token 不在なら ok:false / SESSION_NOT_FOUND を返し RPC を呼ばない", async () => {
    let rpcCalled = false;
    const guard = createAuthGuard({
      client: makeClient(async () => {
        rpcCalled = true;
        return okResponse;
      }),
      getSessionToken: async () => undefined,
    });

    const result = await guard.getSession();

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error();
    expect(result.reason).toBe(Result.SESSION_NOT_FOUND);
    expect(rpcCalled).toBe(false);
  });

  test("RPC throw → ok:false / UNSPECIFIED", async () => {
    const guard = createAuthGuard({
      client: makeClient(async () => {
        throw new Error("connection refused");
      }),
      getSessionToken: async () => "valid-token",
    });

    const result = await guard.getSession();

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error();
    expect(result.reason).toBe(Result.UNSPECIFIED);
  });

  test("RPC が遅延後 reject (timeout 相当) → UNSPECIFIED", async () => {
    const guard = createAuthGuard({
      client: makeClient(
        () => new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 10)),
      ),
      getSessionToken: async () => "valid-token",
    });

    const result = await guard.getSession();
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error();
    expect(result.reason).toBe(Result.UNSPECIFIED);
  });

  test("outcome.case === 'error' → reason をそのまま返す", async () => {
    const guard = createAuthGuard({
      client: makeClient(async () => ({
        outcome: { case: "error", value: { reason: Result.REVISION_OUTDATED } },
      })),
      getSessionToken: async () => "valid-token",
    });

    const result = await guard.getSession();
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error();
    expect(result.reason).toBe(Result.REVISION_OUTDATED);
  });

  test("outcome.case === 'ok' で user/session が欠落 → UNSPECIFIED", async () => {
    const guard = createAuthGuard({
      client: makeClient(async () => ({
        outcome: { case: "ok", value: { user: undefined, session: undefined } },
      })),
      getSessionToken: async () => "valid-token",
    });

    const result = await guard.getSession();
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error();
    expect(result.reason).toBe(Result.UNSPECIFIED);
  });

  test("ok で user だけが欠けていれば UNSPECIFIED を返す", async () => {
    const guard = createAuthGuard({
      client: makeClient(async () => ({
        outcome: { case: "ok", value: { session: validSession, members: [] } },
      })),
      getSessionToken: async () => "valid-token",
    });

    expect(await guard.getSession()).toEqual({ ok: false, reason: Result.UNSPECIFIED });
  });

  test("ok で session だけが欠けていれば UNSPECIFIED を返す", async () => {
    const guard = createAuthGuard({
      client: makeClient(async () => ({
        outcome: { case: "ok", value: { user: validUser, members: [] } },
      })),
      getSessionToken: async () => "valid-token",
    });

    expect(await guard.getSession()).toEqual({ ok: false, reason: Result.UNSPECIFIED });
  });

  test("default_company_id と current_role を持つ ok から、companyId・role・user・session をそろえた SessionData を返す", async () => {
    const guard = createAuthGuard({
      client: makeClient(async () => ({
        outcome: {
          case: "ok",
          value: {
            user: validUser,
            session: validSession,
            currentRole: ProtoRole.ADMIN,
            members: [],
          },
        },
      })),
      getSessionToken: async () => "valid-token",
    });

    expect(await guard.getSession()).toEqual({
      ok: true,
      data: {
        user: {
          id: "user-1",
          name: "Alice",
          email: "alice@example.com",
          emailVerified: true,
          image: "https://example.com/a.png",
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-02T00:00:00Z",
        },
        session: { id: "sess-1", expiresAt: "2026-12-31T00:00:00Z", kind: "user" },
        companyId: "cmp_abcdefghijklmnopqrstuvwx",
        role: "ADMIN",
        currentCompany: { companyId: "cmp_abcdefghijklmnopqrstuvwx", role: "ADMIN" },
      },
    });
  });

  test("outcome が未設定なら UNSPECIFIED を返す", async () => {
    const guard = createAuthGuard({
      client: makeClient(async () => ({ outcome: { case: undefined } })),
      getSessionToken: async () => "valid-token",
    });

    expect(await guard.getSession()).toEqual({ ok: false, reason: Result.UNSPECIFIED });
  });

  test("正常系 — VerifyResult.ok = true で SessionData を返す", async () => {
    const guard = createAuthGuard({
      client: makeClient(async () => okResponse),
      getSessionToken: async () => "valid-token",
    });

    const result = await guard.getSession();
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error();
    expect(result.data.user.id).toBe("user-1");
    expect(result.data.session.id).toBe("sess-1");
    expect(result.data.session.kind).toBe("user");
    expect(result.data.companyId).toBe("cmp_abcdefghijklmnopqrstuvwx");
    expect(Object.keys(result.data.session).sort()).toEqual(["expiresAt", "id", "kind"]);
  });

  test("user.defaultCompanyId も session.companyId も無ければ companyId は undefined", async () => {
    const userWithoutCompany = {
      id: "user-2",
      name: "Bob",
      email: "bob@example.com",
      emailVerified: true,
      image: undefined,
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-02T00:00:00Z",
    };
    const responseWithoutCompany = {
      outcome: {
        case: "ok" as const,
        value: {
          user: userWithoutCompany,
          session: { id: "sess-2", expiresAt: "2026-12-31T00:00:00Z", sessionKind: "user" },
          members: [],
        },
      },
    };
    const guard = createAuthGuard({
      client: makeClient(async () => responseWithoutCompany),
      getSessionToken: async () => "valid-token",
    });
    const result = await guard.getSession();
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error();
    expect(result.data.companyId).toBeUndefined();
  });

  test("session.companyId 不在でも user.defaultCompanyId があれば fallback して載せる", async () => {
    const guard = createAuthGuard({
      client: makeClient(async () => okResponse),
      getSessionToken: async () => "valid-token",
    });
    const result = await guard.getSession();
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error();
    expect(result.data.companyId).toBe("cmp_abcdefghijklmnopqrstuvwx");
  });

  test("currentRole を role に変換し、空と UNSPECIFIED は undefined にする", async () => {
    const roleOf = async (currentRole?: ProtoRole) => {
      const guard = createAuthGuard({
        client: makeClient(async () => ({
          outcome: {
            case: "ok" as const,
            value: { user: validUser, session: validSession, currentRole, members: [] },
          },
        })),
        getSessionToken: async () => "valid-token",
      });
      const result = await guard.getSession();
      if (!result.ok) throw new Error();
      return result.data.role;
    };

    expect(await roleOf(ProtoRole.OWNER)).toBe("OWNER");
    expect(await roleOf(ProtoRole.ADMIN)).toBe("ADMIN");
    expect(await roleOf(ProtoRole.MEMBER)).toBe("MEMBER");
    expect(await roleOf(undefined)).toBeUndefined();
    expect(await roleOf(ProtoRole.UNSPECIFIED)).toBeUndefined();
  });

  test("cache 省略時も token 不在で SESSION_NOT_FOUND を返す", async () => {
    const guard = createAuthGuard({
      client: makeClient(async () => okResponse),
      getSessionToken: async () => undefined,
    });

    const result = await guard.getSession();
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error();
    expect(result.reason).toBe(Result.SESSION_NOT_FOUND);
  });

  test("cache 注入時に同一 instance の getSession() を 2 回呼ぶと GetSession が 1 回しか呼ばれない", async () => {
    const memo = <Args extends readonly unknown[], R>(fn: (...args: Args) => R) => {
      let cached: { value: R } | null = null;
      return (...args: Args): R => {
        if (cached) return cached.value;
        const value = fn(...args);
        cached = { value };
        return value;
      };
    };

    let rpcCalls = 0;
    const guard = createAuthGuard({
      client: makeClient(async () => {
        rpcCalls += 1;
        return okResponse;
      }),
      getSessionToken: async () => "valid-token",
      cache: memo,
    });

    const a = await guard.getSession();
    const b = await guard.getSession();

    expect(rpcCalls).toBe(1);
    expect(a).toEqual(b);
  });
});

describe("現在の事業所の組 (currentCompany)", () => {
  const resultOf = async (
    user: Record<string, unknown>,
    currentRole: ProtoRole | undefined,
    members: unknown[] = [],
  ) =>
    createAuthGuard({
      client: makeClient(async () => ({
        outcome: {
          case: "ok" as const,
          value: { user, session: validSession, currentRole, members },
        },
      })),
      getSessionToken: async () => "valid-token",
    }).getSession();

  const COMPANY_ID = "cmp_abcdefghijklmnopqrstuvwx";

  test("事業所があり role を知っている時は、currentCompany に事業所と role の組を返す", async () => {
    for (const [currentRole, role] of [
      [ProtoRole.OWNER, "OWNER"],
      [ProtoRole.ADMIN, "ADMIN"],
      [ProtoRole.MEMBER, "MEMBER"],
    ] as const) {
      const result = await resultOf(validUser, currentRole);

      if (!result.ok) throw new Error("not ok");
      expect(result.data.currentCompany).toEqual({ companyId: COMPANY_ID, role });
    }
  });

  test("currentCompany を足しても、companyId と role は今までと同じ値を返す", async () => {
    for (const [currentRole, role] of [
      [ProtoRole.OWNER, "OWNER"],
      [ProtoRole.ADMIN, "ADMIN"],
      [ProtoRole.MEMBER, "MEMBER"],
    ] as const) {
      const result = await resultOf(validUser, currentRole);

      if (!result.ok) throw new Error("not ok");
      expect([result.data.companyId, result.data.role]).toEqual([COMPANY_ID, role]);
    }
  });

  test("session.companyId が user.defaultCompanyId と違っても、currentCompany は defaultCompanyId と role の組で、companyId は今までの値を返す", async () => {
    const SESSION_COMPANY_ID = "cmp_zyxwvutsrqponmlkjihgfedc";
    const result = await createAuthGuard({
      client: makeClient(async () => ({
        outcome: {
          case: "ok" as const,
          value: {
            user: validUser,
            session: { ...validSession, companyId: SESSION_COMPANY_ID },
            currentRole: ProtoRole.ADMIN,
            members: [],
          },
        },
      })),
      getSessionToken: async () => "valid-token",
    }).getSession();

    if (!result.ok) throw new Error("not ok");
    expect(result.data.currentCompany).toEqual({ companyId: COMPANY_ID, role: "ADMIN" });
    expect(result.data.companyId).toBe(SESSION_COMPANY_ID);
  });

  test("事業所が無い時は、currentCompany を持たない", async () => {
    const { defaultCompanyId: _omitted, ...userWithoutCompany } = validUser;

    const result = await resultOf(userWithoutCompany, undefined);

    if (!result.ok) throw new Error("not ok");
    expect("currentCompany" in result.data).toBe(false);
    expect([result.data.companyId, result.data.role]).toEqual([undefined, undefined]);
  });

  test("事業所があり role が空の応答 (旧い auth ホスト) は、currentCompany を持たず、companyId は今までの値を返す", async () => {
    const result = await resultOf(validUser, undefined);

    if (!result.ok) throw new Error("not ok");
    expect("currentCompany" in result.data).toBe(false);
    expect([result.data.companyId, result.data.role]).toEqual([COMPANY_ID, undefined]);
  });

  test("事業所があり role が UNSPECIFIED の応答は、currentCompany を持たず、role は undefined のまま ok を返す", async () => {
    const result = await resultOf(validUser, ProtoRole.UNSPECIFIED);

    if (!result.ok) throw new Error("not ok");
    expect("currentCompany" in result.data).toBe(false);
    expect([result.data.companyId, result.data.role]).toEqual([COMPANY_ID, undefined]);
  });

  test("事業所があり role が SDK の知らない値の応答は、currentCompany を持たず、role は undefined のまま ok を返し、listMembers も ok になる", async () => {
    const guard = createAuthGuard({
      client: makeClient(async () => ({
        outcome: {
          case: "ok" as const,
          value: { user: validUser, session: validSession, currentRole: 99, members: [] },
        },
      })),
      getSessionToken: async () => "valid-token",
    });

    const result = await guard.getSession();
    if (!result.ok) throw new Error("not ok");
    expect("currentCompany" in result.data).toBe(false);
    expect([result.data.companyId, result.data.role]).toEqual([COMPANY_ID, undefined]);
    expect(await guard.listMembers()).toEqual({
      ok: true,
      data: { companyId: COMPANY_ID, members: [] },
    });
  });
});

describe("MFA チャレンジ保留中の consumer 表面", () => {
  const userWithMfaEnabled = {
    ...validUser,
    twoFactorEnabled: true,
    twoFactorSecret: "should-not-leak",
  };

  test("チャレンジ保留中は session token が無く RPC も呼ばずに未認証を返す", async () => {
    let rpcCalled = false;
    const guard = createAuthGuard({
      client: makeClient(async () => {
        rpcCalled = true;
        return okResponse;
      }),
      getSessionToken: async () => undefined,
    });

    const result = await guard.getSession();

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error();
    expect(result.reason).toBe(Result.SESSION_NOT_FOUND);
    expect(rpcCalled).toBe(false);
  });

  test("破棄済み token が残っていても SESSION_NOT_FOUND を未認証として返す", async () => {
    const guard = createAuthGuard({
      client: makeClient(async () => ({
        outcome: { case: "error", value: { reason: Result.SESSION_NOT_FOUND } },
      })),
      getSessionToken: async () => "stale-token-from-dropped-cookie",
    });

    const result = await guard.getSession();

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error();
    expect(result.reason).toBe(Result.SESSION_NOT_FOUND);
  });

  test("SessionData の shape は MFA 導入前と同一で MFA 由来のフィールドが増えない", async () => {
    const guard = createAuthGuard({
      client: makeClient(async () => ({
        outcome: {
          case: "ok" as const,
          value: { user: userWithMfaEnabled, session: validSession, members: [] },
        },
      })),
      getSessionToken: async () => "valid-token",
    });

    const result = await guard.getSession();
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error();

    expect(Object.keys(result.data).sort()).toEqual(["companyId", "role", "session", "user"]);
    expect(Object.keys(result.data.user).sort()).toEqual([
      "createdAt",
      "email",
      "emailVerified",
      "id",
      "image",
      "name",
      "updatedAt",
    ]);
    expect(Object.keys(result.data.session).sort()).toEqual(["expiresAt", "id", "kind"]);

    const allKeys = [
      ...Object.keys(result.data),
      ...Object.keys(result.data.user),
      ...Object.keys(result.data.session),
    ];
    expect(allKeys.filter((key) => /mfa|twofactor|2fa|backup|recovery/i.test(key))).toEqual([]);
    expect(JSON.stringify(result.data)).not.toContain("should-not-leak");
  });
});
