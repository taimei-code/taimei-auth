import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { Schema } from "effect";
import { decodeYaml, REPO_ROOT, readEnvFile, UnknownRecord } from "./config-invariant-helpers";
import { readRepoFile } from "./source-scan";

const DevCompose = Schema.Struct({
  services: Schema.Struct({
    "auth-postgres": Schema.Struct({ command: Schema.Array(Schema.String) }),
    "auth-service": Schema.Struct({
      command: Schema.Array(Schema.String),
      volumes: Schema.Array(
        Schema.Union([
          Schema.String,
          Schema.Struct({
            type: Schema.optionalKey(Schema.String),
            source: Schema.optionalKey(Schema.String),
            target: Schema.optionalKey(Schema.String),
          }),
        ]),
      ),
      env_file: Schema.Array(Schema.String),
      environment: UnknownRecord,
      ports: Schema.Array(Schema.String),
      networks: Schema.Record(Schema.String, Schema.NullOr(UnknownRecord)),
    }),
  }),
  volumes: UnknownRecord,
});

const devCompose = decodeYaml(DevCompose, readRepoFile("docker-compose.yml"));
const authService = devCompose.services["auth-service"];
const environmentNames = Object.keys(authService.environment);

describe("開発環境の wrangler の手元の状態は名前付き volume に置くので、image の作り直しと down の後の up でも切り替えが残り、down -v で消える", () => {
  test("auth-service の command の --persist-to の path に、top level で宣言した名前付き volume が付いている", () => {
    const flag = authService.command.indexOf("--persist-to");
    expect(flag).toBeGreaterThanOrEqual(0);

    const mount = authService.volumes.find(
      (volume) => typeof volume === "object" && volume.target === authService.command[flag + 1],
    );

    expect(mount).toMatchObject({ type: "volume" });
    expect(Object.keys(devCompose.volumes)).toContain(
      (typeof mount === "object" && mount.source) || "",
    );
  });
});

test("auth-postgres は、bun run test を 3 つの worktree で同時に流しても足りる数の接続を受ける (1 つで 36 本ほど使うので、既定の上限の 100 では足りない)", () => {
  expect(devCompose.services["auth-postgres"].command).toContain("max_connections=400");
});

const NON_PRODUCTION_DEVELOPMENT_ENVIRONMENT_FILE =
  "packages/auth-client-non-production/development-environment.env";

const fixedValues = () => readEnvFile(join(REPO_ROOT, NON_PRODUCTION_DEVELOPMENT_ENVIRONMENT_FILE));

describe("開発環境は固定の値を、consumer も読む 本番以外の package の file から読み、開発者の .env より優先する (consumer は同じ file の値に合わせて開発環境につなぐ)", () => {
  test("auth-service は固定の値を直に書かない (environment の値は env_file の値に勝つので、書くと consumer が読む値と食い違う)", () => {
    const fixedValueNames = Object.keys(fixedValues());

    expect(environmentNames.filter((name) => fixedValueNames.includes(name))).toEqual([]);
  });

  test("auth-service は本番以外の package の固定の値の file を env_file の最後に置く (後ろの file の値が開発者の .env の値に勝つ)", () => {
    expect(authService.env_file.at(-1)).toBe(NON_PRODUCTION_DEVELOPMENT_ENVIRONMENT_FILE);
  });

  test("auth-service は AUTH_SERVICE_KEY の変数を受けない (auth ホストは鍵を読まない)", () => {
    expect(environmentNames.filter((name) => name.startsWith("AUTH_SERVICE_KEY"))).toEqual([]);
  });

  test("auth-service の network の上の別名、PORT、公開する port は、本番以外の package の file の auth の住所と同じ host と port である (consumer は file の住所で auth に届く)", () => {
    const authUrl = new URL(fixedValues().AUTH_SERVICE_URL ?? "");

    expect(
      Object.values(authService.networks).flatMap((network) => network?.aliases ?? []),
    ).toContain(authUrl.hostname);
    expect(String(authService.environment.PORT)).toBe(authUrl.port);
    expect(authService.ports).toContain(`${authUrl.port}:${authUrl.port}`);
  });
});
