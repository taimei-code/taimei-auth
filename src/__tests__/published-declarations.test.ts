import { afterAll, describe, expect, test } from "bun:test";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema } from "effect";
import { decodeJson, REPO_ROOT, UnknownRecord } from "./config-invariant-helpers";

const PACKAGE_DIRS = ["auth-client", "auth-client-non-production"] as const;
const SUBPATH_THAT_NEEDS_EFFECT = "./consumer-api";

const PackageJson = Schema.Struct({
  name: Schema.String,
  exports: UnknownRecord,
});

const packageJsonOf = (dir: string) =>
  decodeJson(PackageJson, readFileSync(join(REPO_ROOT, "packages", dir, "package.json"), "utf8"));

const specifiersOf = (dir: string) => {
  const { name, exports } = packageJsonOf(dir);
  return Object.keys(exports).map((subpath) => ({
    subpath,
    specifier: subpath === "." ? name : `${name}/${subpath.slice(2)}`,
  }));
};

const consumers: string[] = [];

afterAll(() => {
  for (const consumer of consumers) rmSync(consumer, { recursive: true, force: true });
});

const typecheckConsumer = (specifiers: readonly string[], installsEffect: boolean) => {
  const consumer = mkdtempSync(join(tmpdir(), "published-declarations-"));
  consumers.push(consumer);
  for (const dir of PACKAGE_DIRS) {
    const installed = join(consumer, "node_modules", packageJsonOf(dir).name);
    mkdirSync(installed, { recursive: true });
    cpSync(join(REPO_ROOT, "packages", dir, "dist"), join(installed, "dist"), { recursive: true });
    cpSync(join(REPO_ROOT, "packages", dir, "package.json"), join(installed, "package.json"));
  }
  if (installsEffect) {
    symlinkSync(
      realpathSync(join(REPO_ROOT, "node_modules", "effect")),
      join(consumer, "node_modules", "effect"),
    );
  }
  writeFileSync(
    join(consumer, "consumer.ts"),
    specifiers.map((specifier, index) => `export * as m${index} from "${specifier}";`).join("\n"),
  );
  writeFileSync(
    join(consumer, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        strict: true,
        skipLibCheck: false,
        module: "nodenext",
        moduleResolution: "nodenext",
        target: "ES2023",
        lib: ["ES2023", "DOM"],
        types: [],
        noEmit: true,
      },
      files: ["consumer.ts"],
    }),
  );
  const result = Bun.spawnSync([join(REPO_ROOT, "node_modules", ".bin", "tsc"), "-p", consumer]);
  return { exitCode: result.exitCode, output: result.stdout.toString() };
};

describe("配る .d.ts は、consumer が入れる package だけで、skipLibCheck を切っても型検査を通る", () => {
  test("effect を入れない consumer は、./consumer-api のほかのすべての subpath を型検査できる (型が any に落ちない)", () => {
    const specifiers = PACKAGE_DIRS.flatMap(specifiersOf)
      .filter(({ subpath }) => subpath !== SUBPATH_THAT_NEEDS_EFFECT)
      .map(({ specifier }) => specifier);

    expect(specifiers.length).toBeGreaterThan(1);
    expect(typecheckConsumer(specifiers, false)).toEqual({ exitCode: 0, output: "" });
  });

  test("effect を入れた consumer は、すべての subpath を型検査できる", () => {
    const specifiers = PACKAGE_DIRS.flatMap(specifiersOf).map(({ specifier }) => specifier);

    expect(typecheckConsumer(specifiers, true)).toEqual({ exitCode: 0, output: "" });
  });
});
