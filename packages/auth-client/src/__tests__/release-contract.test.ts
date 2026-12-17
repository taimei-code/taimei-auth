import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Predicate, Schema } from "effect";

const PACKAGE_ROOT = join(import.meta.dir, "../..");

const PackageJson = Schema.Struct({
  name: Schema.String,
  version: Schema.String,
  exports: Schema.Record(Schema.String, Schema.Unknown),
});

const packageJson = Schema.decodeUnknownSync(PackageJson)(
  JSON.parse(readFileSync(join(PACKAGE_ROOT, "package.json"), "utf8")),
);

const readPackageFile = (name: string) => readFileSync(join(PACKAGE_ROOT, name), "utf8");

const firstChangelogVersion = (changelog: string): string | undefined =>
  /^## (\S+)/m.exec(changelog)?.[1];

const changelogSection = (version: string): string =>
  readPackageFile("CHANGELOG.md")
    .split(/^(?=## )/m)
    .find((section) => section.startsWith(`## ${version} `)) ?? "";

const runtimeExportsOf = async (subpath: string): Promise<string[]> => {
  const specifier = subpath === "." ? packageJson.name : `${packageJson.name}/${subpath.slice(2)}`;
  const loaded: unknown = await import(specifier);
  if (!Predicate.isObject(loaded)) {
    throw new Error(`${specifier} is not a module object`);
  }
  return Object.keys(loaded);
};

const CODE_IN_MARKDOWN = /```[\s\S]*?```|`[^`\n]+`/g;

const exportsMissingFrom = (readme: string, names: readonly string[]): string[] => {
  const code = (readme.match(CODE_IN_MARKDOWN) ?? []).join("\n");
  return [...new Set(names)].filter((name) => !new RegExp(`\\b${name}\\b`).test(code));
};

describe("SDK の版と、CHANGELOG・README の対応", () => {
  test("CHANGELOG の最初の版の見出しは package.json の version と同じ", () => {
    expect(firstChangelogVersion(readPackageFile("CHANGELOG.md"))).toBe(packageJson.version);
  });

  test("exports のすべての subpath の実行時の export は README に名前が出る (型だけの export は見ない)", async () => {
    const names = (
      await Promise.all(Object.keys(packageJson.exports).map(runtimeExportsOf))
    ).flat();

    expect(names.length).toBeGreaterThan(10);
    expect(exportsMissingFrom(readPackageFile("README.md"), names)).toEqual([]);
  });

  test("6.0.0 の CHANGELOG は、service key を SDK の file から読む移行の手順を持つ", () => {
    const section = changelogSection("6.0.0");

    expect(section).toMatch(/^### 移行$/m);
    expect(section).toContain("testing/service-key.env");
  });

  test("6.1.0 の CHANGELOG は、開発環境につなぐ上書きの file を示す", () => {
    const section = changelogSection("6.1.0");

    expect(section).toContain("testing/compose.development.yml");
  });

  test("6.2.0 の CHANGELOG は、開発環境の固定の値の file を示す", () => {
    const section = changelogSection("6.2.0");

    expect(section).toContain("testing/development-environment.env");
  });

  test("6.2.1 の CHANGELOG は、断片が auth ホストの platform を指定したことを示す", () => {
    const section = changelogSection("6.2.1");

    expect(section).toContain("platform");
    expect(section).toContain("DOCKER_DEFAULT_PLATFORM");
  });

  test("SDK の版は 6.3.0 以降で、CHANGELOG に 6.3.0 の見出しがある", () => {
    expect(Bun.semver.order(packageJson.version, "6.3.0")).toBeGreaterThanOrEqual(0);
    expect(readPackageFile("CHANGELOG.md")).toMatch(/^## 6\.3\.0 /m);
  });

  test("6.3.0 の CHANGELOG は、currentCompany への移行の手順を持ち、知らない role で getSession が失敗になる変更を Breaking changes に持たない", () => {
    const section = changelogSection("6.3.0");

    expect(section).toMatch(/^### 移行$/m);
    expect(section).toContain("currentCompany");
    expect(section).not.toMatch(/^### Breaking changes$/m);
  });

  test("SDK の版は 6.5.0 以降で、CHANGELOG に 6.5.0 の見出しがある", () => {
    expect(Bun.semver.order(packageJson.version, "6.5.0")).toBeGreaterThanOrEqual(0);
    expect(readPackageFile("CHANGELOG.md")).toMatch(/^## 6\.5\.0 /m);
  });

  test("SDK の版は 6.6.0 以降で、CHANGELOG に 6.6.0 の見出しがある", () => {
    expect(Bun.semver.order(packageJson.version, "6.6.0")).toBeGreaterThanOrEqual(0);
    expect(readPackageFile("CHANGELOG.md")).toMatch(/^## 6\.6\.0 /m);
  });

  test("6.7.0 の CHANGELOG は、本番以外の package へ移る手順を持つ (README と本番以外の package の CHANGELOG がこの節を参照する)", () => {
    const section = changelogSection("6.7.0");

    expect(section).toMatch(/^### 移行$/m);
    expect(section).toContain("@taimei-code/auth-client-non-production");
  });

  test("README は試験の環境と開発環境につなぐ方法を書かず、本番以外の package を指す (読み手は本番の使い方だけを読む)", () => {
    const readme = readPackageFile("README.md");

    expect(readme).toContain("@taimei-code/auth-client-non-production");
    expect(readme).not.toMatch(/^### (起動|開発環境につなぐ)$/m);
    expect(readme).not.toContain("compose.yml");
  });

  test("README の code の中に名前の無い export は、地の文に出ても漏れとして報告される", () => {
    expect(
      exportsMissingFrom("`buildAccountUrl(options)` と NEW_EXPORT", [
        "buildAccountUrl",
        "NEW_EXPORT",
      ]),
    ).toEqual(["NEW_EXPORT"]);
  });
});

const PackDryRun = Schema.Tuple([
  Schema.Struct({ files: Schema.Array(Schema.Struct({ path: Schema.String })) }),
]);

const packedPaths = (): string[] => {
  const result = Bun.spawnSync(["npm", "pack", "--dry-run", "--json", "--ignore-scripts"], {
    cwd: PACKAGE_ROOT,
  });
  expect(result.exitCode).toBe(0);
  const [pack] = Schema.decodeUnknownSync(PackDryRun)(JSON.parse(result.stdout.toString()));
  return pack.files.map(({ path }) => path);
};

describe("SDK は consumer の本番のコードが使うものだけを配る", () => {
  test("SDK は URL builder と consumer の API 契約だけを配るので、exports は . と ./consumer-api だけである", () => {
    expect(Object.keys(packageJson.exports)).toEqual([".", "./consumer-api"]);
  });

  test.each(
    Object.keys(packageJson.exports),
  )("%s は bundler を通さない Node の ESM で import できる", (subpath) => {
    const specifier =
      subpath === "." ? packageJson.name : `${packageJson.name}/${subpath.slice(2)}`;
    const result = Bun.spawnSync(
      ["node", "--input-type=module", "-e", `await import(${JSON.stringify(specifier)});`],
      { cwd: PACKAGE_ROOT },
    );
    expect(result.stderr.toString()).toBe("");
    expect(result.exitCode).toBe(0);
  });

  test("root の実行時の export は URL builder だけである", async () => {
    expect((await runtimeExportsOf(".")).toSorted()).toEqual([
      "AUTH_ERROR_REASONS",
      "buildAccountUrl",
      "buildAuthErrorUrl",
      "buildAuthLoginUrl",
      "buildCompanySignupUrl",
      "buildMembersUrl",
    ]);
  });

  test("SDK は consumer の本番のコードが使うものだけを配るので、npm pack の一覧は build の出力 (dist/) と CHANGELOG.md、README.md、package.json だけで、compose と env の file を含まない", () => {
    const paths = packedPaths();

    expect(paths).toContain("dist/index.js");
    expect(
      paths.filter(
        (path) =>
          !path.startsWith("dist/") &&
          !["CHANGELOG.md", "README.md", "package.json"].includes(path),
      ),
    ).toEqual([]);
  });

  test("README は /testing の export と testing/ の file に触れず、本番以外の package を指す (本番以外の使い方は本番以外の package の README だけが持つ)", () => {
    const readme = readPackageFile("README.md");

    expect(readme).toContain("@taimei-code/auth-client-non-production");
    expect(readme).not.toContain("/testing");
    expect(readme).not.toContain("testing/");
  });

  test("7.0.0 の CHANGELOG は、本番以外のものを消した Breaking changes と、本番以外の package へ移る移行の節を持つ", () => {
    const section = changelogSection("7.0.0");

    expect(section).toMatch(/^### Breaking changes$/m);
    expect(section).toMatch(/^### 移行$/m);
    expect(section).toContain("@taimei-code/auth-client-non-production");
  });

  test("7.1.0 の CHANGELOG は、次の major で消すものを Deprecated に並べ、Breaking changes は「なし」で、移行が ConsumerEntrypoint と redirect: manual を示す (README と本番以外の package の CHANGELOG がこの節を参照する)", () => {
    const section = changelogSection("7.1.0");
    const migration = /^### 移行$[\s\S]*/m.exec(section)?.[0] ?? "";

    expect(section).toMatch(/^### Deprecated$/m);
    expect(section).toMatch(/^### Breaking changes\n+なし/m);
    expect(migration).toContain("ConsumerEntrypoint");
    expect(migration).toContain('redirect: "manual"');
  });

  test("8.0.0 の CHANGELOG は、7.1.0 の Deprecated に並べたものを消した Breaking changes と、移行の節を持つ", () => {
    const section = changelogSection("8.0.0");

    expect(section).toMatch(/^### Breaking changes$/m);
    expect(section).toMatch(/^### 移行$/m);
    expect(section).toContain("createAuthGuard");
    expect(section).toContain("@connectrpc/connect");
  });
});

const SDK_DOCUMENTATION = /\/\*\*[\s\S]*?\*\//g;

const sourceFilesOf = (dir: string): string[] =>
  readdirSync(join(PACKAGE_ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "__tests__" ? [] : sourceFilesOf(path);
    return entry.name.endsWith(".ts") ? [path] : [];
  });

const undocumentedInApi = (sources: readonly string[], api: string) =>
  sources
    .flatMap((source) => source.match(SDK_DOCUMENTATION) ?? [])
    .filter((doc) => !api.includes(doc));

describe("SDK の JSDoc は consumer に見せる説明だけ", () => {
  test("source の JSDoc は、どれも公開の型 (api/*.d.ts) に出る", () => {
    const api = readdirSync(join(PACKAGE_ROOT, "api"))
      .filter((name) => name.endsWith(".d.ts"))
      .map((name) => readPackageFile(join("api", name)))
      .join("\n");
    const sources = sourceFilesOf("src").map(readPackageFile);
    expect(sources.length).toBeGreaterThan(0);
    expect(undocumentedInApi(sources, api)).toEqual([]);
  });

  test("公開の型に出ない JSDoc は、出ない説明として報告される", () => {
    expect(undocumentedInApi(["/** 内部の事情 */\nconst x = 1;"], "export {};")).toEqual([
      "/** 内部の事情 */",
    ]);
  });
});
