import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import { Authenticated } from "../account/actor-contract";
import { LastOwner } from "./errors";
import { AlreadyOwner } from "./errors";
import { Forbidden, InvalidArgument, NotFound } from "../failures";
import { ROLES } from "../../db/enums";
import {
  AccountDeleted,
  CompanyParams,
  Id,
  IsoDateTime,
  Ok,
  PathId,
  WireStruct,
} from "../spa-contract-schemas";

export const RoleSchema = Schema.Literals(ROLES);

const Member = WireStruct({
  membershipId: Schema.String,
  userId: Schema.String,
  userName: Schema.String,
  userEmail: Schema.String,
  role: RoleSchema,
  joinedAt: IsoDateTime,
});

export type Member = typeof Member.Type;

const target = { ...CompanyParams, targetUserId: PathId };

export class MembershipGroup extends HttpApiGroup.make("membership")
  .add(
    HttpApiEndpoint.get("list", "/api/account/companies/:companyId/members", {
      params: CompanyParams,
      success: Schema.Struct({ members: Schema.Array(Member) }),
      error: Forbidden,
    }),
    HttpApiEndpoint.post(
      "changeRole",
      "/api/account/companies/:companyId/members/:targetUserId/role",
      {
        params: target,
        payload: Schema.Struct({ role: RoleSchema }),
        success: Ok,
        error: [Forbidden, NotFound, LastOwner],
      },
    ),
    HttpApiEndpoint.post(
      "remove",
      "/api/account/companies/:companyId/members/:targetUserId/remove",
      {
        params: target,
        success: AccountDeleted,
        error: [Forbidden, NotFound, LastOwner],
      },
    ),
    HttpApiEndpoint.post(
      "transferOwnership",
      "/api/account/companies/:companyId/transfer-ownership",
      {
        params: CompanyParams,
        payload: WireStruct({ toUserId: Id }),
        success: Ok,
        error: [Forbidden, NotFound, InvalidArgument, AlreadyOwner, LastOwner],
      },
    ),
  )
  .middleware(Authenticated) {}
