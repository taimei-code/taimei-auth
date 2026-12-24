import { Effect } from "effect";
import { HtmlLocator } from "effect/ui/html/testing";

import type { Member } from "@core/membership/membership-contract";

import { answeringFetchWith } from "./replying-spa-http-client";

export const SELF_USER_ID = "user-self";

export const OPEN_TRANSFER = HtmlLocator.role("button", { name: "オーナーを委譲" });
export const TRANSFER = HtmlLocator.role("button", { name: "委譲" });

export const memberOnWire = (userId: string, userName: string, role: Member["role"]): Member => ({
  membership_id: `membership-${userId}`,
  user_id: userId,
  user_name: userName,
  user_email: `${userId}@example.com`,
  role,
  joined_at: "2026-01-01T00:00:00.000Z",
});

export const membersOnWire = (
  ...mates: ReadonlyArray<readonly [userId: string, name: string]>
) => ({
  members: [
    memberOnWire(SELF_USER_ID, "自分", "OWNER"),
    ...mates.map(([userId, name]) => memberOnWire(userId, name, "MEMBER")),
  ],
});

export const removedMember = (accountDeleted = false) =>
  Response.json({ ok: true, account_deleted: accountDeleted });

export const whileSignedIn = <A, E, R>(body: Effect.Effect<A, E, R>) =>
  answeringFetchWith(async () =>
    Response.json({
      session: { id: "session-1", token: "session-token" },
      user: { id: SELF_USER_ID, name: "山田", email: "yamada@example.com", image: null },
    }),
  ).pipe(Effect.andThen(body));
