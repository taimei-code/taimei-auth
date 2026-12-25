import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Predicate, Schema } from "effect";

const PACKAGE_ROOT = join(import.meta.dir, "../..");

const PackageJson = Schema.Struct({
  name: Schema.String,
  version: Schema.String,
  exports: Schema.Record(Schema.String, Schema.Unknown),
});

const readPackageFile = (name: string) => readFileSync(join(PACKAGE_ROOT, name), "utf8");

const packageJson = Schema.decodeUnknownSync(PackageJson)(
  JSON.parse(readPackageFile("package.json")),
);

const specifiers = Object.keys(packageJson.exports).map((subpath) =>
  subpath === "." ? packageJson.name : `${packageJson.name}/${subpath.slice(2)}`,
);

const changelogSection = (version: string): string =>
  readPackageFile("CHANGELOG.md")
    .split(/^(?=## )/m)
    .find((section) => section.startsWith(`## ${version} `)) ?? "";

const runtimeExportsOf = async (specifier: string): Promise<string[]> => {
  const loaded: unknown = await import(specifier);
  if (!Predicate.isObject(loaded)) throw new Error(`${specifier} is not a module object`);
  return Object.keys(loaded);
};

const CODE_IN_MARKDOWN = /```[\s\S]*?```|`[^`\n]+`/g;

const exportsMissingFrom = (readme: string, names: readonly string[]): string[] => {
  const code = (readme.match(CODE_IN_MARKDOWN) ?? []).join("\n");
  return [...new Set(names)].filter((name) => !new RegExp(`\\b${name}\\b`).test(code));
};

describe("SDK の版と、CHANGELOG・README の対応", () => {
  test("CHANGELOG の最初の版の見出しは package.json の version と同じ", () => {
    expect(/^## (\S+)/m.exec(readPackageFile("CHANGELOG.md"))?.[1]).toBe(packageJson.version);
  });

  test("exports のすべての subpath の実行時の export は README に名前が出る (型だけの export は見ない)", async () => {
    const names = (await Promise.all(specifiers.map(runtimeExportsOf))).flat();

    expect(names.length).toBeGreaterThan(10);
    expect(exportsMissingFrom(readPackageFile("README.md"), names)).toEqual([]);
  });

  test("README の code の中に名前の無い export は、地の文に出ても漏れとして報告される", () => {
    expect(
      exportsMissingFrom("`buildAccountUrl(options)` と NEW_EXPORT", [
        "buildAccountUrl",
        "NEW_EXPORT",
      ]),
    ).toEqual(["NEW_EXPORT"]);
  });

  test.each([
    ["6.7.0", ["@taimei-code/auth-client-non-production"]],
    ["7.0.0", ["@taimei-code/auth-client-non-production"]],
    ["7.1.0", ["ConsumerEntrypoint", 'redirect: "manual"']],
    ["8.0.0", ["@connectrpc/connect"]],
  ])("CHANGELOG の %s の節は、README とほかの節が参照する移行の手順を持つ", (version, terms) => {
    const migration = /^### 移行$[\s\S]*/m.exec(changelogSection(version))?.[0] ?? "";

    for (const term of terms) expect(migration).toContain(term);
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
  test.each(specifiers)("%s は bundler を通さない Node の ESM で import できる", (specifier) => {
    const result = Bun.spawnSync(
      ["node", "--input-type=module", "-e", `await import(${JSON.stringify(specifier)});`],
      { cwd: PACKAGE_ROOT },
    );
    expect(result.stderr.toString()).toBe("");
    expect(result.exitCode).toBe(0);
  });

  test("npm pack の一覧は build の出力 (dist/) と CHANGELOG.md、README.md、package.json だけで、compose と env の file を含まない", () => {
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

  test("README は本番以外の使い方を書かず、本番以外の package を指す (読み手は本番の使い方だけを読む)", () => {
    const readme = readPackageFile("README.md");

    expect(readme).toContain("@taimei-code/auth-client-non-production");
    expect(readme).not.toMatch(/^### (起動|開発環境につなぐ)$/m);
    expect(readme).not.toContain("compose.yml");
    expect(readme).not.toContain("/testing");
    expect(readme).not.toContain("testing/");
  });
});

const TYPESCRIPT_BLOCK = /^ {0,3}```+ *(?:ts|typescript)\b[^\n]*\n([\s\S]*?)^ {0,3}```+ *$/gim;

const readmeBlocks = [...readPackageFile("README.md").matchAll(TYPESCRIPT_BLOCK)].map(
  ([, body = ""]) => body,
);

const MANUAL_REDIRECT =
  'Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" })';

describe("SDK の README の ts の例は、そのまま書き写せる", () => {
  test("例は、型検査を通る readme-example.ts の import から export の手前までと同じ (例を直す時は両方を直す)", () => {
    const checked = readPackageFile("src/__tests__/readme-example.ts");

    expect(readmeBlocks).toEqual([
      checked.slice(checked.indexOf("import "), checked.indexOf("\nexport {")),
    ]);
  });

  test("HttpApiClient.make を呼ぶ例は、どれも redirect: manual を FetchHttpClient.RequestInit に渡す (follow だと auth ホストの 302 を辿る)", () => {
    const clientBlocks = readmeBlocks.filter((body) => body.includes("HttpApiClient.make("));

    expect(clientBlocks.length).toBeGreaterThan(0);
    expect(clientBlocks.filter((body) => !body.includes(MANUAL_REDIRECT))).toEqual([]);
  });
});
