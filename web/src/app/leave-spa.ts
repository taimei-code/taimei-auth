import { ACCOUNT_HOME_PATH } from "@core/account-paths";

const documentsBeingLeft = new WeakSet<Location>();

export const leaveSpaTo = (url: string) => {
  if (documentsBeingLeft.has(window.location)) {
    return;
  }
  documentsBeingLeft.add(window.location);
  window.location.replace(url);
};

export const loadDocument = (href: string) => window.location.assign(href);

type AccountsServicePath = "/auth/" | "/auth" | "/auth/signup/company" | "/auth/reauthenticate";

const accountsSearchFrom = (
  origin: string,
  returnToHref: string,
): Readonly<{ service_name: "accounts"; redirect_url: string }> => ({
  service_name: "accounts",
  redirect_url: `${origin}${returnToHref}`,
});

export const accountSignInSearchFrom = (origin: string) =>
  accountsSearchFrom(origin, ACCOUNT_HOME_PATH);

const accountsServiceUrlFrom = (
  origin: string,
  path: AccountsServicePath,
  returnToHref: string,
) => {
  const { service_name, redirect_url } = accountsSearchFrom(origin, returnToHref);
  return `${path}?service_name=${service_name}&redirect_url=${encodeURIComponent(redirect_url)}`;
};

const accountsServiceUrl = (path: AccountsServicePath, returnToHref: string) =>
  accountsServiceUrlFrom(window.location.origin, path, returnToHref);

export const accountSignInUrlFrom = (origin: string) =>
  accountsServiceUrlFrom(origin, "/auth", ACCOUNT_HOME_PATH);

export const signInUrlAfterSignOut = () => accountSignInUrlFrom(window.location.origin);

export const leaveSpaAfterAccountDeleted = () => leaveSpaTo(signInUrlAfterSignOut());

const signInUrlReturningTo = (returnToHref: string) => accountsServiceUrl("/auth/", returnToHref);

export const companySignupUrlReturningTo = (returnToHref: string) =>
  accountsServiceUrl("/auth/signup/company", returnToHref);

const currentHref = () => {
  const { pathname, search, hash } = window.location;
  return `${pathname}${search}${hash}`;
};

export const leaveSpaToSignIn = () => leaveSpaTo(signInUrlReturningTo(currentHref()));

export const leaveSpaToReauthentication = () =>
  leaveSpaTo(accountsServiceUrl("/auth/reauthenticate", currentHref()));

export const leaveSpaToCompanySignup = () => leaveSpaTo(companySignupUrlReturningTo(currentHref()));
