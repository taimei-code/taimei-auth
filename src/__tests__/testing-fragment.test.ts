import { afterEach, describe, expect, test } from "bun:test";
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { Schema } from "effect";
import { AUTH_SECRET_MIN_LENGTH } from "../auth-secret";
import {
  decodeJson,
  decodeYaml,
  indexOfStepRunning,
  REPO_ROOT,
  readEnvFile,
  readWorkflow,
  UnknownRecord,
} from "./config-invariant-helpers";
import { repoFiles } from "./source-scan";
import { TEST_AUTH_SECRET, TEST_MFA_TOTP_ENCRYPTION_KEYS } from "./test-env";

const GENERATE_FRAGMENT_SCRIPT = join(REPO_ROOT, "scripts/generate-testing-fragment.sh");
const NON_PRODUCTION_DIR = join(REPO_ROOT, "packages/auth-client-non-production");
const TEMPLATE_PATH = "packages/auth-client-non-production/compose.template.yml";
const FRAGMENT_PATH = "packages/auth-client-non-production/compose.yml";
const PLACEHOLDER = "__TAIMEI_AUTH_TESTING_IMAGE__";
const IMAGE_WITH_DIGEST = `ghcr.io/taimei-code/taimei-auth-testing@sha256:${"a".repeat(64)}`;
const EXPECTED_IMAGE_FORM = "expected ghcr.io/taimei-code/taimei-auth-testing@sha256:<digest>";

const template = () => readFileSync(join(REPO_ROOT, TEMPLATE_PATH), "utf8");

const ComposeServices = Schema.Struct({
  services: Schema.Record(
    Schema.String,
    Schema.Struct({
      env_file: Schema.optionalKey(Schema.Union([Schema.String, Schema.Array(Schema.String)])),
      platform: Schema.optionalKey(Schema.String),
    }),
  ),
});

const composeService = (composePath: string, service: string) =>
  decodeYaml(ComposeServices, readFileSync(join(REPO_ROOT, composePath), "utf8")).services[
    service
  ] ?? {};

const PackedFiles = Schema.Tuple([
  Schema.Struct({ files: Schema.Array(Schema.Struct({ path: Schema.String })) }),
]);

const TemplatedAuthHost = Schema.Struct({
  services: Schema.Struct({
    "taimei-auth": Schema.Struct({ image: Schema.optionalKey(Schema.String) }),
  }),
});

const TemplatedPostgres = Schema.Struct({
  services: Schema.Struct({
    "taimei-auth-postgres": Schema.Struct({
      volumes: Schema.optionalKey(Schema.Array(Schema.String)),
      tmpfs: Schema.optionalKey(Schema.Unknown),
    }),
  }),
  volumes: Schema.optionalKey(UnknownRecord),
});

const ResolvedConsumerCompose = Schema.Struct({
  services: Schema.Struct({
    "taimei-auth": Schema.Struct({
      environment: Schema.Struct({ AUTH_SECRET: Schema.optionalKey(Schema.String) }),
    }),
  }),
});

const DevelopmentOverlay = Schema.Struct({
  services: Schema.Record(
    Schema.String,
    Schema.StructWithRest(
      Schema.Struct({
        command: Schema.optionalKey(Schema.Array(Schema.String)),
        networks: Schema.optionalKey(UnknownRecord),
        platform: Schema.optionalKey(Schema.String),
      }),
      [UnknownRecord],
    ),
  ),
  networks: Schema.optionalKey(
    Schema.Record(
      Schema.String,
      Schema.Struct({
        name: Schema.optionalKey(Schema.String),
        external: Schema.optionalKey(Schema.Boolean),
      }),
    ),
  ),
});

const DevEnvironmentCompose = Schema.Struct({
  services: Schema.Record(
    Schema.String,
    Schema.Struct({
      networks: Schema.optionalKey(
        Schema.Union([Schema.mutable(Schema.Array(Schema.String)), UnknownRecord]),
      ),
      environment: Schema.optionalKey(UnknownRecord),
    }),
  ),
  networks: Schema.optionalKey(
    Schema.Record(
      Schema.String,
      Schema.NullOr(Schema.Struct({ name: Schema.optionalKey(Schema.String) })),
    ),
  ),
});

const PublishWorkflow = Schema.Struct({
  jobs: Schema.Struct({
    publish: Schema.optionalKey(
      Schema.Struct({
        steps: Schema.optionalKey(
          Schema.Array(Schema.Struct({ run: Schema.optionalKey(Schema.String) })),
        ),
      }),
    ),
  }),
});

const run = (command: string[], cwd = REPO_ROOT) => {
  const result = Bun.spawnSync(command, { cwd });
  return {
    exitCode: result.exitCode,
    stdout: result.stdout.toString(),
    combinedOutput: `${result.stdout.toString()}${result.stderr.toString()}`,
    stderr: result.stderr.toString(),
  };
};

const generateFragment = (...args: string[]) => run(["bash", GENERATE_FRAGMENT_SCRIPT, ...args]);

const packageDirs: string[] = [];

afterEach(() => {
  for (const dir of packageDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const packageDirWithFragment = (fragment: string | undefined) => {
  const dir = mkdtempSync(join(tmpdir(), "auth-client-package-"));
  packageDirs.push(dir);
  copyFileSync(join(NON_PRODUCTION_DIR, "package.json"), join(dir, "package.json"));
  if (fragment !== undefined) {
    writeFileSync(join(dir, "compose.yml"), fragment);
  }
  return dir;
};

const nonProductionPackageDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "auth-client-package-"));
  packageDirs.push(dir);
  cpSync(NON_PRODUCTION_DIR, dir, {
    recursive: true,
    filter: (source) => basename(source) !== "node_modules",
  });
  writeFileSync(join(dir, "compose.yml"), generateFragment(IMAGE_WITH_DIGEST).stdout);
  return dir;
};

const packedPaths = (dir: string) => {
  const result = run(["npm", "pack", "--dry-run", "--json", "--ignore-scripts"], dir);
  expect(result.exitCode).toBe(0);
  return decodeJson(PackedFiles, result.stdout)[0].files.map(({ path }) => path);
};

describe("断片の生成は、digest で固定した試験用の image だけを受ける", () => {
  test("digest の形の image を渡すと、template の image をその image に置き換えた断片を出す", () => {
    const result = generateFragment(IMAGE_WITH_DIGEST);

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe(template().replace(PLACEHOLDER, IMAGE_WITH_DIGEST));
    expect(result.stdout).not.toContain(PLACEHOLDER);
  });

  test("template の auth ホストの image は、生成が置き換える placeholder である (smoke は image を override で与えるので、placeholder の崩れを見ない)", () => {
    const fragment = decodeYaml(TemplatedAuthHost, template());

    expect(fragment.services["taimei-auth"].image).toBe(PLACEHOLDER);
  });

  test("tag の形の image を渡すと、何も出さずに 0 以外で終わる", () => {
    const result = generateFragment("ghcr.io/taimei-code/taimei-auth-testing:auth-client-v3.6.0");

    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain(EXPECTED_IMAGE_FORM);
    expect(result.stdout).toBe("");
  });

  test.each([
    ["digest が 63 桁", `ghcr.io/taimei-code/taimei-auth-testing@sha256:${"a".repeat(63)}`],
    ["別の repository", `ghcr.io/taimei-code/other@sha256:${"a".repeat(64)}`],
  ])("%s の image を渡すと、0 以外で終わる", (_, image) => {
    const result = generateFragment(image);

    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain(EXPECTED_IMAGE_FORM);
  });

  test("image を渡さないと、0 以外で終わる", () => {
    const result = generateFragment();

    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain(EXPECTED_IMAGE_FORM);
  });
});

describe("digest の無い断片は publish しない", () => {
  test.each([
    ["断片が無い", undefined],
    ["template のままの断片", template()],
  ])("%s と、prepublishOnly は build の前に 0 以外で終わる", (_, fragment) => {
    const dir = packageDirWithFragment(fragment);
    const result = run(["bun", "run", "prepublishOnly"], dir);

    expect(result.exitCode).not.toBe(0);
    expect(run(["bun", "run", "check:testing-fragment"], dir).exitCode).not.toBe(0);
    expect(result.combinedOutput).not.toContain("rm -rf dist");
  });

  test("生成した断片は、publish の前の検査を通る", () => {
    const dir = packageDirWithFragment(generateFragment(IMAGE_WITH_DIGEST).stdout);

    expect(run(["bun", "run", "check:testing-fragment"], dir).exitCode).toBe(0);
  });
});

describe("断片は git で管理せず、本番以外の package に入れる", () => {
  test("生成した断片は git の対象外で、template は git の対象", () => {
    expect(run(["git", "check-ignore", "-q", FRAGMENT_PATH]).exitCode).toBe(0);
    expect(run(["git", "check-ignore", "-q", TEMPLATE_PATH]).exitCode).toBe(1);
  });
});

describe("consumer が書く設定は TAIMEI_AUTH_* だけで、DB は断片の中に閉じる", () => {
  test("断片の DATABASE_URL は、断片の Postgres を指す", () => {
    expect(template()).toMatch(/DATABASE_URL: postgres:\/\/[^\s]*@taimei-auth-postgres:5432\//);
  });

  test("断片の Postgres は data を名前付き volume に置くので、down の後の up でも DB が残り、down -v で消える", () => {
    const fragment = decodeYaml(TemplatedPostgres, template());
    const postgres = fragment.services["taimei-auth-postgres"];

    expect(postgres.volumes).toEqual(["taimei-auth-postgres-data:/var/lib/postgresql/data"]);
    expect(postgres.tmpfs).toBeUndefined();
    expect(Object.keys(fragment.volumes ?? {})).toEqual(["taimei-auth-postgres-data"]);
  });

  test("断片が参照する変数は、すべて TAIMEI_AUTH_ で始まる", () => {
    const variables = [...template().matchAll(/\$\{([A-Z_]+)/g)].map(([, name]) => name);

    expect(variables.length).toBeGreaterThan(0);
    expect(variables.filter((name) => !name?.startsWith("TAIMEI_AUTH_"))).toEqual([]);
  });
});

const SERVICE_KEY_FILE = "service-key.env";

describe("consumer と共有する service key は、本番以外の package に同梱する 1 つの file に置く", () => {
  test("service key の file は git に無視されない", () => {
    expect(run(["git", "check-ignore", "-q", SERVICE_KEY_FILE], NON_PRODUCTION_DIR).exitCode).toBe(
      1,
    );
  });

  test("service key の file は AUTH_SERVICE_KEY=<値> の 1 行だけを持ち、値は compose の env_file と wrangler の env-file の quote と展開に触れない文字だけでできている", () => {
    expect(readFileSync(join(NON_PRODUCTION_DIR, SERVICE_KEY_FILE), "utf8")).toMatch(
      /^AUTH_SERVICE_KEY=[A-Za-z0-9._-]+\n$/,
    );
  });

  test("断片は AUTH_SERVICE_KEY を変数にも environment にも持たない (consumer の変数を求めず、environment の値は env_file の本番以外の package の file の値に勝つため)", () => {
    expect(template()).not.toContain("AUTH_SERVICE_KEY");
  });

  test("開発環境の compose と断片は、service key を同じ本番以外の package の file から読む (相対の env_file は、その compose の file の dir から解決される)", () => {
    const lastEnvFile = (composePath: string, service: string) => {
      const envFile = [composeService(composePath, service).env_file ?? []].flat().at(-1) ?? "";
      return resolve(REPO_ROOT, dirname(composePath), envFile);
    };

    expect(lastEnvFile(TEMPLATE_PATH, "taimei-auth")).toBe(
      join(NON_PRODUCTION_DIR, SERVICE_KEY_FILE),
    );
    expect(lastEnvFile("docker-compose.yml", "auth-service")).toBe(
      join(NON_PRODUCTION_DIR, SERVICE_KEY_FILE),
    );
  });
});

describe("本番以外の package は、package.json の files に名前を書いた file だけを配る (手元に残った .env などを publish しない)", () => {
  test("root に置いた files に名前の無い yml と env の file は、.env を含めて npm pack の一覧に入らず、template も入らない", () => {
    const dir = nonProductionPackageDir();
    for (const name of [".env", "local.env", "docker-compose.override.yml"]) {
      writeFileSync(join(dir, name), "LOCAL=1\n");
    }

    const paths = packedPaths(dir);

    expect(
      paths.filter((path) =>
        [".env", "local.env", "docker-compose.override.yml", basename(TEMPLATE_PATH)].includes(
          path,
        ),
      ),
    ).toEqual([]);
  });

  test("npm pack の一覧は、dist と、git の対象の root の yml と env の file (template を除く) と、生成した断片と、CHANGELOG.md、README.md、package.json だけである (files に書き忘れた file は一覧に無いので落ちる)", () => {
    const paths = packedPaths(nonProductionPackageDir());
    const committedFiles = repoFiles(
      "packages/auth-client-non-production/*.yml",
      "packages/auth-client-non-production/*.env",
    )
      .map((file) => basename(file))
      .filter((name) => name !== basename(TEMPLATE_PATH));

    expect(committedFiles.length).toBeGreaterThanOrEqual(3);
    expect(paths).toContain("dist/index.js");
    expect(paths.filter((path) => !path.startsWith("dist/")).sort()).toEqual(
      ["CHANGELOG.md", "README.md", "compose.yml", "package.json", ...committedFiles].sort(),
    );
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
  const dir = mkdtempSync(join(tmpdir(), "auth-client-consumer-"));
  packageDirs.push(dir);
  writeFileSync(
    join(dir, "taimei-auth.env"),
    Object.entries(variables)
      .map(([name, value]) => `${name}=${value}\n`)
      .join(""),
  );
  writeFileSync(
    join(dir, "compose.yml"),
    `include:\n  - path: ${JSON.stringify(join(REPO_ROOT, TEMPLATE_PATH))}\n    env_file: ./taimei-auth.env\n`,
  );
  const spawned = Bun.spawnSync(
    ["docker", "compose", "-f", join(dir, "compose.yml"), "config", "--format", "json"],
    {
      cwd: dir,
      env: Object.fromEntries(
        Object.entries(process.env).filter(
          ([name]) => !name.startsWith("TAIMEI_AUTH_") && !name.startsWith("COMPOSE_"),
        ),
      ),
    },
  );
  const result = {
    exitCode: spawned.exitCode,
    stdout: spawned.stdout.toString(),
    stderr: spawned.stderr.toString(),
  };
  return {
    exitCode: result.exitCode,
    stderr: result.stderr,
    authSecret:
      result.exitCode === 0
        ? decodeJson(ResolvedConsumerCompose, result.stdout).services["taimei-auth"].environment
            .AUTH_SECRET
        : undefined,
  };
};

describe("consumer は断片の変数を include の env_file で渡し、secret は渡さなくてよい", () => {
  test("secret を渡さずに断片を include すると、compose の設定は解け、auth ホストの secret は起動の下限の長さを満たす", () => {
    const resolved = resolveConsumerCompose(CONSUMER_VARIABLES);

    expect(resolved).toMatchObject({ exitCode: 0 });
    expect(resolved.authSecret?.length ?? 0).toBeGreaterThanOrEqual(AUTH_SECRET_MIN_LENGTH);
  });

  test("secret を渡すと、auth ホストの secret はその値になる", () => {
    const secret = "consumer-chosen-secret-for-the-testing-environment";
    const resolved = resolveConsumerCompose({ ...CONSUMER_VARIABLES, TAIMEI_AUTH_SECRET: secret });

    expect(resolved).toMatchObject({ exitCode: 0, authSecret: secret });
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
});

describe("本番以外の package の README の変数の表は、断片が consumer に求める変数と、その必須と任意を写す", () => {
  test("表の変数は断片が参照する変数と同じで、断片が値を求める変数だけを必須と書く", () => {
    const referenced = [...template().matchAll(/\$\{(TAIMEI_AUTH_[A-Z_]+)(:?\?)?/g)];
    const requiredByFragment = Object.fromEntries(
      referenced.map(([, name]) => [
        name,
        referenced.some(([, other, guard]) => other === name && guard !== undefined),
      ]),
    );
    const readmeRows = Object.fromEntries(
      [
        ...readFileSync(
          join(REPO_ROOT, "packages/auth-client-non-production/README.md"),
          "utf8",
        ).matchAll(/^\| `(TAIMEI_AUTH_[A-Z_]+)` \| (必須|任意)。/gm),
      ].map(([, name, requirement]) => [name, requirement === "必須"]),
    );

    expect(readmeRows).toEqual(requiredByFragment);
  });
});

describe("断片は repo の試験の値を使う", () => {
  test("断片の MFA の暗号鍵は、repo の試験の鍵と同じ値である", () => {
    expect(template()).toContain(`MFA_TOTP_ENCRYPTION_KEYS: ${TEST_MFA_TOTP_ENCRYPTION_KEYS}\n`);
  });

  test("consumer が secret を渡さない時の断片の secret は、repo の試験の secret と同じ値である", () => {
    expect(template()).toContain(`AUTH_SECRET: \${TAIMEI_AUTH_SECRET:-${TEST_AUTH_SECRET}}\n`);
  });
});

const DEVELOPMENT_OVERLAY_FILE = "compose.development.yml";
const DEVELOPMENT_OVERLAY_PATH = `packages/auth-client-non-production/${DEVELOPMENT_OVERLAY_FILE}`;

type ComposeNetworks = (typeof DevEnvironmentCompose.Type.services)[string]["networks"];

const developmentOverlayText = () =>
  readFileSync(join(REPO_ROOT, DEVELOPMENT_OVERLAY_PATH), "utf8");
const developmentOverlay = () => decodeYaml(DevelopmentOverlay, developmentOverlayText());
const networkKeys = (networks: ComposeNetworks | undefined) =>
  Array.isArray(networks) ? networks : Object.keys(networks ?? {});
const networkNames = (
  keys: readonly string[],
  networks: Readonly<Record<string, { readonly name?: string } | null>> = {},
) => keys.map((key) => networks[key]?.name ?? key);
const RELAY_ADDRESS = /^(.+):(\d+)$/;
const relayAddressOf = (overlay: typeof DevelopmentOverlay.Type) => {
  const [, host = "", port = ""] =
    RELAY_ADDRESS.exec(overlay.services["taimei-auth"]?.command?.at(-1) ?? "") ?? [];
  return { host, port };
};

describe("consumer は本番以外の package の上書きの file を 2 つ目の -f で足し、taimei-auth を開発環境への中継に差し替える", () => {
  test("上書きの file は git の対象である", () => {
    expect(
      run(["git", "check-ignore", "-q", DEVELOPMENT_OVERLAY_FILE], NON_PRODUCTION_DIR).exitCode,
    ).toBe(1);
  });

  test("上書きの file は、consumer の compose が足した ports と depends_on を !reset で消し、command を !override で置き換える (tag の無い値は consumer の値と merge され、残る)", () => {
    const text = developmentOverlayText();

    expect(text).toMatch(/^ {4}ports: !reset /m);
    expect(text).toMatch(/^ {4}depends_on: !reset /m);
    expect(text).toMatch(/^ {4}command: !override /m);
  });

  test("上書きの file は変数を参照しない (consumer は断片の変数を include に閉じた env の file で渡すので、2 つ目の file からは見えない)", () => {
    expect(developmentOverlayText()).not.toContain("$");
  });

  test("上書きの file は taimei-auth の名前、別名、environment、health check を設定し直さない (consumer の healthy の待ちが、開発環境が答えるまでの待ちになる)", () => {
    const relay = developmentOverlay().services["taimei-auth"];

    expect(relay).toBeDefined();
    expect(
      Object.keys(relay ?? {}).filter((key) =>
        ["environment", "env_file", "healthcheck"].includes(key),
      ),
    ).toEqual([]);
    expect(Object.keys(relay?.networks ?? {})).not.toContain("default");
  });

  test("中継の宛先は、開発環境の compose が上書きの file と同じ名前の network に置いた service で、port はその service が待ち受ける port である (host の port に渡すと、同じ port で動く別の auth に黙ってつながる)", () => {
    const overlay = developmentOverlay();
    const { host, port } = relayAddressOf(overlay);
    const devCompose = decodeYaml(
      DevEnvironmentCompose,
      readFileSync(join(REPO_ROOT, "docker-compose.yml"), "utf8"),
    );
    const target = devCompose.services[host];
    const targetNetworkNames = networkNames(networkKeys(target?.networks), devCompose.networks);
    const externalNetworkNames = Object.values(overlay.networks ?? {})
      .filter((network) => network.external === true)
      .map((network) => network.name);

    const relayNetworkNames = networkNames(
      Object.keys(overlay.services["taimei-auth"]?.networks ?? {}),
      overlay.networks,
    );

    expect(target).toBeDefined();
    expect(externalNetworkNames.length).toBeGreaterThan(0);
    expect(relayNetworkNames).toEqual<unknown>(expect.arrayContaining(externalNetworkNames));
    expect(targetNetworkNames).toEqual<unknown>(expect.arrayContaining(externalNetworkNames));
    expect(String(target?.environment?.PORT)).toBe(port);
  });
});

const DEVELOPMENT_ENVIRONMENT_FILE = "development-environment.env";

describe("開発環境の固定の値は本番以外の package の 1 つの file に置き、開発環境の compose と consumer の app が同じ file から読む", () => {
  test("固定の値の file は git の対象である (consumer は node_modules の中の file を読む)", () => {
    expect(
      run(["git", "check-ignore", "-q", DEVELOPMENT_ENVIRONMENT_FILE], NON_PRODUCTION_DIR).exitCode,
    ).toBe(1);
  });

  test("file は値を変数の参照なしで直に書き、信頼する origin の一覧は同じ file の consumer の origin と auth の住所を並べたものと等しい (Compose は env_file の中の変数の参照を file の前の行より先に shell と .env から埋めるので、参照すると開発者の手元の値で一覧だけが変わる)", () => {
    const variables = readEnvFile(join(NON_PRODUCTION_DIR, DEVELOPMENT_ENVIRONMENT_FILE));

    expect(Object.keys(variables)).toEqual([
      "AUTH_SERVICE_URL",
      "AUTH_COOKIE_DOMAIN",
      "AUTH_CONSUMER_ORIGIN",
      "AUTH_TRUSTED_ORIGINS",
    ]);
    expect(Object.values(variables).join("\n")).not.toContain("$");
    expect(variables.AUTH_TRUSTED_ORIGINS).toBe(
      `${variables.AUTH_CONSUMER_ORIGIN},${variables.AUTH_SERVICE_URL}`,
    );
  });

  test("auth の住所と consumer の origin は path の無い origin で、どちらも cookie の domain の subdomain である (auth と consumer が subdomain をまたいで cookie を共有するため)", () => {
    const variables = readEnvFile(join(NON_PRODUCTION_DIR, DEVELOPMENT_ENVIRONMENT_FILE));

    for (const origin of [variables.AUTH_SERVICE_URL, variables.AUTH_CONSUMER_ORIGIN]) {
      const url = new URL(origin ?? "");
      expect(url.origin).toBe(origin ?? "");
      expect(url.hostname.endsWith(`.${variables.AUTH_COOKIE_DOMAIN}`)).toBe(true);
    }
  });
});

const TESTING_IMAGE_PLATFORM = "linux/amd64";

describe("arm64 の host の docker も、断片のとおりに試験用の image を pull する", () => {
  test("断片は auth ホストの platform を linux/amd64 に指定する (試験用の image は linux/amd64 だけの index で、arm64 の host の docker は platform の指定が無いと pull しない)", () => {
    expect(composeService(TEMPLATE_PATH, "taimei-auth").platform).toBe(TESTING_IMAGE_PLATFORM);
  });

  test("上書きの file を足しても、auth ホストの platform は linux/amd64 のまま (上書きの file に無い key は、compose が断片の値を引き継ぐ)", () => {
    const relay = developmentOverlay().services["taimei-auth"] ?? {};

    expect(
      Object.hasOwn(relay, "platform")
        ? relay.platform
        : composeService(TEMPLATE_PATH, "taimei-auth").platform,
    ).toBe(TESTING_IMAGE_PLATFORM);
  });
});

const fragmentPathOfPublishWorkflow = () => {
  const steps = readWorkflow("publish-auth-client.yml", PublishWorkflow).jobs.publish?.steps ?? [];
  const generation = steps[indexOfStepRunning(steps, "generate-testing-fragment.sh")];
  return /> (\S+)\s*$/.exec(generation?.run ?? "")?.[1] ?? "";
};

const PUBLISHED_PACKAGES = ["packages/auth-client", "packages/auth-client-non-production"];

const publishTreeWithFragment = (fragmentOf: (templateText: string) => string | undefined) => {
  const root = mkdtempSync(join(tmpdir(), "auth-client-publish-"));
  packageDirs.push(root);
  const files = repoFiles(...PUBLISHED_PACKAGES);
  for (const file of files) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    copyFileSync(join(REPO_ROOT, file), join(root, file));
  }
  const templateFile = files.find((file) => basename(file) === "compose.template.yml") ?? "";
  const fragment = fragmentOf(readFileSync(join(REPO_ROOT, templateFile), "utf8"));
  if (fragment !== undefined) {
    writeFileSync(join(root, fragmentPathOfPublishWorkflow()), fragment);
  }
  symlinkSync(join(REPO_ROOT, "node_modules"), join(root, "node_modules"));
  return join(root, "packages/auth-client-non-production");
};

describe("publish の workflow が生成した断片を、本番以外の package が配る", () => {
  test("publish の workflow が生成する断片を置いて publish の準備をすると、本番以外の package の npm pack の一覧は断片、上書き、service key と固定の値の file を含み、template を含まない", () => {
    const fragment = generateFragment(IMAGE_WITH_DIGEST).stdout;
    const nonProductionDir = publishTreeWithFragment(() => fragment);

    expect(run(["bun", "run", "prepublishOnly"], nonProductionDir).exitCode).toBe(0);
    const paths = packedPaths(nonProductionDir);

    expect(paths).toEqual<unknown>(
      expect.arrayContaining([
        "compose.yml",
        "compose.development.yml",
        "service-key.env",
        "development-environment.env",
      ]),
    );
    expect(paths.filter((path) => path.endsWith("compose.template.yml"))).toEqual([]);
    expect(readFileSync(join(nonProductionDir, "compose.yml"), "utf8")).toBe(fragment);
  });

  test.each([
    ["断片が無い", () => undefined],
    ["断片が template のまま", (templateText: string) => templateText],
  ])("%s と、本番以外の package の publish の前の検査は 0 以外で終わる", (_, fragmentOf) => {
    const nonProductionDir = publishTreeWithFragment(fragmentOf);

    expect(run(["bun", "run", "prepublishOnly"], nonProductionDir).exitCode).not.toBe(0);
  });
});
