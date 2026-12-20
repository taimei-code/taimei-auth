import { afterEach, describe, expect, test } from "bun:test";
import { Effect, Layer } from "effect";

import { answeringSpaHttpClient, fetchStub } from "../../shared/__tests__/replying-spa-http-client";
import { AcceptInvitation, AcceptInvitationPageMessage } from "../pages/AcceptInvitation";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

const signedInAs = (session: unknown) => {
  globalThis.fetch = fetchStub(async () => Response.json(session));
};

const SIGNED_IN = { session: { id: "session-1" }, user: { id: "user-1" } };

const acceptedWith = (answer: () => Response) =>
  AcceptInvitation.make({ invitationToken: "token" }).effect.pipe(
    Effect.provide(AcceptInvitation.layer.pipe(Layer.provide(answeringSpaHttpClient(answer)))),
    Effect.runPromise,
  );

describe("AcceptInvitation の body", () => {
  test("session が無いと、受諾を送らず Unauthorized を返す", async () => {
    signedInAs(null);
    let accepted = false;
    const message = await acceptedWith(() => {
      accepted = true;
      return Response.json({ ok: true, company_id: "company-1" });
    });
    expect(message).toEqual(
      AcceptInvitationPageMessage.FailedAcceptInvitation({ failure: "Unauthorized" }),
    );
    expect(accepted).toBe(false);
  });

  test("session があって API が成功を返すと、成功を返す", async () => {
    signedInAs(SIGNED_IN);
    expect(await acceptedWith(() => Response.json({ ok: true, company_id: "company-1" }))).toEqual(
      AcceptInvitationPageMessage.SucceededAcceptInvitation(),
    );
  });

  test.each([
    ["EmailMismatch", 403],
    ["ExpiredOrUsed", 410],
    ["NotFound", 404],
  ] as const)("API が宣言した失敗 %s を返すと、その失敗を返す", async (failure, status) => {
    signedInAs(SIGNED_IN);
    expect(await acceptedWith(() => Response.json({ _tag: failure }, { status }))).toEqual(
      AcceptInvitationPageMessage.FailedAcceptInvitation({ failure }),
    );
  });

  test("API が 500 を返すと、Unexpected を返す", async () => {
    signedInAs(SIGNED_IN);
    expect(await acceptedWith(() => new Response(null, { status: 500 }))).toEqual(
      AcceptInvitationPageMessage.FailedAcceptInvitation({ failure: "Unexpected" }),
    );
  });
});
