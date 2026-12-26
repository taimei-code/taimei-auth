import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

type Domain = "auth" | "account" | "company" | "invitation" | "membership" | "mfa" | "passkey";

export const WEB_DOMAINS = {
  auth: { uses: [], pagesUse: ["passkey"] },
  account: { uses: ["auth"], pagesUse: ["auth", "mfa", "passkey"] },
  company: { uses: ["account"], pagesUse: ["account", "auth", "membership"] },
  invitation: { uses: ["account"], pagesUse: ["auth"] },
  membership: { uses: ["account"], pagesUse: ["account", "auth", "invitation"] },
  mfa: { uses: [], pagesUse: ["auth"] },
  passkey: { uses: [], pagesUse: [] },
} as const satisfies Record<Domain, Record<"uses" | "pagesUse", readonly Domain[]>>;

const APPLICATIONS = {
  "app.auth": [
    "auth.pages",
    "auth",
    "company.pages",
    "invitation.pages",
    "invitation",
    "mfa.pages",
  ],
  "app.account": [
    "account.pages",
    "account",
    "auth.pages",
    "auth",
    "company.pages",
    "membership.pages",
  ],
} as const;

const BASE = ["shared", "core"];

const sources = (...globs: readonly string[]) =>
  globs.flatMap((glob) => [`${glob}.ts`, `${glob}.tsx`]);

const references = (names: readonly string[]) => names.map((name) => ({ path: `./${name}.json` }));

type Sources = {
  readonly include: readonly string[];
  readonly exclude?: readonly string[];
  readonly files?: readonly string[];
};

const project = (from: Sources, uses: readonly string[]) => ({
  extends: "./base.json",
  ...from,
  references: references(uses),
});

const TEST_SUPPORT_FOR_OTHER_DOMAINS: Readonly<Record<string, readonly string[]>> = {
  account: ["../src/account/__tests__/account-page.ts"],
};

const domainProjects = Object.entries(WEB_DOMAINS).flatMap(([domain, { uses, pagesUse }]) => {
  const root = `../src/${domain}`;
  const direct = project(
    {
      include: sources(`${root}/**/*`),
      exclude: [`${root}/pages`, `${root}/__tests__`],
      files: TEST_SUPPORT_FOR_OTHER_DOMAINS[domain],
    },
    [...uses, ...BASE],
  );
  const pages = project({ include: sources(`${root}/pages/**/*`, `${root}/__tests__/**/*`) }, [
    domain,
    ...pagesUse,
    ...BASE,
  ]);
  return [[domain, direct] as const, [`${domain}.pages`, pages] as const];
});

const applicationProjects = Object.entries(APPLICATIONS).map(
  ([application, uses]) =>
    [
      application,
      project({ include: sources(`../src/${application.replace(".", "/")}/**/*`) }, [
        "app",
        ...uses,
        ...BASE,
      ]),
    ] as const,
);

const testedByApplicationTests = new Set([
  "app",
  ...Object.entries(APPLICATIONS).flatMap(([application, uses]) => [application, ...uses]),
  ...BASE,
]);

const PROJECTS = Object.fromEntries([
  ...domainProjects,
  ...applicationProjects,
  [
    "shared",
    project({ include: [...sources("../src/shared/**/*"), "../src/vite-env.d.ts"] }, ["core"]),
  ],
  ["app", project({ include: sources("../src/app/*") }, BASE)],
  [
    "app.tests",
    project({ include: sources("../src/app/__tests__/**/*") }, [...testedByApplicationTests]),
  ],
]);

const DIRECTORY = join(import.meta.dir, "../web/domain-projects");

export const writeWebDomainProjects = () => {
  const names = [...Object.keys(PROJECTS), "core"].toSorted();
  const index = { files: [], references: references(names) };
  for (const [name, body] of Object.entries({ ...PROJECTS, index })) {
    const path = join(DIRECTORY, `${name}.json`);
    const content = `${JSON.stringify(body, null, 2)}\n`;
    if (!existsSync(path) || readFileSync(path, "utf8") !== content) writeFileSync(path, content);
  }
  return names.map((name) => join(DIRECTORY, `${name}.json`));
};

if (import.meta.main) writeWebDomainProjects();
