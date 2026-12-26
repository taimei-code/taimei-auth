import { describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { Schema } from "effect";
import {
  decodeJson,
  decodeYaml,
  indexOfStepRunning,
  REPO_ROOT,
  readEnvFile,
  tempDirs,
  UnknownRecord,
} from "./config-invariant-helpers";
import { hostEnvironment } from "../../testing/host-environment";
import { readRepoFile, repoFiles } from "./source-scan";
import { TEST_AUTH_SECRET, TEST_MFA_TOTP_ENCRYPTION_KEYS } from "./test-env";
import { stepsOf, workflowFile } from "./workflow-file";

const NON_PRODUCTION_PACKAGE = "packages/auth-client-non-production";
const TEMPLATE_FILE = "compose.template.yml";
const TEMPLATE_PATH = `${NON_PRODUCTION_PACKAGE}/${TEMPLATE_FILE}`;
const OVERLAY_PATH = `${NON_PRODUCTION_PACKAGE}/compose.development.yml`;
const ENVIRONMENT_PATH = `${NON_PRODUCTION_PACKAGE}/development-environment.env`;
const IMAGE_WITH_DIGEST = `ghcr.io/taimei-code/taimei-auth-testing@sha256:${"a".repeat(64)}`;

const template = () => readRepoFile(TEMPLATE_PATH);

const Compose = Schema.Struct({
  services: Schema.Record(
    Schema.String,
    Schema.StructWithRest(
      Schema.Struct({
        image: Schema.optionalKey(Schema.String),
        platform: Schema.optionalKey(Schema.String),
        command: Schema.optionalKey(
          Schema.NullOr(Schema.Union([Schema.String, Schema.Array(Schema.String)])),
        ),
        networks: Schema.optionalKey(Schema.Unknown),
        environment: Schema.optionalKey(UnknownRecord),
        volumes: Schema.optionalKey(Schema.Array(Schema.Unknown)),
      }),
      [UnknownRecord],
    ),
  ),
  networks: Schema.optionalKey(
    Schema.Record(Schema.String, Schema.NullOr(Schema.Struct({ name: Schema.String }))),
  ),
  volumes: Schema.optionalKey(UnknownRecord),
});

const compose = (text: string) => decodeYaml(Compose, text);
const serviceOf = (text: string, name: string) => compose(text).services[name] ?? {};

const newDir = tempDirs();
const temporaryDir = (files?: Record<string, string>) => newDir("auth-client-", files);

const run = (command: string[], cwd = REPO_ROOT, env?: Record<string, string | undefined>) => {
  const result = Bun.spawnSync(command, { cwd, env: env ?? process.env });
  return {
    exitCode: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
};

const generateFragment = (...args: string[]) =>
  run(["bash", "scripts/generate-testing-fragment.sh", ...args]);

describe("断片の生成は、digest で固定した試験用の image だけを受ける", () => {
  test("digest の形の image を渡すと、template の auth ホストの image だけをその image に置き換えた断片を出す (smoke は image を上書きするので、ここで見る)", () => {
    const result = generateFragment(IMAGE_WITH_DIGEST);

    expect(result.exitCode).toBe(0);
    expect(serviceOf(result.stdout, "taimei-auth").image).toBe(IMAGE_WITH_DIGEST);
    expect(result.stdout).toBe(
      template().replace("__TAIMEI_AUTH_TESTING_IMAGE__", IMAGE_WITH_DIGEST),
    );
  });

  test.each([
    ["tag の形の image", ["ghcr.io/taimei-code/taimei-auth-testing:auth-client-v3.6.0"]],
    [
      "digest が 63 桁の image",
      [`ghcr.io/taimei-code/taimei-auth-testing@sha256:${"a".repeat(63)}`],
    ],
    ["別の repository の image", [`ghcr.io/taimei-code/other@sha256:${"a".repeat(64)}`]],
    ["image なし", []],
  ])("%s を渡すと、何も出さずに 0 以外で終わる", (_, args) => {
    const result = generateFragment(...args);

    expect(result.exitCode).not.toBe(0);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain(
      "expected ghcr.io/taimei-code/taimei-auth-testing@sha256:<digest>",
    );
  });
});

const fragmentPathOfPublishWorkflow = () => {
  const steps = stepsOf(workflowFile("publish-auth-client.yml"), "publish");
  const generation = steps[indexOfStepRunning(steps, "generate-testing-fragment.sh")];
  return /> (\S+)\s*$/.exec(generation?.run ?? "")?.[1] ?? "";
};

const TESTING_SERVER_FILES = ["server/testing/start-on-host.js", "server/web/dist/index.html"];

const publishTreeWith = (
  fragment: string | undefined,
  { testingServerFiles = TESTING_SERVER_FILES } = {},
) => {
  const root = temporaryDir();
  for (const file of repoFiles("packages/auth-client", NON_PRODUCTION_PACKAGE)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    copyFileSync(join(REPO_ROOT, file), join(root, file));
  }
  if (fragment !== undefined) writeFileSync(join(root, fragmentPathOfPublishWorkflow()), fragment);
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
  const result = run(["npm", "pack", "--dry-run", "--json", "--ignore-scripts"], dir);
  expect(result.exitCode).toBe(0);
  return decodeJson(PackedFiles, result.stdout)[0].files.map(({ path }) => path);
};

describe("publish の workflow が生成した断片を、本番以外の package が配る", () => {
  test.each([
    ["断片", "compose.yml"],
    ["まとめた試験用の server", "server/testing/start-on-host.js"],
  ])("%s は git の対象外 (git で管理せず、publish の時に生成する)", (_, file) => {
    expect(run(["git", "check-ignore", "-q", `${NON_PRODUCTION_PACKAGE}/${file}`]).exitCode).toBe(
      0,
    );
  });

  test("publish の workflow が生成する断片を置いて publish の準備をすると、npm pack の一覧は dist と、まとめた試験用の server と、git の対象の root の yml と env の file (template を除く) と、断片、CHANGELOG.md、README.md、package.json だけになる (手元に残った .env などを publish しない)", () => {
    const fragment = generateFragment(IMAGE_WITH_DIGEST).stdout;
    const dir = publishTreeWith(fragment);
    for (const name of [".env", "local.env", "docker-compose.override.yml"]) {
      writeFileSync(join(dir, name), "LOCAL=1\n");
    }
    const committed = repoFiles(
      `${NON_PRODUCTION_PACKAGE}/*.yml`,
      `${NON_PRODUCTION_PACKAGE}/*.env`,
    )
      .map((file) => basename(file))
      .filter((name) => name !== TEMPLATE_FILE);

    expect(run(["bun", "run", "prepublishOnly"], dir).exitCode).toBe(0);
    const paths = packedPaths(dir);

    expect(committed.sort()).toEqual(["compose.development.yml", "development-environment.env"]);
    expect(paths).toContain("dist/index.js");
    expect(paths.filter((path) => !path.startsWith("dist/")).sort()).toEqual(
      [
        "CHANGELOG.md",
        "README.md",
        "compose.yml",
        "package.json",
        ...TESTING_SERVER_FILES,
        ...committed,
      ].sort(),
    );
    expect(readFileSync(join(dir, "compose.yml"), "utf8")).toBe(fragment);
  });

  test.each([
    ["断片が無い", () => publishTreeWith(undefined)],
    ["断片が template のまま", () => publishTreeWith(template())],
    ...TESTING_SERVER_FILES.map(
      (missing) =>
        [
          `まとめた試験用の server の ${missing} が無い`,
          () =>
            publishTreeWith(generateFragment(IMAGE_WITH_DIGEST).stdout, {
              testingServerFiles: TESTING_SERVER_FILES.filter((file) => file !== missing),
            }),
        ] as const,
    ),
  ] as const)("%s と、publish の前の検査は build の前に 0 以外で終わる", (_, publishTree) => {
    const result = run(["bun", "run", "prepublishOnly"], publishTree());

    expect(result.exitCode).not.toBe(0);
    expect(`${result.stdout}${result.stderr}`).not.toContain("rm -rf dist");
  });
});

const CONSUMER_VARIABLES = {
  TAIMEI_AUTH_URL: "http://auth.example.localhost:3100",
  TAIMEI_AUTH_HOSTNAME: "auth.example.localhost",
  TAIMEI_AUTH_COOKIE_DOMAIN: "example.localhost",
  TAIMEI_AUTH_CONSUMER_ORIGINS: "http://app.example.localhost:3000",
  TAIMEI_AUTH_APP_NAME: "example",
};

const resolveConsumerCompose = (variables: Record<string, string>) => {
  const lines = Object.entries(variables).map(([name, value]) => `${name}=${value}\n`);
  const dir = temporaryDir({
    "taimei-auth.env": lines.join(""),
    "compose.yml": `include:\n  - path: ${JSON.stringify(join(REPO_ROOT, TEMPLATE_PATH))}\n    env_file: ./taimei-auth.env\n`,
  });
  const cleanEnv = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => !name.startsWith("TAIMEI_AUTH_") && !name.startsWith("COMPOSE_"),
    ),
  );
  return run(
    ["docker", "compose", "-f", join(dir, "compose.yml"), "config", "--format", "json"],
    dir,
    cleanEnv,
  );
};

describe("consumer は断片の変数を include の env_file で渡し、secret は渡さなくてよい", () => {
  test("secret 以外の必須の変数だけを渡して断片を include すると、compose の設定は解ける", () => {
    expect(resolveConsumerCompose(CONSUMER_VARIABLES)).toMatchObject({ exitCode: 0 });
  });

  test.each(
    Object.keys(CONSUMER_VARIABLES),
  )("secret 以外の必須の変数 %s を渡さないと、compose の設定は解けず、その変数の名前を出す", (name) => {
    const resolved = resolveConsumerCompose(
      Object.fromEntries(Object.entries(CONSUMER_VARIABLES).filter(([key]) => key !== name)),
    );

    expect(resolved.exitCode).not.toBe(0);
    expect(resolved.stderr).toContain(name);
  });

  test("本番以外の package の README の変数の表は、断片が参照する変数と同じで、すべて TAIMEI_AUTH_ で始まり、断片が値を求める変数だけを必須と書く", () => {
    const referenced = [...template().matchAll(/\$\{([A-Z_]+)(:?\?)?/g)];
    const requiredByFragment = Object.fromEntries(
      referenced.map(([, name]) => [
        name,
        referenced.some(([, other, guard]) => other === name && guard !== undefined),
      ]),
    );
    const readmeRows = Object.fromEntries(
      [
        ...readRepoFile(`${NON_PRODUCTION_PACKAGE}/README.md`).matchAll(
          /^\| `(TAIMEI_AUTH_[A-Z_]+)` \| (必須|任意)。/gm,
        ),
      ].map(([, name, requirement]) => [name, requirement === "必須"]),
    );

    expect(readmeRows).toEqual(requiredByFragment);
  });
});

describe("起動の command は、断片と同じ TAIMEI_AUTH_* から、断片の auth ホストと同じ環境変数を作る", () => {
  const LOCAL_DATABASE = "postgres://postgres@127.0.0.1:5432/auth";
  const withoutDatabase = ({ DATABASE_URL: _, ...rest }: Readonly<Record<string, unknown>>) => rest;

  test.each([
    ["必須の変数だけ", CONSUMER_VARIABLES],
    [
      "localhost で動かす時の空の cookie の domain",
      { ...CONSUMER_VARIABLES, TAIMEI_AUTH_COOKIE_DOMAIN: "" },
    ],
    [
      "任意の変数も",
      {
        ...CONSUMER_VARIABLES,
        TAIMEI_AUTH_PORT: "4100",
        TAIMEI_AUTH_SECRET: "another-secret-given-by-the-consumer",
      },
    ],
    ["空の任意の変数", { ...CONSUMER_VARIABLES, TAIMEI_AUTH_PORT: "", TAIMEI_AUTH_SECRET: "" }],
  ])("%s を渡すと、DB の接続先のほかは全部が等しい", (_, variables) => {
    const { services } = decodeJson(Compose, resolveConsumerCompose(variables).stdout);

    expect(
      withoutDatabase(hostEnvironment({ ...variables, DATABASE_URL: LOCAL_DATABASE })),
    ).toEqual(withoutDatabase(services["taimei-auth"]?.environment ?? {}));
  });
});

describe("断片は repo の試験の値を使い、DB と platform を断片の中で決める", () => {
  test.each([
    ["MFA の暗号鍵は、試験の鍵", `MFA_TOTP_ENCRYPTION_KEYS: ${TEST_MFA_TOTP_ENCRYPTION_KEYS}\n`],
    [
      "secret は、consumer が TAIMEI_AUTH_SECRET を渡せばその値、渡さなければ試験の secret",
      `AUTH_SECRET: \${TAIMEI_AUTH_SECRET:-${TEST_AUTH_SECRET}}\n`,
    ],
  ])("断片の %s", (_, line) => {
    expect(template()).toContain(line);
  });

  test("断片の Postgres は data を名前付き volume に置くので、down の後の up でも DB が残り、down -v で消える", () => {
    const postgres = serviceOf(template(), "taimei-auth-postgres");

    expect(postgres.volumes).toEqual(["taimei-auth-postgres-data:/var/lib/postgresql/data"]);
    expect(postgres).not.toHaveProperty("tmpfs");
    expect(Object.keys(compose(template()).volumes ?? {})).toEqual(["taimei-auth-postgres-data"]);
  });

  test("断片の auth ホストは env_file を持たない (本番以外の package の file を読まずに起動する)", () => {
    expect(serviceOf(template(), "taimei-auth")).not.toHaveProperty("env_file");
  });

  test("断片は auth ホストの platform を linux/amd64 に指定する (試験用の image は linux/amd64 だけの index で、arm64 の host の docker は platform の指定が無いと pull しない)", () => {
    expect(serviceOf(template(), "taimei-auth").platform).toBe("linux/amd64");
  });
});

describe("consumer は本番以外の package の上書きの file を 2 つ目の -f で足し、taimei-auth を開発環境への中継に差し替える", () => {
  test("上書きの file は変数を参照しない (consumer は断片の変数を include に閉じた env の file で渡すので、2 つ目の file からは見えない)", () => {
    expect(readRepoFile(OVERLAY_PATH)).not.toContain("$");
  });

  test("上書きの file が taimei-auth に設定するのは command、ports、depends_on、開発環境の network だけ (platform は断片の値が残り、healthy の待ちは開発環境が答えるまでの待ちになる)", () => {
    const relay = serviceOf(readRepoFile(OVERLAY_PATH), "taimei-auth");

    expect(Object.keys(relay).sort()).toEqual(["command", "depends_on", "networks", "ports"]);
    expect(relay.networks).toEqual({ "taimei-network": {} });
  });

  test("中継の宛先は、開発環境の compose が上書きの file と同じ名前の network に置いた service で、port はその service が待ち受ける port である (host の port に渡すと、同じ port で動く別の auth に黙ってつながる)", () => {
    const relay = serviceOf(readRepoFile(OVERLAY_PATH), "taimei-auth");
    const [host = "", port] = relay.command?.at(-1)?.split(":") ?? [];
    const devCompose = compose(readRepoFile("docker-compose.yml"));
    const target = devCompose.services[host];

    expect(Bun.YAML.parse(readRepoFile(OVERLAY_PATH))).toHaveProperty("networks", {
      "taimei-network": { name: "taimei-network", external: true },
    });
    expect(devCompose.networks?.["taimei-network"]?.name).toBe("taimei-network");
    expect(target?.networks).toHaveProperty(["taimei-network"]);
    expect(String(target?.environment?.PORT)).toBe(port);
  });
});

describe("開発環境の固定の値は本番以外の package の 1 つの file に置き、開発環境の compose と consumer の app が同じ file から読む", () => {
  const variables = () => readEnvFile(join(REPO_ROOT, ENVIRONMENT_PATH));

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
