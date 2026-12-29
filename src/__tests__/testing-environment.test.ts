import { describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { Schema, SchemaAST } from "effect";
import { GivenByConsumer, hostEnvironment } from "../../testing/host-environment";
import { decodeJson, REPO_ROOT, readEnvFile, tempDirs } from "./config-invariant-helpers";
import { readRepoFile, repoFiles } from "./source-scan";
import { TEST_AUTH_SECRET, TEST_MFA_TOTP_ENCRYPTION_KEYS } from "./test-env";

const NON_PRODUCTION_PACKAGE = "packages/auth-client-non-production";
const ENVIRONMENT_FILE = "development-environment.env";
const TESTING_SERVER_FILES = ["server/testing/start-on-host.js", "server/web/dist/index.html"];

const newDir = tempDirs();

const run = (command: string[], cwd = REPO_ROOT) => {
  const { exitCode, stdout } = Bun.spawnSync(command, { cwd });
  return { exitCode, stdout: stdout.toString() };
};

const publishTreeWith = (testingServerFiles: readonly string[]) => {
  const root = newDir("auth-client-");
  for (const file of repoFiles("packages/auth-client", NON_PRODUCTION_PACKAGE)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    copyFileSync(join(REPO_ROOT, file), join(root, file));
  }
  symlinkSync(join(REPO_ROOT, "node_modules"), join(root, "node_modules"));
  const dir = join(root, NON_PRODUCTION_PACKAGE);
  for (const file of testingServerFiles) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), "bundled");
  }
  return dir;
};

const PackedFiles = Schema.Tuple([
  Schema.Struct({ files: Schema.Array(Schema.Struct({ path: Schema.String })) }),
]);

const packedPaths = (dir: string) => {
  const { exitCode, stdout } = run(["npm", "pack", "--dry-run", "--json", "--ignore-scripts"], dir);
  expect(exitCode).toBe(0);
  return decodeJson(PackedFiles, stdout)[0].files.map(({ path }) => path);
};

describe("本番以外の package は、試験用の server を command だけで配る", () => {
  test("まとめた試験用の server は git の対象外 (git で管理せず、publish の時に生成する)", () => {
    expect(
      run(["git", "check-ignore", "-q", `${NON_PRODUCTION_PACKAGE}/${TESTING_SERVER_FILES[0]}`])
        .exitCode,
    ).toBe(0);
  });

  test("publish の準備をすると、npm pack の一覧は dist と、まとめた試験用の server と、開発環境の固定の値の file、CHANGELOG.md、README.md、package.json だけになる (手元に残った .env や compose の file を publish しない)", () => {
    const dir = publishTreeWith(TESTING_SERVER_FILES);
    for (const name of [".env", "local.env", "compose.yml", "docker-compose.override.yml"]) {
      writeFileSync(join(dir, name), "LOCAL=1\n");
    }

    expect(run(["bun", "run", "prepublishOnly"], dir).exitCode).toBe(0);
    const paths = packedPaths(dir);

    expect(paths).toContain("dist/index.js");
    expect(paths.filter((path) => !path.startsWith("dist/")).sort()).toEqual(
      [
        "CHANGELOG.md",
        "README.md",
        ENVIRONMENT_FILE,
        "package.json",
        ...TESTING_SERVER_FILES,
      ].sort(),
    );
  });

  test.each(TESTING_SERVER_FILES)(
    "まとめた試験用の server の %s が無いと、publish の前の検査は 0 以外で終わる",
    (missing) => {
      const dir = publishTreeWith(TESTING_SERVER_FILES.filter((file) => file !== missing));

      expect(run(["bun", "run", "prepublishOnly"], dir).exitCode).not.toBe(0);
    },
  );

  test("repo の本番以外の package に、compose の file が無い (consumer に配る起動の方法は command の 1 つ)", () => {
    expect(repoFiles(`${NON_PRODUCTION_PACKAGE}/*.yml`).map((file) => basename(file))).toEqual([]);
  });
});

const REQUIRED = {
  DATABASE_URL: "postgres://postgres@127.0.0.1:5432/auth",
  TAIMEI_AUTH_URL: "http://auth.example.localhost:3100",
  TAIMEI_AUTH_COOKIE_DOMAIN: "example.localhost",
  TAIMEI_AUTH_CONSUMER_ORIGINS: "http://app.example.localhost:3000",
  TAIMEI_AUTH_APP_NAME: "example",
};

const SERVER_ENVIRONMENT = {
  APP_ENV: "test",
  DATABASE_URL: REQUIRED.DATABASE_URL,
  PORT: "3100",
  AUTH_SERVICE_URL: REQUIRED.TAIMEI_AUTH_URL,
  AUTH_COOKIE_DOMAIN: REQUIRED.TAIMEI_AUTH_COOKIE_DOMAIN,
  AUTH_TRUSTED_ORIGINS: `${REQUIRED.TAIMEI_AUTH_URL},${REQUIRED.TAIMEI_AUTH_CONSUMER_ORIGINS}`,
  AUTH_SECRET: TEST_AUTH_SECRET,
  AUTH_TRUSTED_PROXY_HOPS: "0",
  APP_NAME: REQUIRED.TAIMEI_AUTH_APP_NAME,
  MFA_TOTP_ENCRYPTION_KEYS: TEST_MFA_TOTP_ENCRYPTION_KEYS,
};

describe("起動の command は、consumer が渡す変数から、server の環境変数を作る", () => {
  test.each<[string, Readonly<Record<string, string>>, Readonly<Record<string, string>>]>([
    ["必須の変数だけを渡すと、残りは repo の試験の値になる", {}, {}],
    [
      "localhost で動かす時は、cookie の domain を空にできる",
      { TAIMEI_AUTH_COOKIE_DOMAIN: "" },
      { AUTH_COOKIE_DOMAIN: "" },
    ],
    [
      "任意の変数を渡すと、その値になる",
      { TAIMEI_AUTH_PORT: "4100", TAIMEI_AUTH_SECRET: "another-secret-given-by-the-consumer" },
      { PORT: "4100", AUTH_SECRET: "another-secret-given-by-the-consumer" },
    ],
    [
      "任意の変数を空で渡すと、既定の値になる",
      { TAIMEI_AUTH_PORT: "", TAIMEI_AUTH_SECRET: "" },
      {},
    ],
  ])("%s", (_, given, changed) => {
    expect(hostEnvironment({ ...REQUIRED, ...given })).toEqual({
      ...SERVER_ENVIRONMENT,
      ...changed,
    });
  });

  test("本番以外の package の README の変数の表は、command が読む変数と同じで、必須と任意の別も同じである", () => {
    const readmeRows = Object.fromEntries(
      [
        ...readRepoFile(`${NON_PRODUCTION_PACKAGE}/README.md`).matchAll(
          /^\| `(DATABASE_URL|TAIMEI_AUTH_[A-Z_]+)` \| (必須|任意)。/gm,
        ),
      ].map(([, name, requirement]) => [name, requirement === "必須"]),
    );

    expect(readmeRows).toEqual(
      Object.fromEntries(
        Object.entries(GivenByConsumer.fields).map(([name, { ast }]) => [
          name,
          !SchemaAST.isOptional(ast),
        ]),
      ),
    );
  });
});

describe("開発環境の固定の値は本番以外の package の 1 つの file に置き、開発環境の compose と consumer の app が同じ file から読む", () => {
  const variables = () => readEnvFile(join(REPO_ROOT, NON_PRODUCTION_PACKAGE, ENVIRONMENT_FILE));

  test("file は値を変数の参照なしで直に書き、信頼する origin の一覧は同じ file の consumer の origin と auth の住所を並べたものと等しい (Compose は env_file の中の変数の参照を file の前の行より先に shell と .env から埋めるので、参照すると開発者の手元の値で一覧だけが変わる)", () => {
    const values = variables();

    expect(Object.keys(values)).toEqual([
      "AUTH_SERVICE_URL",
      "AUTH_COOKIE_DOMAIN",
      "AUTH_CONSUMER_ORIGIN",
      "AUTH_TRUSTED_ORIGINS",
    ]);
    expect(Object.values(values).join("\n")).not.toContain("$");
    expect(values.AUTH_TRUSTED_ORIGINS).toBe(
      `${values.AUTH_CONSUMER_ORIGIN},${values.AUTH_SERVICE_URL}`,
    );
  });

  test("auth の住所と consumer の origin は path の無い origin で、どちらも cookie の domain の subdomain である (auth と consumer が subdomain をまたいで cookie を共有するため)", () => {
    const values = variables();

    for (const origin of [values.AUTH_SERVICE_URL, values.AUTH_CONSUMER_ORIGIN]) {
      const url = new URL(origin ?? "");
      expect(url.origin).toBe(origin ?? "");
      expect(url.hostname).toEndWith(`.${values.AUTH_COOKIE_DOMAIN}`);
    }
  });
});
