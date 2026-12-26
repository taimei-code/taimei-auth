import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import { LastOwner } from "../membership/errors";
import { Forbidden, NotFound } from "../failures";
import { OrgCodeSchema } from "../company/company-contract";
import { RoleSchema } from "../membership/membership-contract";
import { Id, IsoDateTime, Ok, WireStruct } from "../spa-contract-schemas";
import { Authenticated } from "./actor-contract";

const CompanyState = WireStruct({
  currentCompanyId: Schema.NullOr(Schema.String),
  memberships: Schema.Array(
    WireStruct({
      id: Schema.String,
      companyId: Schema.String,
      companyName: Schema.String,
      companyOrgCode: OrgCodeSchema,
      role: RoleSchema,
      joinedAt: IsoDateTime,
    }),
  ),
});

const AvatarUploadTokenRequest = Schema.Struct({
  type: Schema.Literal("blob.generate-client-token"),
  payload: Schema.Struct({
    pathname: Schema.String,
    clientPayload: Schema.optional(Schema.NullOr(Schema.String)),
    multipart: Schema.optional(Schema.Boolean),
  }),
});

export class AccountGroup extends HttpApiGroup.make("account")
  .add(
    HttpApiEndpoint.get("memberships", "/api/account/memberships", { success: CompanyState }),
    HttpApiEndpoint.post("switchCompany", "/api/account/current-company", {
      payload: WireStruct({ companyId: Id }),
      success: WireStruct({ ...Ok.fields, companyId: Schema.String }),
      error: Forbidden,
    }),
    HttpApiEndpoint.post("deleteAccount", "/api/account/delete", {
      success: Ok,
      error: [LastOwner, NotFound],
    }),
    HttpApiEndpoint.post("avatarUploadToken", "/api/account/avatar/upload-token", {
      payload: AvatarUploadTokenRequest,
      success: Schema.Struct({
        type: Schema.Literal("blob.generate-client-token"),
        clientToken: Schema.String,
      }),
    }),
  )
  .middleware(Authenticated) {}
