import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import { Authenticated } from "../account/actor-contract";
import { LastOwner } from "../membership/errors";
import { Forbidden, NotFound } from "../failures";
import { ORG_CODES } from "../../db/enums";
import { RoleSchema } from "../membership/membership-contract";
import {
  AccountDeleted,
  CompanyParams,
  IsoDateTime,
  WireStruct,
  withoutNul,
} from "../spa-contract-schemas";
import { AlreadyExists } from "./errors";

export const OrgCodeSchema = Schema.Literals(ORG_CODES);

export const CompanyNameSchema = Schema.Trim.check(Schema.isBetweenLength(1, 100), withoutNul);

const CompanyInput = WireStruct({
  name: CompanyNameSchema,
  orgCode: OrgCodeSchema,
});

const CompanyFields = {
  id: Schema.String,
  name: Schema.String,
  orgCode: OrgCodeSchema,
  activationStatus: Schema.String,
};

const CreatedCompany = Schema.Struct({
  company: WireStruct({ ...CompanyFields, createdAt: IsoDateTime }),
  membership: WireStruct({
    id: Schema.String,
    role: RoleSchema,
    companyId: Schema.String,
    joinedAt: IsoDateTime,
  }),
});

export class CompanyGroup extends HttpApiGroup.make("company")
  .add(
    HttpApiEndpoint.post("create", "/api/account/companies", {
      payload: CompanyInput,
      success: CreatedCompany,
      error: AlreadyExists,
    }),
    HttpApiEndpoint.post("add", "/api/account/companies/add", {
      payload: CompanyInput,
      success: CreatedCompany,
    }),
    HttpApiEndpoint.post("update", "/api/account/companies/:companyId", {
      params: CompanyParams,
      payload: CompanyInput,
      success: Schema.Struct({ company: WireStruct(CompanyFields) }),
      error: [Forbidden, NotFound],
    }),
    HttpApiEndpoint.post("delete", "/api/account/companies/:companyId/delete", {
      params: CompanyParams,
      success: AccountDeleted,
      error: [Forbidden, LastOwner],
    }),
  )
  .middleware(Authenticated) {}
