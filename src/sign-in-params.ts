import { Schema, SchemaTransformation } from "effect";
import { SERVICE_NAMES, type ServiceName } from "./services";
import { validateRedirectUrl } from "./url-allowlist";

const ServiceNameSchema = Schema.Literals(SERVICE_NAMES);
const BoundedUrl = Schema.String.check(Schema.isBetweenLength(1, 2048));
export const InvitationToken = Schema.String.check(Schema.isBetweenLength(1, 256));

const isRedirectUrlAllowed = (data: { service_name: ServiceName; redirect_url: string }) =>
  validateRedirectUrl(data.redirect_url, data.service_name);
const REDIRECT_URL_IN_ALLOWLIST = { expected: "redirect_url in allowlist" };
const redirectUrlInAllowlist = Schema.makeFilter(isRedirectUrlAllowed, REDIRECT_URL_IN_ALLOWLIST);

export const SignInParams = Schema.Struct({
  service_name: ServiceNameSchema,
  redirect_url: BoundedUrl,
  sign_up_url: Schema.optional(BoundedUrl),
  invitation_token: Schema.optional(InvitationToken),
}).check(
  redirectUrlInAllowlist,
  Schema.makeFilter(
    (data) =>
      data.sign_up_url === undefined || validateRedirectUrl(data.sign_up_url, data.service_name),
    { expected: "sign_up_url in allowlist" },
  ),
);

export const RedirectTarget = Schema.Struct({
  service_name: ServiceNameSchema,
  redirect_url: BoundedUrl,
}).check(redirectUrlInAllowlist);

export type RedirectTarget = typeof RedirectTarget.Type;

const OptionalSignUpUrl = Schema.optional(BoundedUrl);

export const SignInPurpose = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("Ordinary"),
    target: RedirectTarget,
    sign_up_url: OptionalSignUpUrl,
  }),
  Schema.Struct({
    type: Schema.Literal("AcceptingInvitation"),
    target: RedirectTarget,
    sign_up_url: OptionalSignUpUrl,
    invitation_token: InvitationToken,
  }),
]);

export type SignInPurpose = typeof SignInPurpose.Type;

export const purposeOf = (params: typeof SignInParams.Type): SignInPurpose => {
  const target = { service_name: params.service_name, redirect_url: params.redirect_url };
  const signUp = params.sign_up_url === undefined ? {} : { sign_up_url: params.sign_up_url };
  return params.invitation_token === undefined
    ? { type: "Ordinary", target, ...signUp }
    : { type: "AcceptingInvitation", target, ...signUp, invitation_token: params.invitation_token };
};

const paramsOf = (purpose: SignInPurpose): typeof SignInParams.Type => ({
  ...purpose.target,
  ...(purpose.sign_up_url === undefined ? {} : { sign_up_url: purpose.sign_up_url }),
  ...(purpose.type === "AcceptingInvitation" ? { invitation_token: purpose.invitation_token } : {}),
});

export const SignInSearch = SignInParams.pipe(
  Schema.decodeTo(
    Schema.Struct({ purpose: SignInPurpose }),
    SchemaTransformation.transform({
      decode: (params: typeof SignInParams.Type) => ({ purpose: purposeOf(params) }),
      encode: ({ purpose }: { purpose: SignInPurpose }) => paramsOf(purpose),
    }),
  ),
);

export const REAUTHENTICATION_SERVICE = "accounts" satisfies ServiceName;

export const reauthenticationPurposeOf = (redirectUrl: string): SignInPurpose => ({
  type: "Ordinary",
  target: { service_name: REAUTHENTICATION_SERVICE, redirect_url: redirectUrl },
});

export const ReauthenticationSearch = Schema.Struct({ redirect_url: BoundedUrl }).check(
  Schema.makeFilter(
    ({ redirect_url }) =>
      isRedirectUrlAllowed({ service_name: REAUTHENTICATION_SERVICE, redirect_url }),
    REDIRECT_URL_IN_ALLOWLIST,
  ),
);

export const INVALID_REDIRECT_URL_PAGE = "/auth/error?reason=invalid_redirect_url";
