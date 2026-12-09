import { Schema } from "effect";
import { HttpApi, HttpApiEndpoint, HttpApiGroup } from "effect/http-api";

export const Role = Schema.Literals(["OWNER", "ADMIN", "MEMBER"]);

export const COMPANY_ID_PATTERN = /^cmp_[A-Za-z0-9_-]{24}$/;

export const CompanyId = Schema.String.check(Schema.isPattern(COMPANY_ID_PATTERN)).pipe(
  Schema.brand("CompanyId"),
);

export class NotSignedIn extends Schema.TaggedError<NotSignedIn>()(
  "NotSignedIn",
  {},
  { httpApiStatus: 401 },
) {}

const Member = Schema.Struct({
  userId: Schema.String,
  name: Schema.String,
  email: Schema.String,
  role: Role,
});

export const Session = Schema.Struct({
  user: Schema.Struct({ id: Schema.String, name: Schema.String, email: Schema.String }),
  currentCompany: Schema.NullOr(Schema.Struct({ companyId: CompanyId, role: Role })),
  members: Schema.Array(Member),
  justSignedUp: Schema.Boolean,
});

export const MembershipAnswer = Schema.Union([
  Schema.TaggedStruct("Active", { memberUserIds: Schema.Array(Schema.String) }),
  Schema.TaggedStruct("Deleted", {}),
  Schema.TaggedStruct("NotFound", {}),
]);

export class ConsumerGroup extends HttpApiGroup.make("consumer").add(
  HttpApiEndpoint.get("session", "/consumer-api/session", {
    headers: { cookie: Schema.optional(Schema.String) },
    success: Session,
    error: NotSignedIn,
  }),
  HttpApiEndpoint.post("checkMemberships", "/consumer-api/check-memberships", {
    payload: Schema.Struct({ companyId: CompanyId, userIds: Schema.Array(Schema.String) }),
    success: MembershipAnswer,
  }),
) {}

export class ConsumerApi extends HttpApi.make("consumer-api").add(ConsumerGroup) {}
