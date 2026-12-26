import { execFileSync } from "node:child_process";
import { base32 } from "@better-auth/utils/base32";
import { createOTP } from "@better-auth/utils/otp";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { type APIRequestContext, test as base, expect, type Page } from "@playwright/test";
import { TESTING_PATH } from "@taimei-code/auth-client-non-production";
import { TOTP_DIGITS, TOTP_PERIOD_SECONDS } from "../src/mfa/totp/totp-parameters";
import type { FlagOf } from "../src/feature-flag-contract";
import type { FEATURE_FLAG_REGISTRY } from "../src/feature-flag-registry";
import { sentLinkIn } from "../testing/local-delivery-log";
import { SIGN_IN_LANDING_PATH } from "../web/src/shared/landing-paths";
import type { ConsumableFixture } from "./fixture-names";
import { totpStepAt, waitBeforeTotpCodeMs } from "./totp-step";

const REPO_ROOT = join(__dirname, "..");
const SERVER_LOG = join(__dirname, ".server.log");
export const BASE_URL = "http://localhost:3110";

export const SWITCH_EMAIL = "e2e-switch@example.com";

export const MFA_EMAIL = "e2e-mfa@example.com";

export const PASSKEY_EMAIL = "e2e-passkey@example.com";

export const addVirtualAuthenticator = async (
  page: Page,
  { userVerified = true, presence = true }: { userVerified?: boolean; presence?: boolean } = {},
): Promise<{
  verifyUser: () => Promise<unknown>;
  refuseUser: () => Promise<unknown>;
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
      automaticPresenceSimulation: presence,
    },
  });
  return {
    verifyUser: () =>
      cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified: true }),
    refuseUser: () =>
      cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified: false }),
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

export const test = base.extend<{ featureFlags: FeatureFlagSwitches }>({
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
  await signInWithMagicLink(page, PASSKEY_EMAIL);
  await page.goto("/account/security");
  await expect(passkeyRow(page)).toBeVisible();
};

export const companySwitcher = (page: Page) =>
  page.getByRole("combobox", { name: "事業所を切り替え" });

export const noticeText = (page: Page, text: string) =>
  page.getByRole("paragraph").filter({ hasText: text });

export const reseedFixture = (name: ConsumableFixture): void => {
  execFileSync("bun", ["run", join(__dirname, "seed.ts"), name], {
    stdio: "inherit",
    cwd: REPO_ROOT,
  });
};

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

export const sentLinkAfter = async (
  email: string,
  send: () => Promise<unknown>,
): Promise<string> => {
  const logSizeBeforeSend = statSync(SERVER_LOG).size;
  await send();
  for (let attempt = 0; attempt < 50; attempt++) {
    const lines = readFileSync(SERVER_LOG).subarray(logSizeBeforeSend).toString("utf8").split("\n");
    const link = sentLinkIn(lines, email);
    if (link) return link;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(
    `no email to ${email} was logged in ${SERVER_LOG} after byte ${logSizeBeforeSend}`,
  );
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
  return sentLinkAfter(email, async () => {
    await page.getByRole("button", { name: "Magic Link を送信" }).click();
    await expect(page.getByText("を送信しました")).toBeVisible();
  });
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
