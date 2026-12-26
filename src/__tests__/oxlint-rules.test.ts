import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { Schema } from "effect";
import oxlintConfig from "../../oxlint.config.mjs";
import {
  allowedGlobsMatchingNoFile,
  isUnsafeRule,
  messagePathsMatchingNoFile,
  parseDisableNextLine,
  RULES,
  SHARED_BUTTON_VIEW_MODULE,
  UNSAFE_TYPE_EXCEPTIONS,
} from "../../lint/oxlint-plugin.mjs";
import {
  decodeJson,
  decodeJsonc,
  readOxlintConfig,
  readPackageJson,
  type RuleSetting,
} from "./config-invariant-helpers";
import { REPO_ROOT, repoFiles } from "./source-scan";

const OXLINT = join(REPO_ROOT, "node_modules/.bin/oxlint");

const EFFECT_OXLINT = [join(REPO_ROOT, "node_modules/.bin/effect-tsgo"), "oxlint"];

const OxlintReport = Schema.Struct({
  diagnostics: Schema.Array(
    Schema.Struct({
      code: Schema.String,
      filename: Schema.String,
      labels: Schema.Array(Schema.Struct({ span: Schema.Struct({ line: Schema.Int }) })),
    }),
  ),
  number_of_files: Schema.Int,
});

type Diagnostic = (typeof OxlintReport.Type)["diagnostics"][number];

type File = { readonly path: string; readonly source: string };

const FIXTURE_ADRS: readonly File[] = [
  {
    path: "docs/adr/9001-old.md",
    source: "# ADR-9001\n\n## Status\n\nSuperseded by [ADR-9002](./9002-new.md)。",
  },
  {
    path: "docs/adr/9002-new.md",
    source: "# ADR-9002\n\n## Status\n\nAccepted。ADR-9001 を Superseded にする。",
  },
];

const fixtureConfig = {
  ...oxlintConfig,
  ignorePatterns: [...(oxlintConfig.ignorePatterns ?? []), "node_modules/**"],
  jsPlugins: [{ name: "taimei", specifier: join(REPO_ROOT, "lint/oxlint-plugin.mts") }],
};

const withoutEffectRules = (rules: object = {}) =>
  Object.fromEntries(Object.entries(rules).filter(([name]) => !name.startsWith("effecttsgo/")));

const SYNTAX_LINT = {
  command: [OXLINT],
  config: {
    ...fixtureConfig,
    options: {},
    plugins: ["typescript", "unicorn", "oxc", "import"],
    rules: withoutEffectRules(fixtureConfig.rules),
    overrides: fixtureConfig.overrides?.map((override) => ({
      ...override,
      rules: withoutEffectRules(override.rules),
    })),
  },
};

const TYPE_AWARE_LINT = { command: EFFECT_OXLINT, config: fixtureConfig };

const RootPlugins = Schema.Struct({
  compilerOptions: Schema.Struct({ plugins: Schema.Array(Schema.Unknown) }),
});

const { plugins } = decodeJsonc(
  RootPlugins,
  readFileSync(join(REPO_ROOT, "tsconfig.json"), "utf8"),
).compilerOptions;

const TYPE_AWARE_TSCONFIG = JSON.stringify({
  compilerOptions: {
    plugins,
    strict: true,
    noEmit: true,
    target: "ES2023",
    module: "esnext",
    moduleResolution: "bundler",
    skipLibCheck: true,
    types: [],
    lib: ["ES2023", "DOM", "DOM.Iterable"],
  },
  include: ["**/*.ts"],
});

const COMPOSITE_TSCONFIG: File = {
  path: "bounded/tsconfig.json",
  source: JSON.stringify({
    compilerOptions: { composite: true, noEmit: true, module: "esnext", types: [] },
    include: ["inside/*.ts"],
  }),
};

const OUTSIDE_COMPOSITE: File = {
  path: "bounded/outside.ts",
  source: "export const outside = 1;",
};

const MANIFESTS = ["package.json", "packages/auth-client/package.json"];

const fixtureDirs: string[] = [];
const lintedFileCounts: { readonly written: number; readonly linted: number }[] = [];

const lintFiles = async (
  files: readonly File[],
  mode: "Syntax" | "TypeAware" = "Syntax",
): Promise<readonly Diagnostic[]> => {
  const sandbox = mkdtempSync(join(tmpdir(), "oxlint-rules-"));
  fixtureDirs.push(sandbox);
  const fixtureDir = join(sandbox, "repo");
  const { command, config } = mode === "TypeAware" ? TYPE_AWARE_LINT : SYNTAX_LINT;
  const written: readonly File[] = [
    { path: "oxlint.config.mts", source: `export default ${JSON.stringify(config)};` },
    { path: "packages/auth-client/src/types.ts", source: "export type Types = 1;" },
    ...(mode === "TypeAware" ? [OUTSIDE_COMPOSITE] : []),
    ...files,
  ];
  for (const { path, source } of [
    ...written,
    ...FIXTURE_ADRS,
    ...MANIFESTS.map((path) => ({ path, source: readFileSync(join(REPO_ROOT, path), "utf8") })),
    ...(mode === "TypeAware"
      ? [{ path: "tsconfig.json", source: TYPE_AWARE_TSCONFIG }, COMPOSITE_TSCONFIG]
      : []),
  ]) {
    mkdirSync(dirname(join(fixtureDir, path)), { recursive: true });
    writeFileSync(join(fixtureDir, path), `${source}\n`);
  }
  symlinkSync(join(REPO_ROOT, "node_modules"), join(sandbox, "node_modules"));
  const oxlint = Bun.spawn([...command, "--format", "json", "."], {
    cwd: fixtureDir,
    stdout: "pipe",
  });
  const report = await new Response(oxlint.stdout).text();
  const { diagnostics, number_of_files } = decodeJson(OxlintReport, report);
  lintedFileCounts.push({ written: written.length, linted: number_of_files });
  return diagnostics;
};

const lintEach = async (
  files: readonly File[],
  mode: "Syntax" | "TypeAware" = "Syntax",
): Promise<ReadonlyMap<File, readonly string[]>> => {
  const groups: File[][] = [];
  for (const file of files) {
    const group = groups.find((candidate) => candidate.every(({ path }) => path !== file.path));
    if (group === undefined) groups.push([file]);
    else group.push(file);
  }
  const linted = await Promise.all(
    groups.map(async (group) => {
      const diagnostics = await lintFiles(group, mode);
      return group.map((file) => {
        const codes = diagnostics.filter(({ filename }) => filename === file.path);
        return [file, [...new Set(codes.map(({ code }) => code))].toSorted()] as const;
      });
    }),
  );
  return new Map(linted.flat());
};

const ruleCodes = (codes: readonly string[] = []) =>
  codes.filter((code) => code.startsWith("taimei("));

const probePathOf = (glob: string, name: string) =>
  glob
    .replace(/\.\*$/, ".ts")
    .replace(/\*\*\//g, "")
    .replace(/\*\*$/, `${name}.ts`)
    .replace(/\*/g, name);

type Expectation = File & { readonly expects: "onlyThisRule" | "notThisRule" };

const expectationsOf = ([name, rule]: (typeof RULES)[number]): readonly Expectation[] => {
  const at = [rule.at ?? []].flat();
  const fileOf = (example: (typeof RULES)[number][1]["bad"], label: string): File => {
    const [first] = [example].flat();
    if (typeof first === "object") return { path: first.at, source: first.code };
    return { path: at[0] ?? probePathOf(rule.in[0] ?? "", label), source: first ?? "" };
  };
  const bad = [rule.bad].flat();
  return [
    ...bad.map((example, index) => ({
      ...fileOf(example, `${name}-${index}`),
      expects: "onlyThisRule" as const,
    })),
    ...at.slice(1).map((path) => ({
      path,
      source: fileOf(rule.bad, name).source,
      expects: "onlyThisRule" as const,
    })),
    ...(rule.by ?? []).map((glob) => ({
      path: probePathOf(glob, name),
      source: fileOf(rule.bad, name).source,
      expects: "notThisRule" as const,
    })),
    ...[rule.ok ?? []].flat().map((example, index) => ({
      ...fileOf(example, `${name}-ok-${index}`),
      expects: "notThisRule" as const,
    })),
  ];
};

const EXPECTATIONS = new Map(RULES.map((entry) => [entry[0], expectationsOf(entry)]));

const NAMED_EXCEPTIONS = RULES.flatMap(([rule, { by = [] }]) =>
  by
    .filter((path) => !path.includes("*"))
    .map((path) => ({
      exception: `${rule}: ${path}`,
      code: `taimei(${rule})`,
      path: join(dirname(path), `${rule}-${basename(path)}`),
      source: readFileSync(join(REPO_ROOT, path), "utf8"),
    })),
);

type Probe = File & {
  readonly name: string;
  readonly rule: string;
  readonly stops: boolean;
};

const probes = (
  rule: string,
  path: string,
  stops: boolean,
  forms: Readonly<Record<string, string>>,
): readonly Probe[] =>
  Object.entries(forms).map(([name, source]) => ({ name, rule, stops, path, source }));

const WEB_PROBE = "web/src/mfa/engine-probe.ts";
const SRC_PROBE = "src/membership/engine-probe.ts";
const CLOCK = "no-timer-clock-random-in-web";
const BLOB = "blob-client-only-in-avatar-upload";
const BETTER_AUTH_COOKIE = "get-session-cookie-only-in-auth";

const TAG_COMPARISON = "no-tag-comparison-in-web";

const ENGINE_PROBES: readonly Probe[] = [
  ...probes(TAG_COMPARISON, WEB_PROBE, true, {
    呼び出しの結果から名前を変えて分割代入: 'const { _tag: kind } = read();\nkind === "A";',
    繰り返しの要素から名前を変えて分割代入:
      'for (const { _tag: kind } of read()) {\n  kind === "A";\n}',
    引数から名前を変えて分割代入: 'const isA = ({ _tag: kind }) => kind === "A";',
    catch_から名前を変えて分割代入:
      'try {\n  read();\n} catch ({ _tag: kind }) {\n  kind === "A";\n}',
    呼び出しの結果の入れ子の分割代入: 'const { failure: { _tag: kind } } = read();\nkind === "A";',
  }),
  ...probes("no-effect-run-in-web", WEB_PROBE, true, {
    呼び出しの結果から取り出した名前の別名:
      "const { Effect } = deps();\nconst E = Effect;\nE.runPromise(x);",
  }),
  ...probes(TAG_COMPARISON, WEB_PROBE, false, {
    呼び出しの結果そのもの: 'const kind = read();\nkind === "A";',
    別の_property_の分割代入: 'const { name: kind } = read();\nkind === "A";',
  }),
  ...probes(CLOCK, WEB_PROBE, true, {
    分割代入した名前: "const { now } = Date;\nnow();",
    文字列の計算した綴りの分割代入: 'const { ["now"]: read } = Date;\nread();',
    既定値の付いた分割代入: "const { now = fallback } = Date;\nnow();",
    global_の別名: "const clock = window.Date;\nclock.now();",
    globalThis_の分割代入: "const { Date: Clock } = globalThis;\nnew Clock();",
    手元で宣言した同じ名前の書かれた綴り: "const Date = { now: () => 0 };\nDate.now();",
    計算した文字列の_member: 'Date["now"]();',
    template_の_member: "Date[`now`]();",
    optional_chain: "Date?.now();",
    型の言い換えの奥: "(Date as any).now();\n(Date satisfies object).now();\nDate!.now();",
  }),
  ...probes(CLOCK, WEB_PROBE, true, {
    self_の_global: "new self.Date();",
    optional_chain_の初期値: "const clock = window?.Date;\nclock.now();",
  }),
  ...probes(CLOCK, WEB_PROBE, false, {
    引数で宣言し直した名前: "export const at = (Date: new () => object) => new Date();",
    内側で宣言し直した別名:
      "const clock = Date;\nexport const at = (clock: { now: () => number }) => clock.now();",
    引数で受けた値: "const read = (clock: DateConstructor) => clock.now();\nread(Date);",
    引数の分割代入: "const read = ({ now }: DateConstructor) => now();\nread(Date);",
    再代入した_let: "let clock = Date;\nclock = fake;\nclock.now();",
    二重の宣言: "var clock = Date;\nvar clock = fake;\nclock.now();",
    配列の分割代入: "const [clock] = [Date];\nclock.now();",
    object_に入れた値: "const sources = { clock: Date };\nsources.clock.now();",
    動的な_key: "Date[key]();",
    ほかの_file_の_re_export: 'import { clock } from "./barrel";\nclock.now();',
    自分を指す初期値: "const clock: any = clock.next;\nclock.now();",
  }),
  ...probes("no-effect-ignore", SRC_PROBE, true, {
    名前を変えた_import: 'import { Effect as E } from "effect";\nE.ignore;',
    effect_の_module_の_namespace: 'import * as Fx from "effect/Effect";\nFx.ignore;',
    動的_import_の分割代入: 'const { ignore } = await import("effect/Effect");',
    root_の_namespace: 'import * as All from "effect";\nAll.Effect.ignore;',
    型引数だけを渡した別名: "const E = Effect<number>;\nE.ignore;",
  }),
  ...probes("audit-append-only-in-append", SRC_PROBE, true, {
    呼ばずに変数へ取り出す: "const write = repo.appendAuditLog;",
    型を言い換えて取り出す: "const write = repo.appendAuditLog as Write;",
    分割代入で取り出す: "const { appendAuditLogs } = repo;",
    入れ子の分割代入: "const { audit: { appendAuditLog } } = repo;",
  }),
  ...probes("audit-append-only-in-append", SRC_PROBE, false, {
    呼ばずに引数へ渡す: "use(repo.appendAuditLog);",
  }),
  ...probes("no-fetch-in-web", WEB_PROBE, true, {
    別名の呼び出し: 'const request = fetch;\nrequest("/api");',
    member_の呼び出し: 'client.fetch("/api");',
  }),
  ...probes("no-fetch-in-web", WEB_PROBE, false, { 呼ばずに渡す: "use(fetch);" }),
  ...probes("delete-account-only-in-delete-account-and-orphan", SRC_PROBE, true, {
    名前を変えた_import_の呼び出し:
      'import { deleteAccount as later } from "./account/delete-account";\nlater(sent);',
  }),
  ...probes("boundary-error-construction-only-in-errors", SRC_PROBE, true, {
    new_で作る: "new DbError({ cause: 1 });",
  }),
  ...probes("timeout-wording-only-in-failure-message", WEB_PROBE, true, {
    template_の文字列: `export const text = \`時間切れ (\${seconds} 秒)\`;`,
  }),
  ...probes(BLOB, WEB_PROBE, true, {
    default_の_import: 'import put from "@vercel/blob";',
    namespace_の_import: 'import * as blob from "@vercel/blob";',
    副作用だけの_import: 'import "@vercel/blob";',
    export_の全部: 'export * from "@vercel/blob";',
    namespace_の_re_export: 'export * as blob from "@vercel/blob";',
    名前の_re_export: 'export { put } from "@vercel/blob";',
    動的_import: 'await import("@vercel/blob/client");',
    template_の動的_import: "await import(`@vercel/blob`);",
  }),
  ...probes(BLOB, WEB_PROBE, false, {
    型だけの_import: 'import type { Blob } from "@vercel/blob";',
    指定子がすべて型の_import: 'import { type Blob } from "@vercel/blob";',
    型だけの_re_export: 'export type { Blob } from "@vercel/blob";',
  }),
  ...probes("consumer-api-imports-only-effect", "packages/auth-client/src/consumer-api.ts", true, {
    型だけの_import_も止める行: 'import type { Role } from "./types";',
  }),
  ...probes("db-testing-import-only-in-listed-files", SRC_PROBE, true, {
    相対_path_は_repo_の_path_に直す: 'import "../../db/testing/seed";',
    alias_は_repo_の_path_に直す: 'import "@/db/testing/seed";',
  }),
  ...probes("test-app-import-only-in-tests", "src/engine-probe.ts", true, {
    "@core_の_alias_は_src_に直す": 'import "@core/__tests__/test-app";',
  }),
  ...probes("no-zod-import", SRC_PROBE, true, {
    package_の_subpath: 'import "zod/v4";',
    package_の型だけの_import: 'import type { z } from "zod";',
  }),
  ...probes("no-flag-evaluation-outside-mechanism", SRC_PROBE, true, {
    解決した先が同じ型だけの_import: 'import type { Flag } from "../feature-flags";',
  }),
  ...probes("no-zod-import", SRC_PROBE, false, { 名前が続くだけの_package: 'import "zod-extra";' }),
  ...probes(BETTER_AUTH_COOKIE, SRC_PROBE, true, {
    名前を変えた_named_import: 'import { getSessionCookie as read } from "better-auth/cookies";',
    文字列の名前: 'import { "getSessionCookie" as read } from "better-auth/cookies";',
    型だけの_named_import: 'import type { getSessionCookie } from "better-auth/cookies";',
    名前の_re_export: 'export { getSessionCookie } from "better-auth/cookies";',
    namespace: 'import * as cookies from "better-auth/cookies";',
    export_の全部: 'export * from "better-auth/cookies";',
  }),
  ...probes(BETTER_AUTH_COOKIE, SRC_PROBE, false, {
    ほかの名前: 'import { parseCookies } from "better-auth/cookies";',
  }),
  ...probes("no-or-else-succeed", "src/__tests__/engine-probe.ts", false, {
    tests_の無い行は___tests___を見ない: "Effect.orElseSucceed;",
  }),
  ...probes("listed-import-only-in-management", "management/disable-user-mfa.ts", true, {
    表に無い指定子は_allow_の_file_でも止める: 'import "../src/email/client";',
  }),
  ...probes("listed-import-only-in-management", "management/disable-user-mfa.ts", false, {
    表に並べた指定子: 'import "../src/boot";',
  }),
];

type Case = File & { readonly name: string; readonly codes: readonly string[] };

const builtIn = (name: string, path: string, source: string, ...codes: string[]): Case => ({
  name,
  path,
  source,
  codes,
});

const CAST = "export const asText = (value: unknown) => value as string;";
const URL_PARAMS = 'export const params = new URLSearchParams("");';

const BUILT_IN_CASES: readonly Case[] = [
  builtIn(
    "web の page は URLSearchParams を使えない",
    "web/src/auth/search.ts",
    URL_PARAMS,
    "eslint(no-restricted-globals)",
  ),
  builtIn(
    "web の test は URLSearchParams を使える",
    "web/src/auth/__tests__/search.ts",
    URL_PARAMS,
  ),
  builtIn(
    "web の test 以外は型の cast を書けない",
    "web/src/shared/cast.ts",
    CAST,
    "typescript(consistent-type-assertions)",
  ),
  builtIn(
    "本番以外の shell は型の cast を書けない",
    "web/non-production/cast.ts",
    CAST,
    "typescript(consistent-type-assertions)",
  ),
  builtIn("web の test は型の cast を書ける", "web/src/shared/__tests__/cast.ts", CAST),
  builtIn(
    "web の if は braces を省けない",
    "web/src/shared/if-without-braces.ts",
    "export const sign = (value: number) => { if (value > 0) return 1; return -1; };",
    "eslint(curly)",
  ),
  builtIn(
    "通常の文字列に template の置換を書けない",
    "src/curly.ts",
    `export const text = "$${"{"}value}";`,
    "eslint(no-template-curly-in-string)",
  ),
  builtIn(
    "== で比べられない",
    "src/loose-equality.ts",
    "export const same = (a: number, b: number) => a == b;",
    "eslint(eqeqeq)",
  ),
  builtIn(
    "switch の case から次の case へ break なしに進めない",
    "src/fallthrough.ts",
    "export const label = (n: number) => { let text = ''; switch (n) { case 1: text = 'one'; case 2: text += 'two'; break; } return text; };",
    "eslint(no-fallthrough)",
  ),
  builtIn(
    "parseInt に基数を渡さずに呼べない",
    "src/parse-int.ts",
    "export const parse = (text: string) => parseInt(text);",
    "eslint(radix)",
  ),
  builtIn(
    "require で module を読めない",
    "src/commonjs.ts",
    'export const orm = require("./orm");',
    "import(no-commonjs)",
  ),
  builtIn(
    "eval を書けない",
    "src/eval.ts",
    "export const run = (code: string) => eval(code);",
    "eslint(no-eval)",
  ),
];

const typeAware = (name: string, source: string, rule: string, ...more: string[]): Case => ({
  name: `型を使う lint: ${name}`,
  path: `src/type-aware/${rule}.ts`,
  source,
  codes: [rule, ...more].map((each) => `typescript(${each})`),
});

const at = (path: string, testCase: Case): Case => ({ ...testCase, path });

const JSON_ROW = 'type Row = { id: string };\nexport const r: Row = JSON.parse("{}");';

const TYPE_AWARE_CASES: readonly Case[] = [
  typeAware(
    "Promise でない値を await できない",
    "export const waitFor = async (value: number) => {\n  await value;\n};",
    "await-thenable",
  ),
  typeAware(
    "配列の要素を delete できない",
    "export const dropFirst = (values: number[]) => {\n  delete values[0];\n};",
    "no-array-delete",
  ),
  typeAware(
    "toString を持たない object を文字列にできない",
    "export const describe = (value: { count: number }) => String(value);",
    "no-base-to-string",
  ),
  typeAware(
    "union に同じ型を重ねられない",
    "export type Name = string | string;",
    "no-duplicate-type-constituents",
  ),
  typeAware(
    "Promise を待たずに捨てられない",
    "export const start = () => {\n  Promise.resolve(1);\n};",
    "no-floating-promises",
  ),
  at(
    "web/src/type-aware/no-floating-promises.ts",
    typeAware(
      "web/src でも Promise を待たずに捨てられない",
      "export const probe = () => {\n  Promise.resolve(1);\n};",
      "no-floating-promises",
    ),
  ),
  at(
    "src/type-aware/voided-promise.ts",
    typeAware(
      "src では void を付けても Promise を捨てられない (応答の後まで続ける処理は runInBackground で切り離す)",
      "export const start = () => {\n  void Promise.resolve(1);\n};",
      "no-floating-promises",
    ),
  ),
  typeAware(
    "配列を for-in で回せない",
    "export const count = (values: number[]) => {\n  for (const index in values) index.at(0);\n};",
    "no-for-in-array",
  ),
  typeAware(
    "文字列を timer に渡して評価させられない",
    'export const schedule = () => setTimeout("globalThis.x = 1", 0);',
    "no-implied-eval",
  ),
  typeAware(
    "void を返す式に void を付けられない",
    "const run = (): void => {};\nexport const runAgain = () => void run();",
    "no-meaningless-void-operator",
  ),
  typeAware(
    "文字列を配列に spread できない",
    "export const letters = (text: string) => [...text];",
    "no-misused-spread",
  ),
  typeAware(
    "union を unknown で潰せない",
    "export type Value = unknown | string;",
    "no-redundant-type-constituents",
  ),
  typeAware(
    "数でない値に単項の - を付けられない",
    "export const negate = (text: string) => -text;",
    "no-unsafe-unary-minus",
  ),
  typeAware(
    "比べる関数無しで数の配列を sort できない",
    "export const ordered = (values: number[]) => values.sort();",
    "require-array-sort-compare",
  ),
  at(
    "src/type-aware/restrict-template-expressions.ts",
    typeAware(
      "object を template に埋め込めない",
      `export const label = (value: { count: number }) => \`\${value}\`;`,
      "no-base-to-string",
      "restrict-template-expressions",
    ),
  ),
  {
    name: "型を使う lint: Promise を条件に使えない",
    path: "src/type-aware/no-misused-promises.ts",
    source: "export const ready = (pending: Promise<void>) => (pending ? 1 : 0);",
    codes: ["typescript(no-misused-promises)", "typescript(TS2801)"],
  },
  typeAware(
    "try の中の Promise を待たずに返せない",
    "export const load = async () => {\n  try {\n    return Promise.resolve(1);\n  } catch {\n    return 0;\n  }\n};",
    "return-await",
  ),
  typeAware(
    "enum を文字列の literal と比べられない",
    'enum Kind {\n  A = "a",\n}\nexport const isA = (kind: Kind) => kind === "a";',
    "no-unsafe-enum-comparison",
  ),
  typeAware(
    "enum に数と文字列を混ぜられない",
    'export enum Mixed {\n  A = 0,\n  B = "b",\n}',
    "no-mixed-enums",
  ),
  at(
    "src/type-aware/restrict-plus-operands.ts",
    typeAware(
      "文字列と object を + でつなげない",
      "export const join = (text: string, value: { count: number }) => text + value;",
      "no-base-to-string",
      "restrict-plus-operands",
    ),
  ),
  typeAware(
    "unknown を経由して型を狭める cast を書けない",
    "type Row = { id: string };\nexport const r = { id: 1 } as unknown as Row;",
    "no-unsafe-type-assertion",
  ),
  typeAware("any の値を型の注釈で受けられない", JSON_ROW, "no-unsafe-assignment"),
  at(
    "web/src/type-aware/any-annotation.ts",
    typeAware(
      "src・testing の外 (web) でも、any の値を注釈で受けられない",
      JSON_ROW,
      "no-unsafe-assignment",
    ),
  ),
  typeAware(
    "any の値を関数の引数に渡せない",
    'const take = (id: string) => id;\nexport const r = take(JSON.parse("{}"));',
    "no-unsafe-argument",
  ),
  at(
    "testing/no-unsafe-return.ts",
    typeAware(
      "any の値を関数から返せない",
      "export const read = (text: string): unknown[] => JSON.parse(text);",
      "no-unsafe-return",
    ),
  ),
  at(
    "src/type-aware/no-unsafe-member-access.ts",
    typeAware(
      "any の値の property を読めない",
      'const raw = JSON.parse("{}");\nexport const id: unknown = raw.id;',
      "no-unsafe-assignment",
      "no-unsafe-member-access",
    ),
  ),
  at(
    "src/__tests__/no-unsafe-call.test.ts",
    typeAware(
      "any の値を関数として呼べない",
      'const raw = JSON.parse("{}");\nexport const run = (): void => {\n  raw();\n};',
      "no-unsafe-assignment",
      "no-unsafe-call",
    ),
  ),
  at(
    "src/handlers/__tests__/aliased-cast.test.ts",
    typeAware(
      "型の別名を経由しても、試験の file でも、型を狭める cast を書けない",
      "type Session = { user: { id: string } };\ntype S = Session;\nexport const s = {} as S;",
      "no-unsafe-type-assertion",
    ),
  ),
  at(
    "testing/unknown-cast.ts",
    typeAware(
      "unknown の変数から 1 回だけ狭める cast も書けない",
      "type Row = { id: string };\nconst raw: unknown = { id: 1 };\nexport const r = raw as Row;",
      "no-unsafe-type-assertion",
    ),
  ),
  at(
    "db/type-aware/narrowing-cast.ts",
    typeAware(
      "src・testing の外 (db) でも、型を狭める cast を書けない",
      "type Row = { id: string };\nexport const r = <Row>{};",
      "no-unsafe-type-assertion",
    ),
  ),
  {
    name: "型を広げる cast と as const は止めない",
    path: "src/type-aware/widening-cast.ts",
    source: "export const u = { id: 1 } as unknown;\nexport const c = { a: 1 } as const;",
    codes: [],
  },
  {
    name: "test の file では await-thenable を止めない (bun の matcher の型が void のため)",
    path: "src/__tests__/await-matcher.test.ts",
    source: "export const waitFor = async (value: number) => {\n  await value;\n};",
    codes: [],
  },
];

const EFFECT_UI_USE_SOURCE = [
  'import { Route } from "effect/ui";',
  'import { BrowserHost } from "effect/ui/html";',
  'import { HtmlScene } from "effect/ui/html/testing";',
  'import { Dialog } from "effect/ui/kit";',
  'import { Story } from "effect/ui/testing";',
  "export const uses = [Route.make, BrowserHost.mount, Dialog, Story.make, HtmlScene.make];",
].join("\n");

const toneLabelTaking = (parameterType: string) => `
import { Schema } from "effect";

export const Tone = Schema.Literals(["Success", "Error"]);
export type Tone = typeof Tone.Type;

export const toneLabel = (tone: ${parameterType}): string => tone;
`;

const MISSING_ERROR = `
import { Effect } from "effect";

export const swallow: Effect.Effect<void> = Effect.fail("boom");
`;

const typeChecked = (name: string, path: string, source: string, ...codes: string[]): Case => ({
  name,
  path,
  source,
  codes,
});

const TYPE_CHECK_CASES: readonly Case[] = [
  typeChecked(
    "型の誤りは lint で落ちる",
    "src/type-check/type-error.ts",
    'export const n: number = "x";',
    "typescript(TS2322)",
  ),
  typeChecked(
    "composite の project の一覧に無い file の import は lint で落ちる",
    "bounded/inside/import-outside.ts",
    'import { outside } from "../outside";\nexport const used = outside;',
    "typescript(TS6307)",
  ),
  ...[
    "web/src/probe.ts",
    "web/non-production/probe.ts",
    "web/src/probe/__tests__/probe.test.ts",
  ].map((path) =>
    typeChecked(`effect/ui の experimental API は ${path} で使える`, path, EFFECT_UI_USE_SOURCE),
  ),
  ...["src/experimental.ts", "infra/experimental.ts"].map((path) =>
    typeChecked(
      `effect/ui の experimental API は ${path} で使えない`,
      path,
      EFFECT_UI_USE_SOURCE,
      "effecttsgo(experimental-api-usage)",
    ),
  ),
  ...["src/type-check/tone.ts", "src/type-check/tone.test.ts"].map((path) =>
    typeChecked(
      `effect の言語サービスが勧める書き方から外れた ${path} は落ちる`,
      path,
      toneLabelTaking("typeof Tone.Type"),
      "effecttsgo(unnecessary-typeof-type)",
    ),
  ),
  typeChecked(
    "勧めのとおりに型の名前で書いた file は通る",
    "src/type-check/named-tone.ts",
    toneLabelTaking("Tone"),
  ),
  typeChecked(
    "Effect の error の型の不足は落ちる",
    "src/type-check/missing-error.ts",
    MISSING_ERROR,
    "effecttsgo(missing-effect-error)",
    "typescript(TS2322)",
  ),
  typeChecked(
    "test の file では Effect の error の型の不足の診断を重ねない (型の誤りは残る)",
    "src/type-check/missing-error.test.ts",
    MISSING_ERROR,
    "typescript(TS2322)",
  ),
];

const found = new Map<File, readonly string[]>();
const LINT_ALL_FIXTURES_TIMEOUT_MS = 60_000;

beforeAll(async () => {
  const syntax = [
    ...[...EXPECTATIONS.values()].flat(),
    ...NAMED_EXCEPTIONS,
    ...ENGINE_PROBES,
    ...BUILT_IN_CASES,
  ];
  for (const entry of await lintEach(syntax)) found.set(...entry);
  for (const entry of await lintEach([...TYPE_AWARE_CASES, ...TYPE_CHECK_CASES], "TypeAware"))
    found.set(...entry);
}, LINT_ALL_FIXTURES_TIMEOUT_MS);

afterAll(() => {
  for (const fixtureDir of fixtureDirs) rmSync(fixtureDir, { recursive: true, force: true });
});

describe("lint の表の行は、行が持つ例のとおりに止める", () => {
  test.each([
    ...EXPECTATIONS.keys(),
  ])("%s は、違反の例をこの行だけで止め、許す file と許可の例は止めない", (name) => {
    const only = `taimei(${name})`;
    expect(
      (EXPECTATIONS.get(name) ?? []).flatMap((expectation) => {
        const codes = ruleCodes(found.get(expectation));
        const holds =
          expectation.expects === "onlyThisRule" ? codes.join() === only : !codes.includes(only);
        return holds ? [] : [{ ...expectation, codes }];
      }),
    ).toEqual([]);
  });

  test("名指しで許す file は、許さなければ同じ行に止められる (役目の終わった例外を残さない)", () => {
    expect(
      NAMED_EXCEPTIONS.filter((file) => found.get(file)?.includes(file.code) !== true).map(
        ({ exception }) => exception,
      ),
    ).toEqual([]);
  });

  test("fixture の file はすべて oxlint に読まれるので、指摘の無い case は読み飛ばしで通らない", () => {
    expect(lintedFileCounts.map(({ linted }) => linted)).toEqual(
      lintedFileCounts.map(({ written }) => written),
    );
  });
});

describe("lint は参照先を辿り、書き方を変えた違反を止める", () => {
  test.each(ENGINE_PROBES.filter(({ stops }) => stops))("$rule: $name", (probe) => {
    expect(found.get(probe)).toContain(`taimei(${probe.rule})`);
  });
});

describe("lint は別の値を指す名前と、行の範囲の外の書き方を止めず、通る", () => {
  test.each(ENGINE_PROBES.filter(({ stops }) => !stops))("$rule: $name", (probe) => {
    expect(found.get(probe)).not.toContain(`taimei(${probe.rule})`);
  });
});

const isTypeCheckCode = (code: string) =>
  code.startsWith("effecttsgo(") || code.startsWith("typescript(TS");

describe("lint は型の誤りと Effect の診断も出す", () => {
  test.each([...TYPE_CHECK_CASES])("$name", (testCase) => {
    expect(found.get(testCase)?.filter(isTypeCheckCode)).toEqual(testCase.codes.toSorted());
  });
});

describe("oxlint の組み込みの rule は、oxlint.config.mts で決めた path に効く", () => {
  test.each([...BUILT_IN_CASES, ...TYPE_AWARE_CASES])("$name", (testCase) => {
    expect(found.get(testCase)).toEqual(testCase.codes.toSorted());
  });
});

describe("RouteHref の印を付ける形は、1 つの書き方につき指摘が 1 件だけになる", () => {
  test.each([
    { written: "RouteHref.make の呼び出し", line: 'export const href = RouteHref.make("/auth");' },
    { written: "別名の変数の宣言", line: "export const Brand = RouteHref;" },
    { written: "make の分割代入", line: "export const { make } = RouteHref;" },
    { written: "残りの要素の分割代入", line: "export const { ...Brand } = RouteHref;" },
  ])("$written", async ({ line }) => {
    const path = "web/src/mfa/route-href-count-probe.ts";
    const diagnostics = await lintFiles([
      { path, source: ['import { RouteHref } from "../shared/route-href";', line].join("\n") },
    ]);
    expect(diagnostics.filter(({ filename }) => filename === path).map(({ code }) => code)).toEqual(
      ["taimei(route-href-brand-only-in-route-href)"],
    );
  });
});

describe("browser の global を読む形は、1 つの書き方につき指摘が 1 件だけになる", () => {
  test.each([
    ["window.location.href"],
    ["globalThis.location"],
    ["window!.location"],
    ["(window as Window).location"],
    ["window.scrollY"],
  ])("%s", async (expression) => {
    const path = "web/src/mfa/browser-global-count-probe.ts";
    const source = `import { Component } from "effect/ui";\nexport const view = () => [Component, ${expression}];`;
    const diagnostics = await lintFiles([{ path, source }]);
    expect(
      diagnostics.filter(
        ({ filename, code }) =>
          filename === path && code === "taimei(no-browser-global-outside-command)",
      ),
    ).toHaveLength(1);
  });
});

const OxlintRuleInfos = Schema.Array(
  Schema.Struct({ value: Schema.String, category: Schema.String, type_aware: Schema.Boolean }),
);

const ruleNameOf = (key: string) => key.split("/").at(-1) ?? key;

const isOff = (setting: RuleSetting) => {
  const level = typeof setting === "object" ? setting[0] : setting;
  return level === "off" || level === 0 || level === "allow";
};

const oxlintRuleInfos = () =>
  decodeJson(
    OxlintRuleInfos,
    spawnSync(OXLINT, ["--rules", "--format", "json"], {
      cwd: mkdtempSync(join(tmpdir(), "oxlint-catalog-")),
      encoding: "utf8",
    }).stdout,
  );

const enabledTypeAwareRuleNames = (): string[] => {
  const config = readOxlintConfig();
  const typeAwareRules = oxlintRuleInfos().filter((rule) => rule.type_aware);
  const topLevel = config.rules ?? {};
  const offAtTopLevel = new Set(
    Object.entries(topLevel)
      .filter(([, setting]) => isOff(setting))
      .map(([key]) => ruleNameOf(key)),
  );
  const byCategory = typeAwareRules
    .filter(
      (rule) =>
        config.categories?.[rule.category] !== undefined &&
        config.categories[rule.category] !== "off" &&
        !offAtTopLevel.has(rule.value),
    )
    .map((rule) => rule.value);
  const typeAwareNames = new Set(typeAwareRules.map((rule) => rule.value));
  const explicit = [topLevel, ...(config.overrides ?? []).map((override) => override.rules ?? {})]
    .flatMap((settings) => Object.entries(settings))
    .filter(([key, setting]) => typeAwareNames.has(ruleNameOf(key)) && !isOff(setting))
    .map(([key]) => ruleNameOf(key));
  return [...new Set([...byCategory, ...explicit])].toSorted();
};

const DISABLE_DIRECTIVE_COMMENT =
  /(?:^|[^"'`\w])(\/\/[^\n]*?(?:oxlint|eslint)-disable[^\n]*|\/\*[^\n]*?(?:oxlint|eslint)-disable[^\n]*?\*\/)/g;

const disableDirectivesIn = (text: string) =>
  [...text.matchAll(DISABLE_DIRECTIVE_COMMENT)].map(([, matched = ""]) => {
    const comment = matched.trim();
    const value = comment.startsWith("//") ? comment.slice(2) : comment.slice(2, -2);
    return { comment, directive: parseDisableNextLine(value) };
  });

const disableDirectivesOutsideNextLineForm = (text: string) =>
  disableDirectivesIn(text)
    .filter(
      ({ directive }) =>
        directive === undefined ||
        directive.ruleNames.length === 0 ||
        directive.reason === undefined ||
        directive.reason === "",
    )
    .map(({ comment }) => comment);

const existingRepoFiles = () => repoFiles().filter((file) => existsSync(join(REPO_ROOT, file)));

describe("lint の設定と行の表は、repo の実物と食い違わない", () => {
  test("package.json の lint は Effect の診断を持つ oxlint を、型を使う規則と型検査を有効にした設定で走らせる", () => {
    const { scripts = {} } = readPackageJson();
    expect(scripts.lint?.startsWith("effect-tsgo oxlint ")).toBe(true);
    expect(oxlintConfig.options).toEqual({
      typeAware: true,
      typeCheck: true,
      denyWarnings: true,
      reportUnusedDisableDirectives: "error",
    });
  });

  test("有効にした型を使う rule は、どれも指摘を期待する fixture がある", () => {
    const enabled = enabledTypeAwareRuleNames();
    expect(enabled.length).toBeGreaterThan(0);
    const expected = new Set(TYPE_AWARE_CASES.flatMap(({ codes }) => codes));
    expect(enabled.filter((rule) => !expected.has(`typescript(${rule})`))).toEqual([]);
  });

  test("lint の行の例外 (by と allow) は、どれも repo にある file に当たる (消した file への例外を残さない)", () => {
    const files = existingRepoFiles();
    expect(files.length).toBeGreaterThan(0);
    expect(allowedGlobsMatchingNoFile(files)).toEqual([]);
  });

  test("buttonLinkView の import を止める行が名指す button-view の module は、repo にある (file を移すと止める行が黙って外れる)", () => {
    expect(existsSync(join(REPO_ROOT, `${SHARED_BUTTON_VIEW_MODULE}.ts`))).toBe(true);
  });

  test("lint の行の message が名指す file の path は、どれも repo にある file に当たる (file を移した変更は、message の path も替える)", () => {
    const files = existingRepoFiles();
    expect(files.length).toBeGreaterThan(0);
    expect(messagePathsMatchingNoFile(files)).toEqual([]);
  });

  test("型検査を外す例外は、表に並べた path と理由の組ごとに、その file にちょうど 1 つある (写した directive と、directive の無い表の行を残さない)", () => {
    const reasonsIn = (path: string) =>
      disableDirectivesIn(readFileSync(join(REPO_ROOT, path), "utf8")).flatMap(({ directive }) =>
        directive?.ruleNames.some(isUnsafeRule) === true && directive.reason !== undefined
          ? [directive.reason]
          : [],
      );
    for (const [path, reasons] of Object.entries(UNSAFE_TYPE_EXCEPTIONS)) {
      expect({ path, reasons: reasonsIn(path).toSorted() }).toEqual({
        path,
        reasons: [...reasons].toSorted(),
      });
    }
  });

  test("oxlint は規則の名前の無い disable を同じ行の plugin の指摘にも当て、行の表の指摘まで消すので、repo の disable の directive は「oxlint-disable-next-line 規則 -- 理由」の形だけにする", () => {
    const ignored = (readOxlintConfig().ignorePatterns ?? []).map((glob) => new Bun.Glob(glob));
    const offending = existingRepoFiles()
      .filter(
        (file) =>
          /\.(ts|tsx|mts|js|mjs|cjs)$/.test(file) && !ignored.some((glob) => glob.match(file)),
      )
      .flatMap((file) =>
        disableDirectivesOutsideNextLineForm(readFileSync(join(REPO_ROOT, file), "utf8")).map(
          (directive) => `${file}: ${directive}`,
        ),
      );
    expect(offending).toEqual([]);
  });

  test("「oxlint-disable-next-line 規則 -- 理由」の外の disable の directive は、形ごとに報告される", () => {
    expect(
      disableDirectivesOutsideNextLineForm(
        [
          "// oxlint-disable-line",
          "/* oxlint-disable */",
          "// eslint-disable-next-line typescript/no-unsafe-type-assertion -- 理由",
          "// oxlint-disable-next-line -- 理由",
          "// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 理由",
          'const probe = "// oxlint-disable-line";',
        ].join("\n"),
      ),
    ).toEqual([
      "// oxlint-disable-line",
      "/* oxlint-disable */",
      "// eslint-disable-next-line typescript/no-unsafe-type-assertion -- 理由",
      "// oxlint-disable-next-line -- 理由",
    ]);
  });
});
