import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { REPO_ROOT } from "./config-invariant-helpers";

const SDK_NAME = "@taimei-code/auth-client";
const NON_PRODUCTION_NAME = "@taimei-code/auth-client-non-production";
const DEPENDENCY_FIELDS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
] as const;

type PackageJson = { version: string } & Partial<
  Record<(typeof DEPENDENCY_FIELDS)[number], Record<string, string>>
>;

const readPackageJsonOf = (dir: string) =>
  JSON.parse(readFileSync(join(REPO_ROOT, "packages", dir, "package.json"), "utf8")) as PackageJson;

const sdkPackageJson = () => readPackageJsonOf("auth-client");
const nonProductionPackageJson = () => readPackageJsonOf("auth-client-non-production");

const CODE_IN_MARKDOWN = /```[\s\S]*?```|`[^`\n]+`/g;

describe("本番以外のものは、SDK と同じ版の本番以外の package でも取れる", () => {
  test("本番以外の package の実行時の export は SDK の /testing と同じで、同じ値を返す", async () => {
    const sdkTesting = await import(`${SDK_NAME}/testing`);
    const nonProduction = await import("@taimei-code/auth-client-non-production");
    const devHome = {
      authBaseUrl: "http://auth.example.localhost:3100",
      service: "example-service",
      returnTo: "http://app.example.localhost:3001/current-page",
    };

    expect(Object.keys(nonProduction).sort()).toEqual(Object.keys(sdkTesting).sort());
    expect(Object.keys(nonProduction)).toEqual(
      expect.arrayContaining([
        "createTestingClient",
        "buildDevHomeUrl",
        "DEV_HOME_PATH",
        "TESTING_PATH",
      ]),
    );
    expect(nonProduction.DEV_HOME_PATH).toBe(sdkTesting.DEV_HOME_PATH);
    expect(nonProduction.TESTING_PATH).toBe(sdkTesting.TESTING_PATH);
    expect(nonProduction.buildDevHomeUrl(devHome)).toBe(sdkTesting.buildDevHomeUrl(devHome));
  });

  test("本番以外の package の版は SDK の版と同じで、SDK の版は 6.7.0 以降である (試験の環境と本番の client を同じ版で動かすため)", () => {
    const sdkVersion = sdkPackageJson().version;

    expect(nonProductionPackageJson().version).toBe(sdkVersion);
    expect(Bun.semver.satisfies(sdkVersion, ">=6.7.0")).toBe(true);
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
  test("試験の環境の変数の表は TAIMEI_AUTH_SERVICE_KEY を持たず、service key を読む file を示す", () => {
    const readme = nonProductionReadme();

    expect(readme).not.toMatch(/^\| `TAIMEI_AUTH_SERVICE_KEY` \|/m);
    expect(readme).toContain("`service-key.env`");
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
        join(REPO_ROOT, "packages/auth-client/testing/development-environment.env"),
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
