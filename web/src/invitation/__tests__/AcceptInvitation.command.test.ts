import { describe, expect, test } from "bun:test";
import { Effect, Layer } from "effect";

import { runScoped } from "../../shared/__tests__/effect-ui-runners";
import {
  answeringFetchWith,
  answeringSpaHttpClient,
} from "../../shared/__tests__/replying-spa-http-client";
import { AcceptInvitation, AcceptInvitationPageMessage } from "../pages/AcceptInvitation";

const SIGNED_IN = { session: { id: "session-1" }, user: { id: "user-1" } };

const acceptedAs = (session: unknown, answer: () => Response) =>
  runScoped(
    answeringFetchWith(async () => Response.json(session)).pipe(
      Effect.andThen(AcceptInvitation.make({ invitationToken: "token" }).effect),
      Effect.provide(AcceptInvitation.layer.pipe(Layer.provide(answeringSpaHttpClient(answer)))),
    ),
  );

describe("AcceptInvitation の body", () => {
  test("session が無いと、受諾を送らず Unauthorized を返す", async () => {
    let accepted = false;
    const message = await acceptedAs(null, () => {
      accepted = true;
      return Response.json({ ok: true, company_id: "company-1" });
    });
    expect(message).toEqual(
      AcceptInvitationPageMessage.FailedAcceptInvitation({ failure: "Unauthorized" }),
    );
    expect(accepted).toBe(false);
  });

  test("session があって API が成功を返すと、成功を返す", async () => {
    expect(
      await acceptedAs(SIGNED_IN, () => Response.json({ ok: true, company_id: "company-1" })),
    ).toEqual(AcceptInvitationPageMessage.SucceededAcceptInvitation());
  });

  test.each([
    ["EmailMismatch", 403],
    ["ExpiredOrUsed", 410],
    ["NotFound", 404],
  ] as const)("API が宣言した失敗 %s を返すと、その失敗を返す", async (failure, status) => {
    expect(await acceptedAs(SIGNED_IN, () => Response.json({ _tag: failure }, { status }))).toEqual(
      AcceptInvitationPageMessage.FailedAcceptInvitation({ failure }),
    );
  });

  test("API が 500 を返すと、Unexpected を返す", async () => {
    expect(await acceptedAs(SIGNED_IN, () => new Response(null, { status: 500 }))).toEqual(
      AcceptInvitationPageMessage.FailedAcceptInvitation({ failure: "Unexpected" }),
    );
  });
});
