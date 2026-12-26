import { Record, Schema } from "effect";
import { CompanyNameSchema } from "../src/company/company-contract";
import { getTrustedOrigins } from "../src/env";
import { RoleSchema } from "../src/membership/membership-contract";
import type { FlagAudience, FlagOf, FlagRegistry } from "../src/feature-flag-contract";

const TrustedReturnTo = Schema.String.check(
  Schema.makeFilter(
    (returnTo) => URL.canParse(returnTo) && getTrustedOrigins().includes(new URL(returnTo).origin),
    { expected: "a URL on a trusted origin" },
  ),
);

export const SignedInUserRequest = Schema.Struct({
  name: Schema.optional(CompanyNameSchema),
  companies: Schema.Array(
    Schema.Union([
      Schema.Struct({
        name: Schema.optional(CompanyNameSchema),
        role: RoleSchema,
        companyId: Schema.optionalKey(Schema.Never),
      }),
      Schema.Struct({
        companyId: Schema.String,
        role: RoleSchema,
        name: Schema.optionalKey(Schema.Never),
      }),
    ]),
  ).check(
    Schema.makeFilter(
      (companies) => {
        const existing = companies.flatMap((company) =>
          company.companyId === undefined ? [] : [company.companyId],
        );
        return new Set(existing).size === existing.length;
      },
      { expected: "each existing company at most once" },
    ),
  ),
  returnTo: TrustedReturnTo,
});

export const LoginLinkRequest = Schema.Struct({
  email: Schema.String,
  returnTo: TrustedReturnTo,
});

export const SentLinkRequest = Schema.Struct({ email: Schema.String });

const SECONDS_PER_YEAR = 365 * 24 * 60 * 60;

export const SessionAgeRequest = Schema.Struct({
  issuedSecondsAgo: Schema.Int.check(
    Schema.isGreaterThan(0),
    Schema.isLessThanOrEqualTo(SECONDS_PER_YEAR),
  ),
});

export const featureFlagSwitchRequestOf = <R extends FlagRegistry>(registry: R) => {
  const flag = Schema.Literals(Record.keys(registry as Record<FlagOf<R>, FlagAudience>));
  return Schema.Union([
    Schema.Struct({ flag, state: Schema.Literal("on") }),
    Schema.Struct({ flag, state: Schema.Literal("off") }),
    Schema.Struct({
      flag,
      state: Schema.Literal("onlyFor"),
      companyIds: Schema.Array(Schema.String),
    }),
  ]);
};

export const SetCurrentCompanyRequest = Schema.Struct({
  userId: Schema.String,
  companyId: Schema.String,
});

export const FeatureFlagEvaluationQuery = Schema.Struct({
  companyId: Schema.optional(Schema.String),
});

export const FeatureFlagResetRequest = Schema.Struct({});
