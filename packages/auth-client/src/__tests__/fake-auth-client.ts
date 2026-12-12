import { create, type MessageInitShape } from "@bufbuild/protobuf";
import {
  type GetSessionOkSchema,
  GetSessionResponseSchema,
  type Result,
} from "../gen/auth/v1/auth_pb";
import type { createAuthClient } from "../server";

type AuthClient = ReturnType<typeof createAuthClient>;
type AuthServiceRpcs = AuthClient["authService"];

const unusedRpc = () => Promise.reject(new Error("unused rpc"));

export const fakeAuthClient = (rpcs: Partial<AuthServiceRpcs>): AuthClient => ({
  authService: {
    getSession: unusedRpc,
    verifySession: unusedRpc,
    listCurrentCompanyMembers: unusedRpc,
    ...rpcs,
  },
  userService: { findUserByEmail: unusedRpc },
  companyService: { checkMemberships: unusedRpc },
});

export const UNKNOWN_ROLE: number = 99;

export const okGetSessionResponse = (value: MessageInitShape<typeof GetSessionOkSchema>) =>
  create(GetSessionResponseSchema, { outcome: { case: "ok", value } });

export const errorGetSessionResponse = (reason: Result) =>
  create(GetSessionResponseSchema, { outcome: { case: "error", value: { reason } } });

export const fetchStub = (impl: (input: RequestInfo | URL) => Promise<Response>): typeof fetch =>
  Object.assign(impl, { preconnect: globalThis.fetch.preconnect });
