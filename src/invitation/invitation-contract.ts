import { Schema, SchemaTransformation } from "effect";
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import { Authenticated } from "../account/actor-contract";
import { EmailMismatch, ExpiredOrUsed } from "./errors";
import { Forbidden, NotFound, RateLimited } from "../failures";
import { RoleSchema } from "../membership/membership-contract";
import { CompanyParams, IsoDateTime, Ok, PathId, WireStruct } from "../spa-contract-schemas";
import { InvitationToken, RedirectTarget } from "../sign-in-params";
import { NotFoundOrNotPending } from "./errors";

const PendingInvitation = WireStruct({
  id: Schema.String,
  email: Schema.String,
  role: RoleSchema,
  expiresAt: IsoDateTime,
  createdAt: IsoDateTime,
});

const INVITABLE_EMAIL =
  /^(?:[A-Za-z0-9_'+-]+\.)*[A-Za-z0-9_'+-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/;

const InvitableEmailText = Schema.String.check(
  Schema.isMaxLength(320),
  Schema.isPattern(INVITABLE_EMAIL),
);

export const InvitableEmail = InvitableEmailText.pipe(Schema.brand("InvitableEmail"));

export class InvitationGroup extends HttpApiGroup.make("invitation")
  .add(
    HttpApiEndpoint.get("pending", "/api/account/companies/:companyId/invitations", {
      params: CompanyParams,
      success: Schema.Struct({ invitations: Schema.Array(PendingInvitation) }),
      error: Forbidden,
    }),
    HttpApiEndpoint.post("create", "/api/account/companies/:companyId/invitations", {
      params: CompanyParams,
      payload: WireStruct({
        email: InvitableEmailText.pipe(
          Schema.decodeTo(InvitableEmail, SchemaTransformation.toLowerCase()),
        ),
        role: RoleSchema,
        redirectTarget: Schema.optional(RedirectTarget),
      }),
      success: Schema.Struct({
        invitation: WireStruct({
          id: Schema.String,
          email: Schema.String,
          role: RoleSchema,
          expiresAt: IsoDateTime,
        }),
        reused: Schema.Boolean,
      }),
      error: [Forbidden, RateLimited],
    }),
    HttpApiEndpoint.post(
      "revoke",
      "/api/account/companies/:companyId/invitations/:invitationId/revoke",
      {
        params: { ...CompanyParams, invitationId: PathId },
        success: Ok,
        error: [Forbidden, NotFoundOrNotPending],
      },
    ),
    HttpApiEndpoint.post("accept", "/api/account/accept-invitation", {
      payload: WireStruct({
        invitationToken: InvitationToken,
      }),
      success: WireStruct({
        ...Ok.fields,
        companyId: Schema.String,
        reused: Schema.optional(Schema.Literal(true)),
      }),
      error: [NotFound, EmailMismatch, ExpiredOrUsed],
    }),
  )
  .middleware(Authenticated) {}
