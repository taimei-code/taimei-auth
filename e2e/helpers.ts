import { base32 } from "@better-auth/utils/base32";
import { createOTP } from "@better-auth/utils/otp";
import { type APIRequestContext, test as base, expect, type Page } from "@playwright/test";
import {
  createTestingClient,
  type SignedInUser,
  type SignedInUserRequest,
  TESTING_PATH,
} from "@taimei-code/auth-client-non-production";
import { randomBytes, randomUUID } from "node:crypto";
import type { FlagOf } from "../src/feature-flag-contract";
import type { FEATURE_FLAG_REGISTRY } from "../src/feature-flag-registry";
import { TOTP_DIGITS, TOTP_PERIOD_SECONDS } from "../src/mfa/totp/totp-parameters";
import { SIGN_IN_LANDING_PATH } from "../web/src/shared/landing-paths";
import { totpStepAt, waitBeforeTotpCodeMs } from "./totp-step";

export const BASE_URL = String(process.env.AUTH_BASE_URL);

type CompanyRequest = SignedInUserRequest["companies"][number];

const COMPANY = "e2e-co";

export const newUser = ({
  name = "E2E User",
  companies = [{ name: COMPANY, role: "OWNER" }],
  returnTo = `${BASE_URL}/account`,
}: Partial<SignedInUserRequest> = {}): Promise<SignedInUser> =>
  createTestingClient(BASE_URL).createSignedInUser({ name, companies, returnTo });

export const signInNewUser = async (
  page: Page,
  request: Partial<SignedInUserRequest> = {},
): Promise<SignedInUser> => {
  const user = await newUser(request);
  await page.goto(user.loginUrl);
  return user;
};

export const addColleague = (
  companyId: string,
  { name, role }: { name: string; role: CompanyRequest["role"] },
): Promise<SignedInUser> => newUser({ name, companies: [{ companyId, role }] });

const SWITCH_COMPANIES = { a: "e2e-co-switch-a", b: "e2e-co-switch-b" };

export const signInOwnerOfTwoCompanies = async (page: Page) => {
  const user = await newUser({
    name: "E2E Switch",
    companies: [
      { name: SWITCH_COMPANIES.a, role: "OWNER" },
      { name: SWITCH_COMPANIES.b, role: "OWNER" },
    ],
  });
  const [companyA, companyB] = user.companyIds;
  if (companyA === undefined || companyB === undefined) throw new Error("事業所が 2 つ無い");
  const mateA = await addColleague(companyA, { name: "E2E SwitchAMate", role: "MEMBER" });
  const mateB = await addColleague(companyB, { name: "E2E SwitchBMate", role: "MEMBER" });
  await page.goto(user.loginUrl);
  return { user, mateA, mateB };
};

export const discardSession = async (page: Page): Promise<void> => {
  await page.goto("about:blank");
  await page.context().clearCookies();
};

export const expireSessionUnderOpenPage = (page: Page): Promise<void> =>
  page.context().clearCookies();

export const newEmail = (label: string): string => `e2e-${label}-${randomUUID()}@example.com`;

export const addVirtualAuthenticator = async (
  page: Page,
  { userVerified = true }: { userVerified?: boolean } = {},
): Promise<{
  verifyUser: () => Promise<unknown>;
  storedCount: () => Promise<number>;
}> => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: userVerified,
      automaticPresenceSimulation: true,
    },
  });
  return {
    verifyUser: () =>
      cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified: true }),
    storedCount: async () =>
      (await cdp.send("WebAuthn.getCredentials", { authenticatorId })).credentials.length,
  };
};

type FeatureFlag = FlagOf<typeof FEATURE_FLAG_REGISTRY>;

const FEATURE_FLAGS_PATH = `${TESTING_PATH}/feature-flags`;

const featureFlagSwitchesOf = (request: APIRequestContext) => {
  const send = async (data: { flag: string; state: string; companyIds?: readonly string[] }) => {
    const response = await request.post(FEATURE_FLAGS_PATH, { data });
    expect(response.status()).toBe(200);
  };
  return {
    on: (flag: FeatureFlag) => send({ flag, state: "on" }),
    off: (flag: FeatureFlag) => send({ flag, state: "off" }),
    onlyFor: (flag: FeatureFlag, companyIds: readonly string[]) =>
      send({ flag, state: "onlyFor", companyIds }),
  };
};

export type FeatureFlagSwitches = ReturnType<typeof featureFlagSwitchesOf>;

const uniqueClientIp = (): string => `10.${[...randomBytes(3)].join(".")}`;

export const test = base.extend<{ featureFlags: FeatureFlagSwitches }>({
  extraHTTPHeaders: async ({ extraHTTPHeaders }, use) => {
    await use({ ...extraHTTPHeaders, "cf-connecting-ip": uniqueClientIp() });
  },
  featureFlags: async ({ request }, use) => {
    await use(featureFlagSwitchesOf(request));
    expect((await request.post(`${FEATURE_FLAGS_PATH}/reset`, { data: {} })).status()).toBe(200);
  },
});

export const mfaRow = (page: Page) =>
  page.getByRole("main").getByRole("listitem").filter({ hasText: "多要素認証 (MFA)" });

const securityRows = (page: Page) => page.getByRole("main").getByRole("listitem");

export const passkeyRow = (page: Page) =>
  securityRows(page).filter({ hasText: "指紋・顔認証・PIN でログインできます" });

export const passkeyItems = (page: Page) => passkeyRow(page).getByRole("listitem");

export const passkeyTitle = (page: Page) =>
  passkeyRow(page).getByRole("heading", { name: "パスキー", exact: true });

export const registerPasskeyButton = (page: Page) =>
  passkeyRow(page).getByRole("button", { name: "登録する" });

export const passkeySignInButton = (page: Page) =>
  page.getByRole("button", { name: "パスキーでログイン" });

export const ACCOUNT_SESSIONS_URL = `${BASE_URL}/account/sessions`;

export const accountsSignInUrl = (path: "/auth/" | "/auth/signup" = "/auth/") => {
  const url = new URL(path, BASE_URL);
  url.searchParams.set("service_name", "accounts");
  url.searchParams.set("redirect_url", ACCOUNT_SESSIONS_URL);
  return url.toString();
};

export const openSecurity = async (page: Page) => {
  const user = await signInNewUser(page);
  await page.goto("/account/security");
  await expect(passkeyRow(page)).toBeVisible();
  return user;
};

export const companySwitcher = (page: Page) =>
  page.getByRole("combobox", { name: "事業所を切り替え" });

export const noticeText = (page: Page, text: string) =>
  page.getByRole("paragraph").filter({ hasText: text });

export const watchMainFrameNavigations = (page: Page): { count: () => number } => {
  let count = 0;
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) count++;
  });
  return { count: () => count };
};

type MainFrameDocumentRequests = { urls: () => URL[]; paths: () => string[] };

export const watchMainFrameDocumentRequests = (page: Page): MainFrameDocumentRequests => {
  const urls: URL[] = [];
  page.on("request", (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
      urls.push(new URL(request.url()));
    }
  });
  return { urls: () => [...urls], paths: () => urls.map((url) => url.pathname) };
};

export const expectDocumentRequestedFor = (
  documents: MainFrameDocumentRequests,
  pathname: string,
) => expect.poll(() => documents.paths()).toContain(pathname);

export const authEntryUrl = (opts: { invitationToken?: string } = {}): string => {
  const url = new URL("/auth/", BASE_URL);
  url.searchParams.set("service_name", "accounts");
  url.searchParams.set("redirect_url", `${BASE_URL}/account`);
  if (opts.invitationToken !== undefined) {
    url.searchParams.set("invitation_token", opts.invitationToken);
  }
  return url.toString();
};

export const mailedLink = async (email: string): Promise<string> => {
  const links: string[] = [];
  await expect
    .poll(
      async () => {
        const response = await fetch(`${BASE_URL}${TESTING_PATH}/sent-links`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: new URL(BASE_URL).origin },
          body: JSON.stringify({ email }),
        });
        if (!response.ok) throw new Error(`sent-links が ${response.status} を返した`);
        const url = fieldOf(await response.json(), "url");
        if (typeof url === "string") links.push(url);
        return links.length;
      },
      { message: `${email} へ送ったメールの link を受け取る`, timeout: 10_000 },
    )
    .toBe(1);
  return links.join();
};

export const expectSignInLanding = async (page: Page): Promise<void> => {
  await expect(page).toHaveURL((url) =>
    `${url.pathname}${url.search}`.startsWith(SIGN_IN_LANDING_PATH),
  );
  await expect(page.getByRole("button", { name: "Magic Link を送信" })).toBeVisible();
};

export const fieldOf = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null
    ? Object.getOwnPropertyDescriptor(value, key)?.value
    : undefined;

export const stringFieldOf = (value: unknown, key: string): string => {
  const field = fieldOf(value, key);
  if (typeof field !== "string") throw new Error(`応答の ${key} が文字列でない`);
  return field;
};

export const signInWithMagicLink = async (
  page: Page,
  email: string,
  returnTo = `${BASE_URL}/account`,
): Promise<string> => {
  const response = await page.request.post(`${BASE_URL}${TESTING_PATH}/login-links`, {
    data: { email, returnTo },
  });
  expect(response.status()).toBe(200);
  const loginUrl = stringFieldOf(await response.json(), "loginUrl");
  await page.goto(loginUrl);
  return loginUrl;
};

export const agePastReauthenticationWindow = async (page: Page): Promise<void> => {
  const response = await page.request.post(`${BASE_URL}${TESTING_PATH}/session-age`, {
    headers: { origin: new URL(BASE_URL).origin },
    data: { issuedSecondsAgo: 10 * 60 + 1 },
  });
  expect(response.status()).toBe(204);
};

export const signInAgainFromReauthentication = async (page: Page, email: string): Promise<void> => {
  await expect(page).toHaveURL(/\/auth\/reauthenticate\?/);
  const returnTo = new URL(page.url()).searchParams.get("redirect_url") ?? "";
  expect(returnTo).toBe(new URL("/account/security", page.url()).toString());
  await signInWithMagicLink(page, email, returnTo);
};

export const signInAgainReturningToSecurity = async (page: Page, email: string): Promise<void> => {
  await signInAgainFromReauthentication(page, email);
  await expect(page).toHaveURL(/\/account\/security$/);
};

export const passMfaChallenge = async (page: Page, secret: string): Promise<void> => {
  await expect(page).toHaveURL(/\/auth\/mfa/);
  await page.locator("#mfa-challenge-code").fill(await totpCode(secret));
  await page.getByRole("button", { name: "ログインを続ける" }).click();
};

export const sendMagicLinkFromForm = async (page: Page, email: string): Promise<string> => {
  await page.getByPlaceholder("you@example.com").fill(email);
  await page.getByRole("button", { name: "Magic Link を送信" }).click();
  await expect(page.getByText("を送信しました")).toBeVisible();
  return mailedLink(email);
};

export const signInThroughMagicLinkForm = async (page: Page, email: string): Promise<string> => {
  await page.goto(authEntryUrl());
  const link = await sendMagicLinkFromForm(page, email);
  await page.goto(link);
  return link;
};

export const decodeTotpSecret = (encoded: string): string =>
  new TextDecoder().decode(base32.decode(encoded));

const secretFromTotpUri = (totpUri: string): string => {
  const encoded = new URL(totpUri).searchParams.get("secret");
  if (!encoded) throw new Error(`otpauth URI に secret が無い: ${totpUri}`);
  return decodeTotpSecret(encoded);
};

const totpCodeAtStep = (secret: string, step: number): Promise<string> =>
  createOTP(secret, { period: TOTP_PERIOD_SECONDS, digits: TOTP_DIGITS }).hotp(step);

export const totpCode = async (secret: string, stepOffset = 0): Promise<string> => {
  const now = Date.now();
  const waitMs = waitBeforeTotpCodeMs(now, stepOffset);
  if (waitMs === 0) return totpCodeAtStep(secret, totpStepAt(now) + stepOffset);
  await new Promise((resolve) => setTimeout(resolve, waitMs));
  return totpCode(secret, stepOffset);
};

const PREVIOUS_STEP_LEAVING_CURRENT_UNUSED = -1;

type EnabledMfa = { secret: string; recoveryCodes: string[] };

export const enableMfaViaApi = async (page: Page): Promise<EnabledMfa> => {
  const enrolled = await page.request.post("/api/account/mfa/enroll", {
    headers: { "content-type": "application/json" },
  });
  expect(enrolled.status()).toBe(200);
  const enrollment: unknown = await enrolled.json();
  const recoveryCodes = fieldOf(enrollment, "recovery_codes");
  if (
    !Array.isArray(recoveryCodes) ||
    !recoveryCodes.every((code: unknown): code is string => typeof code === "string")
  ) {
    throw new Error("応答の recovery_codes が文字列の配列でない");
  }

  const secret = secretFromTotpUri(stringFieldOf(enrollment, "totp_uri"));
  const activated = await page.request.post("/api/account/mfa/activate", {
    data: {
      code: await totpCode(secret, PREVIOUS_STEP_LEAVING_CURRENT_UNUSED),
      enrollment_id: stringFieldOf(enrollment, "enrollment_id"),
    },
  });
  expect(activated.status()).toBe(200);

  return { secret, recoveryCodes };
};

export const expectPageScrollLocked = (page: Page, isLocked: boolean) =>
  expect
    .poll(() =>
      page.evaluate(() =>
        [document.documentElement, document.body].some(
          (element) => getComputedStyle(element).overflowY === "hidden",
        ),
      ),
    )
    .toBe(isLocked);
