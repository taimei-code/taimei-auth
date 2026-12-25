import { describe, expect, test } from "bun:test";
import {
  NON_PRODUCTION_SCRIPT_HREF,
  NON_PRODUCTION_STYLESHEET_HREF,
} from "../../web/non-production/assets";
import { nonProductionShell } from "../non-production-shell";

const shell = async () =>
  String(
    await nonProductionShell({
      _tag: "DevHome",
      devAccounts: [],
      browserAccounts: [],
      viewer: { _tag: "SignedOut", notice: "None" },
      destination: { _tag: "AccountPage" },
      signInAction: "/sign-in",
      signOutAction: "/sign-out",
      featureFlagsHref: null,
    }),
  );

describe("本番以外の画面の HTML は、web の build が本番以外の時に出す CSS と script を読み、画面は browser で描く", () => {
  test("stylesheet、module script、描く先の要素、viewport の meta、開発者ホームの title を持つ", async () => {
    const body = await shell();

    for (const fragment of [
      `<link rel="stylesheet" href="${NON_PRODUCTION_STYLESHEET_HREF}" />`,
      `<script type="module" src="${NON_PRODUCTION_SCRIPT_HREF}"></script>`,
      '<div id="root"></div>',
      '<meta name="viewport" content="width=device-width, initial-scale=1" />',
      "<title>開発者ホーム</title>",
    ]) {
      expect(body).toContain(fragment);
    }
  });
});
