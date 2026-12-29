import { describe, expect, test } from "bun:test";
import { lstatSync } from "node:fs";
import { join } from "node:path";
import {
  decodeJsonc,
  REPO_ROOT,
  symmetricDifference,
  UnknownRecord,
} from "./config-invariant-helpers";
import { readRepoFile, repoFiles, sourceFiles } from "./source-scan";
import { SECRET_BINDING_NAMES } from "../secret-bindings";

const WRANGLER_DEV_SCRIPT = "scripts/wrangler-dev.sh";

const namesInScript = (arrayName: string): string[] => {
  const script = readRepoFile(WRANGLER_DEV_SCRIPT);
  const match = script.match(new RegExp(`${arrayName}=\\(([^)]*)\\)`));
  if (!match?.[1]) throw new Error(`${arrayName}=( ... ) が ${WRANGLER_DEV_SCRIPT} に無い`);
  return match[1].split(/\s+/).filter((k) => k.length > 0);
};

const wranglerVarKeys = (configPath: string): string[] => {
  const config = decodeJsonc(UnknownRecord, readRepoFile(configPath));
  return Object.keys(config.vars ?? {});
};

describe("scripts/wrangler-dev.sh の OVERRIDE_ALWAYS (wrangler dev は process の環境変数を binding にしないので、vars を空でも上書きしないと本番の値が local に漏れる)", () => {
  test.each(["wrangler.jsonc", "testing/wrangler.jsonc"])(
    "%s の vars の key 集合と一致する",
    (configPath) => {
      expect(
        symmetricDifference(namesInScript("OVERRIDE_ALWAYS"), wranglerVarKeys(configPath)),
      ).toEqual([]);
    },
  );
});

const WRITTEN_BY_SCRIPT = ["NON_PRODUCTION_DATABASE_URL"];
const NOT_FOR_WORKER = [
  "DATABASE_URL",
  "NODE_ENV",
  "PORT",
  "CF_VERSION_ID",
  "AUTH_TRUSTED_PROXY_HOPS",
];

const ENV_READ = /process\.env\.([A-Z][A-Z0-9_]*)|envOr\("([A-Z][A-Z0-9_]*)"/g;

const envNamesRead = (): string[] => [
  ...new Set(
    sourceFiles(["src", "testing", "db"], { tests: "exclude" }).flatMap((file) =>
      [...readRepoFile(file).matchAll(ENV_READ)].map((match) => match[1] ?? match[2] ?? ""),
    ),
  ),
];

const textOutsideScript = (): string =>
  repoFiles()
    .filter(
      (file) =>
        file !== WRANGLER_DEV_SCRIPT &&
        lstatSync(join(REPO_ROOT, file), { throwIfNoEntry: false })?.isFile(),
    )
    .map((file) => readRepoFile(file))
    .join("\n");

describe("scripts/wrangler-dev.sh は worker が読む env を名前で渡す (接頭辞の正規表現では、新しい接頭辞の env が worker に届かず undefined のまま動く)", () => {
  test("src・testing・db が読む env の名前は、どれかの一覧にある", () => {
    const listed = [
      ...namesInScript("OVERRIDE_ALWAYS"),
      ...namesInScript("PASS_THROUGH"),
      ...WRITTEN_BY_SCRIPT,
      ...NOT_FOR_WORKER,
    ];

    expect(envNamesRead().length).toBeGreaterThan(10);
    expect(envNamesRead().filter((name) => !listed.includes(name))).toEqual([]);
  });

  test("PASS_THROUGH の名前は、どれも script の外の追跡中の file に出る (使われなくなった名前を残さない)", () => {
    const elsewhere = textOutsideScript();
    expect(
      namesInScript("PASS_THROUGH").filter((name) => !new RegExp(`\\b${name}\\b`).test(elsewhere)),
    ).toEqual([]);
  });

  test("Secrets Store の binding にする secret は、どれも PASS_THROUGH にある (渡さないと local だけ secret が空で動く)", () => {
    const passed = namesInScript("PASS_THROUGH");

    expect(SECRET_BINDING_NAMES.filter((name) => !passed.includes(name))).toEqual([]);
  });
});
