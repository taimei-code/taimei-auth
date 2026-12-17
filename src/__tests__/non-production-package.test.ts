import { afterEach, describe, expect, test } from "bun:test";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import type { Role } from "@taimei-code/auth-client/consumer-api";
import type { SignedInUserRequest } from "@taimei-code/auth-client-non-production";
import { Schema } from "effect";
import { decodeJson, REPO_ROOT } from "./config-invariant-helpers";

const SDK_NAME = "@taimei-code/auth-client";
const NON_PRODUCTION_NAME = "@taimei-code/auth-client-non-production";
const DEPENDENCY_FIELDS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
] as const;

const Dependencies = Schema.optionalKey(Schema.Record(Schema.String, Schema.String));

const PackageJson = Schema.Struct({
  version: Schema.String,
  dependencies: Dependencies,
  devDependencies: Dependencies,
  peerDependencies: Dependencies,
  optionalDependencies: Dependencies,
});

const readPackageJsonOf = (dir: string) =>
  decodeJson(PackageJson, readFileSync(join(REPO_ROOT, "packages", dir, "package.json"), "utf8"));

const sdkPackageJson = () => readPackageJsonOf("auth-client");
const nonProductionPackageJson = () => readPackageJsonOf("auth-client-non-production");

type SameType<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

const CODE_IN_MARKDOWN = /```[\s\S]*?```|`[^`\n]+`/g;

describe("本番以外の package は、SDK と同じ版で配る", () => {
  test("試験 API の要求の role は契約の Role と同じ型で、effect を入れない consumer の型検査でも any にならない", () => {
    const sameRole: SameType<SignedInUserRequest["companies"][number]["role"], Role> = true;
    expect(sameRole).toBe(true);
  });

  test("本番以外の package の CHANGELOG の最初の版の見出しは、package.json の version と同じ", () => {
    const changelog = readFileSync(
      join(REPO_ROOT, "packages/auth-client-non-production/CHANGELOG.md"),
      "utf8",
    );

    expect(/^## (\S+)/m.exec(changelog)?.[1]).toBe(nonProductionPackageJson().version);
  });

  test("本番以外の package の peerDependencies は、SDK だけを SDK と同じ版に固定して宣言する", () => {
    expect(nonProductionPackageJson().peerDependencies).toEqual({
      [SDK_NAME]: sdkPackageJson().version,
    });
  });

  test("SDK の package.json のどの依存の欄にも、本番以外の package が無い (SDK は consumer の本番のコードが使うもので、本番以外に依存しない)", () => {
    const sdk = sdkPackageJson();

    expect(
      DEPENDENCY_FIELDS.filter((field) => Object.hasOwn(sdk[field] ?? {}, NON_PRODUCTION_NAME)),
    ).toEqual([]);
  });

  test("本番以外の package の README は、試験の環境、開発環境への接続、開発者ホーム、試験 API の節を持ち、code の中に実行時の export の名前がすべて出る", async () => {
    const readme = readFileSync(
      join(REPO_ROOT, "packages/auth-client-non-production/README.md"),
      "utf8",
    );
    const headings = readme.split("\n").filter((line) => /^#{2,} /.test(line));
    const code = (readme.match(CODE_IN_MARKDOWN) ?? []).join("\n");
    const names = Object.keys(await import("@taimei-code/auth-client-non-production"));

    for (const topic of ["試験の環境", "開発環境", "開発者ホーム", "試験 API"]) {
      expect(headings.some((heading) => heading.includes(topic))).toBe(true);
    }
    expect(names.filter((name) => !new RegExp(`\\b${name}\\b`).test(code))).toEqual([]);
  });
});

const devHomeOptions = {
  authBaseUrl: "http://auth.example.localhost:3100",
  service: "example-service",
  returnTo: "http://app.example.localhost:3001/current-page",
};

describe("本番以外の package は、試験 API の client と開発者ホームの URL を今までと同じ形で配る", () => {
  test("SDK と本番以外の package は同じ版で、版は 6.x の次の major (7.0.0) 以降である (SDK から本番以外のものを消した版)", () => {
    const sdkVersion = sdkPackageJson().version;

    expect(nonProductionPackageJson().version).toBe(sdkVersion);
    expect(Bun.semver.satisfies(sdkVersion, ">=7.0.0")).toBe(true);
  });

  test("実行時の export は試験 API の client、開発者ホームの URL と path、試験 API の path で、path の値は auth ホストの path である", async () => {
    const nonProduction = await import("@taimei-code/auth-client-non-production");

    expect(Object.keys(nonProduction).sort()).toEqual([
      "DEV_HOME_PATH",
      "TESTING_PATH",
      "buildDevHomeUrl",
      "createTestingClient",
    ]);
    expect(nonProduction.DEV_HOME_PATH).toBe("/dev-home");
    expect(nonProduction.TESTING_PATH).toBe("/testing/v1");
  });

  test("開発者ホームの URL は、auth ホストの /dev-home に service_name と redirect_url だけを付ける", async () => {
    const { buildDevHomeUrl } = await import("@taimei-code/auth-client-non-production");
    const url = new URL(buildDevHomeUrl(devHomeOptions));

    expect(url.origin).toBe("http://auth.example.localhost:3100");
    expect(url.pathname).toBe("/dev-home");
    expect([...url.searchParams.keys()]).toEqual(["service_name", "redirect_url"]);
    expect(url.searchParams.get("service_name")).toBe("example-service");
    expect(url.searchParams.get("redirect_url")).toBe(
      "http://app.example.localhost:3001/current-page",
    );
  });

  test.each([
    "http://auth.example.localhost:3100",
    "http://auth.example.localhost:3100/",
    "https://auth.example/base",
  ])("開発者ホームの URL は、authBaseUrl が %s の時も、SDK が組むメンバー画面の URL と path だけが違う (auth ホストの URL の組み方が 2 つの package でずれない)", async (authBaseUrl) => {
    const { buildDevHomeUrl } = await import("@taimei-code/auth-client-non-production");
    const { buildMembersUrl } = await import("@taimei-code/auth-client");
    const options = { ...devHomeOptions, authBaseUrl };

    expect(buildDevHomeUrl(options)).toBe(
      buildMembersUrl(options).replace("/account/members?", "/dev-home?"),
    );
  });

  test("開発者ホームの URL は authBaseUrl の末尾の / に左右されない", async () => {
    const { buildDevHomeUrl } = await import("@taimei-code/auth-client-non-production");

    expect(
      buildDevHomeUrl({ ...devHomeOptions, authBaseUrl: "http://auth.example.localhost:3100/" }),
    ).toBe(buildDevHomeUrl(devHomeOptions));
  });
});

const declarationsIn = (dir: string): Record<string, string> =>
  Object.fromEntries(
    readdirSync(join(REPO_ROOT, "packages/auth-client-non-production", dir))
      .filter((name) => name.endsWith(".d.ts"))
      .toSorted()
      .map((name) => [
        name,
        readFileSync(join(REPO_ROOT, "packages/auth-client-non-production", dir, name), "utf8"),
      ]),
  );

describe("本番以外の package の公開 interface の差分は、commit した api/ の写しに出る", () => {
  test("build した .d.ts は api/ の写しと同じ (違えば `bun run --cwd packages/auth-client-non-production api` で写しを更新し、差分を ADR-0028 の 5 層で読む)", () => {
    expect(declarationsIn("dist")).toEqual(declarationsIn("api"));
  });
});

const buildDirs: string[] = [];

afterEach(() => {
  for (const dir of buildDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const buildWithSource = (files: Record<string, string>) => {
  const root = mkdtempSync(join(tmpdir(), "auth-client-non-production-build-"));
  buildDirs.push(root);
  const dir = join(root, "packages/auth-client-non-production");
  mkdirSync(join(dir, "src"), { recursive: true });
  for (const name of ["package.json", "tsconfig.json"]) {
    cpSync(join(REPO_ROOT, "packages/auth-client-non-production", name), join(dir, name));
  }
  for (const [name, source] of Object.entries(files)) {
    writeFileSync(join(dir, "src", name), source);
  }
  symlinkSync(join(REPO_ROOT, "node_modules"), join(root, "node_modules"));
  const result = Bun.spawnSync(["bun", "run", "build"], { cwd: dir });
  return {
    exitCode: result.exitCode,
    output: `${result.stdout.toString()}${result.stderr.toString()}`,
  };
};

describe("consumer の e2e は本番以外の package を bundler を通さずに Node で読むので、相対 import は拡張子まで書く (ADR-0028)", () => {
  test.each([
    ["静的な import", 'import { X } from "./x";\nexport const y = X;\n'],
    ["動的な import()", 'export const load = () => import("./x");\n'],
  ])("%s の拡張子の無い相対 import は build で落ちる", (_, source) => {
    const { exitCode, output } = buildWithSource({
      "index.ts": source,
      "x.ts": "export const X = 1;\n",
    });

    expect(exitCode).not.toBe(0);
    expect(output).toContain("TS2835");
  });

  test("拡張子を書いた相対 import は build が通る", () => {
    expect(
      buildWithSource({
        "index.ts": 'import { X } from "./x.js";\nexport const y = X;\n',
        "x.ts": "export const X = 1;\n",
      }).exitCode,
    ).toBe(0);
  });
});

const ADR_DIR = join(REPO_ROOT, "docs/adr");
const statusOf = (file: string) =>
  /^## Status$([\s\S]*?)(?=^## )/m.exec(readFileSync(join(ADR_DIR, file), "utf8"))?.[1] ?? "";

describe("SDK を本番と本番以外に分けた判断は、ADR-0020 を置き換える ADR に書く", () => {
  test("ADR-0020 の Status は、ADR-0020 を置き換えると Status に書いた ADR を指す", () => {
    const adr0020 = readdirSync(ADR_DIR).find((file) => file.startsWith("0020-")) ?? "";
    const replacing = readdirSync(ADR_DIR)
      .filter((file) => file !== adr0020 && /^\d{4}-.*\.md$/.test(file))
      .filter((file) => /ADR-0020.*置き換え/.test(statusOf(file)))
      .map((file) => `ADR-${file.slice(0, 4)}`);

    expect(replacing.filter((id) => statusOf(adr0020).includes(id))).not.toEqual([]);
  });
});

const nonProductionReadme = () =>
  readFileSync(join(REPO_ROOT, "packages/auth-client-non-production/README.md"), "utf8");
const sectionOf = (readme: string, heading: string) =>
  new RegExp(`^### ${heading}$[\\s\\S]*?(?=^##)`, "m").exec(readme)?.[0] ?? "";

describe("本番以外の package の README は、試験の環境と開発環境につなぐ方法を consumer に示す", () => {
  test("README は service key に触れない", () => {
    expect(nonProductionReadme()).not.toMatch(/service.?key/i);
  });

  test("試験の環境の変数の表は、TAIMEI_AUTH_SECRET を任意と示す (consumer は secret を渡さずに試験の環境を起動できる)", () => {
    expect(sectionOf(nonProductionReadme(), "起動")).toMatch(/^\| `TAIMEI_AUTH_SECRET` \| 任意/m);
  });

  test("arm64 の host の説明は、DOCKER_DEFAULT_PLATFORM が要るかどうかを示す (consumer は README で、arm64 の host の起動に足す設定を知る)", () => {
    expect(nonProductionReadme()).toMatch(/^- .*arm64.*DOCKER_DEFAULT_PLATFORM/m);
  });

  test("開発環境につなぐ節は、上書きの file の path と、それが要る Docker Compose の版の下限を示す", () => {
    const section = sectionOf(nonProductionReadme(), "開発環境につなぐ");

    expect(section).toContain("auth-client-non-production/compose.development.yml");
    expect(section).toMatch(/Docker Compose 2\.24/);
  });

  test("開発環境につなぐ節は、固定の値の file と、その変数名と、TypeScript から file を読む関数を示す (consumer は README で、値を読む方法を知る)", () => {
    const section = sectionOf(nonProductionReadme(), "開発環境につなぐ");
    const variables = parseEnv(
      readFileSync(
        join(REPO_ROOT, "packages/auth-client-non-production/development-environment.env"),
        "utf8",
      ),
    );

    expect(section).toContain("auth-client-non-production/development-environment.env");
    expect(section).toContain("parseEnv");
    for (const name of Object.keys(variables)) {
      expect(section).toContain(`\`${name}\``);
    }
  });
});
