import type { CurrentCompany, MemberRow, Role } from "@/db/repositories/membership";
import type { UserRow } from "@/db/repositories/user";
import type { Session } from "../auth";
import type { MembershipAnswer } from "@taimei-code/auth-client/consumer-api";
import type { MessageInitShape } from "@bufbuild/protobuf";
import {
  type CheckMembershipsResponseSchema,
  CompanyActivationStatus,
  Role as ProtoRole,
} from "../gen/auth/v1/auth_pb";

export const toProtoRole = (role: Role): ProtoRole => ProtoRole[role];

export function toProtoMembershipAnswer(
  answer: MembershipAnswer,
): MessageInitShape<typeof CheckMembershipsResponseSchema> {
  switch (answer._tag) {
    case "Active":
      return {
        companyActive: true,
        companyActivationStatus: CompanyActivationStatus.ACTIVE,
        memberUserIds: [...answer.memberUserIds],
      };
    case "Deleted":
      return {
        companyActive: false,
        companyActivationStatus: CompanyActivationStatus.DELETED,
        memberUserIds: [],
      };
    case "NotFound":
      return {
        companyActive: false,
        companyActivationStatus: CompanyActivationStatus.NOT_FOUND,
        memberUserIds: [],
      };
  }
}

export function toProtoCompanyMember(row: MemberRow) {
  return {
    userId: row.userId,
    name: row.userName,
    email: row.userEmail,
    role: toProtoRole(row.role),
  };
}

export function toProtoUser(
  userRow: Omit<UserRow, "lastUsedCompanyId">,
  current: CurrentCompany | undefined,
) {
  return {
    id: userRow.id,
    name: userRow.name,
    email: userRow.email,
    emailVerified: userRow.emailVerified,
    image: userRow.image ?? undefined,
    createdAt: userRow.createdAt.toISOString(),
    updatedAt: userRow.updatedAt.toISOString(),
    revision: userRow.revision,
    defaultCompanyId: current?.companyId,
  };
}

type SessionRowLike = Pick<Session["session"], "id" | "expiresAt">;

export function toProtoSession(sessionRow: SessionRowLike) {
  return {
    id: sessionRow.id,
    expiresAt: sessionRow.expiresAt.toISOString(),
    sessionKind: "user",
  };
}
