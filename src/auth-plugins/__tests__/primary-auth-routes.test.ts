import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { REPO_ROOT } from "../../__tests__/source-scan";
import {
  parsePrimaryAuthRoute,
  PRIMARY_AUTH_ROUTES,
  type PrimaryAuthRoute,
} from "../primary-auth-routes";

const unmapped = (path: string, providerId?: string): PrimaryAuthRoute => ({
  _tag: "Unmapped",
  path,
  providerId,
});
const MAGIC_LINK: PrimaryAuthRoute = { _tag: "Mapped", method: "magic_link" };

test.each<[string, Record<string, unknown> | undefined, PrimaryAuthRoute]>([
  ["/magic-link/verify", undefined, MAGIC_LINK],
  ["/magic-link/verify", { id: "github" }, MAGIC_LINK],
  ["/callback/:id", { id: "github" }, { _tag: "Mapped", method: "github" }],
  ["/callback/:id", { id: "gitlab" }, unmapped("/callback/:id", "gitlab")],
  ["/callback/:id", { id: 1 }, unmapped("/callback/:id")],
  ["/callback/:id", undefined, unmapped("/callback/:id")],
  ["/sign-out", undefined, unmapped("/sign-out")],
])("一次認証の経路 %s を params %j で読む", (path, params, expected) => {
  expect(parsePrimaryAuthRoute(path, params)).toEqual(expected);
});

test("hook が受ける経路は、どれも github の callback として対応表にある", () => {
  for (const route of PRIMARY_AUTH_ROUTES) {
    expect(parsePrimaryAuthRoute(route, { id: "github" })._tag).toBe("Mapped");
  }
});

test("auth.ts に登録しうる socialProviders は、どれも対応表にある", async () => {
  const source = await Bun.file(resolve(REPO_ROOT, "src/auth.ts")).text();
  const start = source.indexOf("socialProviders: {");
  const block = source.slice(start, source.indexOf("\n    },\n", start));
  const providerIds = [...block.matchAll(/^\s+(\w+): \{$/gm)].map((match) => match[1]);

  expect(providerIds).toContain("github");
  for (const id of providerIds) {
    expect(parsePrimaryAuthRoute("/callback/:id", { id })._tag).toBe("Mapped");
  }
});
