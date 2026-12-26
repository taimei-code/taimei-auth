import { defineConfig } from "@playwright/test";

const { AUTH_BASE_URL } = process.env;
if (AUTH_BASE_URL === undefined) throw new Error("bun run test:e2e で走らせる");
const SPECS_INJECTING_TEST_ONLY_INLINE_STYLE = /dialog-closing-back-navigation\.e2e\.ts$/;

export default defineConfig({
  testDir: "./e2e",
  testMatch: /.*\.e2e\.ts/,
  fullyParallel: true,
  workers: Number(process.env.E2E_WORKERS ?? "4"),
  retries: 0,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: {
    baseURL: AUTH_BASE_URL,
    trace: process.env.E2E_TRACE === "on" ? "retain-on-failure" : "off",
  },
  projects: [
    {
      name: "content-security-policy-enforced",
      testIgnore: SPECS_INJECTING_TEST_ONLY_INLINE_STYLE,
    },
    {
      name: "test-only-inline-style",
      testMatch: SPECS_INJECTING_TEST_ONLY_INLINE_STYLE,
      use: { bypassCSP: true },
    },
  ],
});
