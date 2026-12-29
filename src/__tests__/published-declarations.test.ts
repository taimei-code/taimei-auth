import { describe, expect, test } from "bun:test";
import { cpSync, mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { Schema } from "effect";
import {
  decodeJson,
  REPO_ROOT,
  tempDirs,
  UnknownRecord,
  writeFiles,
} from "./config-invariant-helpers";
import { readRepoFile } from "./source-scan";

const PACKAGE_DIRS = ["auth-client", "auth-client-non-production"] as const;
const SUBPATH_THAT_NEEDS_EFFECT = "./consumer-api";

const PackageJson = Schema.Struct({
  name: Schema.String,
  exports: UnknownRecord,
});

const packageJsonOf = (dir: string) =>
  decodeJson(PackageJson, readRepoFile(`packages/${dir}/package.json`));

const specifiersOf = (dir: string) => {
  const { name, exports } = packageJsonOf(dir);
  return Object.keys(exports).map((subpath) => ({
    subpath,
    specifier: subpath === "." ? name : `${name}/${subpath.slice(2)}`,
  }));
};

const newDir = tempDirs();

const typecheckConsumer = (specifiers: readonly string[], installsEffect: boolean) => {
  const consumer = newDir("published-declarations-");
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
  writeFiles(consumer, {
    "consumer.ts": specifiers
      .map((specifier, index) => `export * as m${index} from "${specifier}";`)
      .join("\n"),
    "tsconfig.json": JSON.stringify({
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
  });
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

const declarationsIn = (...path: ReadonlyArray<string>): Record<string, string> => {
  const dir = join(REPO_ROOT, "packages", ...path);
  return Object.fromEntries(
    readdirSync(dir)
      .filter((name) => name.endsWith(".d.ts"))
      .toSorted()
      .map((name) => [name, readFileSync(join(dir, name), "utf8")]),
  );
};

describe("公開 interface の差分は、commit した api/ の写しに出る", () => {
  test.each([...PACKAGE_DIRS])(
    "%s の build した .d.ts は api/ の写しと同じ (違えば `bun run --cwd packages/<この名前> api` で写しを更新し、差分を ADR-0028 の 5 層で読む)",
    (dir) => {
      expect(declarationsIn(dir, "dist")).toEqual(declarationsIn(dir, "api"));
    },
  );

  test("SDK の公開の型は never を返す関数を持たない (consumer の framework が throw で遷移する前提を持ち込まない)", () => {
    expect(
      Object.entries(declarationsIn("auth-client", "api"))
        .filter(([, declarations]) => /(=>|\)\s*:)\s*never\b/.test(declarations))
        .map(([name]) => name),
    ).toEqual([]);
  });
});
