import { create, type MessageInitShape } from "@bufbuild/protobuf";
import type { ConnectRouter, ServiceImpl } from "@connectrpc/connect";
import { buildSessionCookieHeader } from "@taimei-code/auth-client";
import { Effect } from "effect";
import type { CurrentCompany } from "@/db/repositories/membership";
import type { UserRow } from "@/db/repositories/user";
import type { Session } from "../auth";
import {
  AuthService,
  GetSessionOkSchema,
  GetSessionResponseSchema,
  ListCurrentCompanyMembersOkSchema,
  ListCurrentCompanyMembersResponseSchema,
  Result,
  SessionSchema,
  UserSchema,
  VerifySessionErrorSchema,
  VerifySessionOkSchema,
  VerifySessionResponseSchema,
} from "../gen/auth/v1/auth_pb";
import { currentCompanyMembersOf, currentCompanyOf } from "../membership/current-company";
import type { SentryHandlerTag } from "../sentry";
import { verifiedSessionOf } from "../session-check";
import { toProtoCompanyMember, toProtoRole, toProtoSession, toProtoUser } from "./mappers";
import { runRpc } from "./run-rpc";

const verifySessionError = (reason: Result) =>
  create(VerifySessionResponseSchema, {
    outcome: {
      case: "error",
      value: create(VerifySessionErrorSchema, { reason }),
    },
  });

const verifySessionUser = (sessionToken: string, handler: SentryHandlerTag) =>
  verifiedSessionOf(new Headers({ cookie: buildSessionCookieHeader(sessionToken) }), handler).pipe(
    Effect.map((check) =>
      check._tag === "Verified" ? check : { _tag: check._tag, reason: Result[check.reason] },
    ),
  );

const sessionSeenByConsumer = (
  user: UserRow,
  session: Session["session"],
  current: CurrentCompany | undefined,
) => ({
  user: create(UserSchema, toProtoUser(user, current)),
  session: create(SessionSchema, toProtoSession(session)),
  currentRole: current ? toProtoRole(current.role) : undefined,
});

export const verifySessionProgram = Effect.fnUntraced(function* (req: { sessionToken: string }) {
  const check = yield* verifySessionUser(req.sessionToken, "verifySession");
  if (check._tag === "Rejected") {
    return verifySessionError(check.reason);
  }
  const { user, session } = check;

  const current = yield* currentCompanyOf(user);

  return create(VerifySessionResponseSchema, {
    outcome: {
      case: "ok",
      value: create(VerifySessionOkSchema, sessionSeenByConsumer(user, session, current)),
    },
  });
});

const listMembersError = (reason: Result) =>
  create(ListCurrentCompanyMembersResponseSchema, {
    outcome: { case: "error", value: create(VerifySessionErrorSchema, { reason }) },
  });

const listMembersOk = (value: MessageInitShape<typeof ListCurrentCompanyMembersOkSchema>) =>
  create(ListCurrentCompanyMembersResponseSchema, {
    outcome: { case: "ok", value: create(ListCurrentCompanyMembersOkSchema, value) },
  });

export const listCurrentCompanyMembersProgram = Effect.fnUntraced(function* (req: {
  sessionToken: string;
}) {
  const check = yield* verifySessionUser(req.sessionToken, "listCurrentCompanyMembers");
  if (check._tag === "Rejected") {
    return listMembersError(check.reason);
  }

  const seen = yield* currentCompanyMembersOf(check.user);
  return listMembersOk(
    seen
      ? { companyId: seen.current.companyId, members: seen.members.map(toProtoCompanyMember) }
      : {},
  );
});

const getSessionError = (reason: Result) =>
  create(GetSessionResponseSchema, {
    outcome: { case: "error", value: create(VerifySessionErrorSchema, { reason }) },
  });

export const getSessionProgram = Effect.fnUntraced(function* (req: { sessionToken: string }) {
  const check = yield* verifySessionUser(req.sessionToken, "getSession");
  if (check._tag === "Rejected") {
    return getSessionError(check.reason);
  }
  const { user, session } = check;
  const seen = yield* currentCompanyMembersOf(user);

  return create(GetSessionResponseSchema, {
    outcome: {
      case: "ok",
      value: create(GetSessionOkSchema, {
        ...sessionSeenByConsumer(user, session, seen?.current),
        members: seen ? seen.members.map(toProtoCompanyMember) : [],
      }),
    },
  });
});

export function registerAuthService(router: ConnectRouter) {
  router.service(AuthService, {
    verifySession: (req) => runRpc(verifySessionProgram(req)),
    listCurrentCompanyMembers: (req) => runRpc(listCurrentCompanyMembersProgram(req)),
    getSession: (req) => runRpc(getSessionProgram(req)),
  } satisfies ServiceImpl<typeof AuthService>);
}
