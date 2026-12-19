import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Schema } from "effect";
import {
  decodeJson,
  diagnosticsOf,
  REPO_ROOT,
  TYPECHECK_TIMEOUT_MS,
  typecheckProject,
  UnknownRecord,
} from "./config-invariant-helpers";

const PACKAGE_ROOT = join(REPO_ROOT, "packages/auth-client");

const PackageJson = Schema.Struct({
  name: Schema.String,
  exports: UnknownRecord,
});

const packageJson = decodeJson(
  PackageJson,
  readFileSync(join(PACKAGE_ROOT, "package.json"), "utf8"),
);

const README = readFileSync(join(PACKAGE_ROOT, "README.md"), "utf8");

const FENCE_OPEN = /^ {0,3}(`{3,})([^`]*)$/;

const FENCE_CLOSE = /^ {0,3}(`{3,})\s*$/;

const TYPESCRIPT_LANGUAGES: ReadonlySet<string> = new Set(["ts", "typescript"]);

const MARKER = /^\s*<!-- typecheck(-skip)?(?::\s*(.*?))? -->$/;

const MANUAL_REDIRECT =
  'Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" })';

type Marker =
  | { readonly kind: "typecheck"; readonly declarations: string }
  | { readonly kind: "skip"; readonly reason: string }
  | { readonly kind: "missing" };

type ReadmeBlock = {
  readonly line: number;
  readonly body: string;
  readonly marker: Marker;
};

type Fence = ReadmeBlock & { readonly language: string; readonly closed: boolean };

const markerOf = (line: string | undefined): Marker => {
  const match = MARKER.exec(line ?? "");
  if (match === null) return { kind: "missing" };
  const [, skip, text = ""] = match;
  return skip === undefined
    ? { kind: "typecheck", declarations: text }
    : { kind: "skip", reason: text };
};

const fencesOf = (markdown: string): Fence[] => {
  const lines = markdown.split("\n");
  const fences: Fence[] = [];
  for (let open = 0; open < lines.length; open++) {
    const [, ticks = "", info = ""] = FENCE_OPEN.exec(lines[open] ?? "") ?? [];
    if (ticks === "") continue;
    const length = lines
      .slice(open + 1)
      .findIndex((line) => (FENCE_CLOSE.exec(line)?.[1]?.length ?? 0) >= ticks.length);
    const close = length === -1 ? lines.length : open + 1 + length;
    fences.push({
      line: open + 1,
      language: (info.trim().split(/\s+/)[0] ?? "").toLowerCase(),
      closed: length !== -1,
      body: `${lines.slice(open + 1, close).join("\n")}\n`,
      marker: markerOf(lines[open - 1]),
    });
    open = close;
  }
  return fences;
};

const tsBlocksOf = (fences: readonly Fence[]): Fence[] =>
  fences.filter(({ language }) => TYPESCRIPT_LANGUAGES.has(language));

const unclosedFenceViolations = (fences: readonly Fence[]): string[] =>
  fences.flatMap(({ line, closed }) => (closed ? [] : [`${line} 行目の fence が閉じていない`]));

const markerViolations = (blocks: readonly ReadmeBlock[]): string[] =>
  blocks.flatMap(({ line, marker }) => {
    if (marker.kind === "missing") return [`${line} 行目の ts の block の直前に marker が無い`];
    if (marker.kind === "skip" && marker.reason.trim() === "") {
      return [`${line} 行目の ts の block の typecheck-skip に理由が無い`];
    }
    return [];
  });

const typecheckedOf = (blocks: readonly ReadmeBlock[]) =>
  blocks.flatMap((block) =>
    block.marker.kind === "typecheck"
      ? [{ ...block, fileName: `readme-${block.line}.ts`, declarations: block.marker.declarations }]
      : [],
  );

const sdkSourcePaths = Object.fromEntries(
  Object.keys(packageJson.exports).map((subpath) => [
    subpath === "." ? packageJson.name : `${packageJson.name}/${subpath.slice(2)}`,
    [join(PACKAGE_ROOT, "src", `${subpath === "." ? "index" : subpath.slice(2)}.ts`)],
  ]),
);

const BROKEN_LINE = 'export const brokenExample: number = "README";';

const typecheckReadmeBlocksWithBrokenLine = (blocks: readonly ReadmeBlock[]) => {
  const files = typecheckedOf(blocks).map(({ fileName, declarations, body }) => {
    const source = `${declarations}\n${body}\nexport {};\n`;
    return { fileName, source: `${source}${BROKEN_LINE}\n`, brokenLine: source.split("\n").length };
  });
  const { output } = typecheckProject({
    prefix: "sdk-readme-examples-",
    files: Object.fromEntries(files.map(({ fileName, source }) => [fileName, source])),
    tsconfig: {
      compilerOptions: {
        target: "ES2023",
        module: "esnext",
        moduleResolution: "bundler",
        strict: true,
        skipLibCheck: true,
        types: [],
        paths: sdkSourcePaths,
      },
      files: files.map(({ fileName }) => fileName),
    },
  });
  const errors = diagnosticsOf(output).filter(({ severity }) => severity === "error");
  return {
    expected: files.map(({ fileName, brokenLine }) => [fileName, String(brokenLine), "TS2322"]),
    reported: errors.flatMap(({ location, code }) =>
      location === undefined ? [] : [[location.file, String(location.line), code]],
    ),
    errorCount: errors.length,
  };
};

const readmeFences = fencesOf(README);

const readmeBlocks = tsBlocksOf(readmeFences);

describe("SDK の README の ts の block は、marker で型検査の扱いを宣言する", () => {
  test("README の ts の block は、どれも直前の行に typecheck、typecheck: 宣言、typecheck-skip: 理由 のどれかを持つ", () => {
    expect(readmeBlocks.length).toBeGreaterThan(0);
    expect([...unclosedFenceViolations(readmeFences), ...markerViolations(readmeBlocks)]).toEqual(
      [],
    );
  });

  test("info string 付きの fence と、末尾に空白のある閉じ fence も block として読み、marker の無い block と理由の無い typecheck-skip を行番号で報告する", () => {
    const markdown = [
      "<!-- typecheck -->",
      "```ts title=a.ts",
      "const a = 1;",
      "```  ",
      "",
      "```ts title=b.ts",
      "const b = 2;",
      "```",
      "<!-- typecheck-skip: -->",
      "```ts",
      "const c = 3;",
      "```",
      "<!-- typecheck: declare const x: string; -->",
      "```ts",
      "const d = x;",
      "```",
    ].join("\n");

    const blocks = tsBlocksOf(fencesOf(markdown));

    expect(blocks.map(({ line, body }) => [line, body])).toEqual([
      [2, "const a = 1;\n"],
      [6, "const b = 2;\n"],
      [10, "const c = 3;\n"],
      [14, "const d = x;\n"],
    ]);
    expect(markerViolations(blocks)).toEqual([
      "6 行目の ts の block の直前に marker が無い",
      "10 行目の ts の block の typecheck-skip に理由が無い",
    ]);
    expect(
      typecheckedOf(blocks).map(({ fileName, declarations }) => [fileName, declarations]),
    ).toEqual([
      ["readme-2.ts", ""],
      ["readme-14.ts", "declare const x: string;"],
    ]);
  });

  test("typescript と書いた fence と字下げした fence も ts の block として読み、ほかの言語の fence の中の ```ts の行は block にせず、閉じない fence を行番号で報告する", () => {
    const markdown = [
      "````md",
      "```ts",
      "const nested = 1;",
      "```",
      "````",
      "<!-- typecheck -->",
      "```TypeScript",
      "const upper = 2;",
      "```",
      "- 箇条書き",
      "  <!-- typecheck -->",
      "  ```ts",
      "  const indented = 3;",
      "  ```",
      "```tsv",
      "a\tb",
      "```",
      "```ts",
      "const unclosed = 4;",
    ].join("\n");

    const fences = fencesOf(markdown);

    expect(tsBlocksOf(fences).map(({ line, body }) => [line, body])).toEqual([
      [7, "const upper = 2;\n"],
      [12, "  const indented = 3;\n"],
      [18, "const unclosed = 4;\n"],
    ]);
    expect(unclosedFenceViolations(fences)).toEqual(["18 行目の fence が閉じていない"]);
    expect(markerViolations(tsBlocksOf(fences))).toEqual([
      "18 行目の ts の block の直前に marker が無い",
    ]);
  });
});

describe("SDK の README の型検査する例は、そのまま書き写せる", () => {
  test(
    "typecheck の block は SDK の src に対して型検査を通り、各 block の末尾に足した型の合わない行だけが落ちる (1 回の型検査で、block を実際に読んでいることも確かめる)",
    () => {
      const { expected, reported, errorCount } = typecheckReadmeBlocksWithBrokenLine(readmeBlocks);

      expect(expected.length).toBeGreaterThan(0);
      expect(reported).toEqual(expected);
      expect(errorCount).toBe(expected.length);
    },
    TYPECHECK_TIMEOUT_MS * 2,
  );

  test("HttpApiClient.make を呼ぶ例は、どれも redirect: manual を FetchHttpClient.RequestInit に渡す (follow だと auth ホストの 302 を辿る)", () => {
    const clientBlocks = readmeBlocks.filter(({ body }) => body.includes("HttpApiClient.make("));

    expect(clientBlocks.length).toBeGreaterThan(0);
    expect(
      clientBlocks.filter(({ body }) => !body.includes(MANUAL_REDIRECT)).map(({ line }) => line),
    ).toEqual([]);
  });
});

describe("tsgo の診断の出力は、位置 (file・行・列)・重大度・code に分けて読む", () => {
  test("path に空白があっても file として読み、code が TS の後の数字全部になり、重大度ごとに読み分け、位置の無い診断 (tsconfig の誤りなど) も読み、診断でない行は読まない", () => {
    expect(
      diagnosticsOf(
        [
          "my dir/a b.ts(3,7): error TS2322: Type 'string' is not assignable to type 'number'.",
          "src/x.ts(10,2): warning TS377135: experimental API",
          "src/y.ts(1,1): suggestion TS80006: could be simpler",
          "src/z.ts(2,5): message TS6133: unused",
          "src/long.ts(4,4): error TS3771350: code longer than the warning code",
          "error TS5023: Unknown compiler option 'probe'.",
          "Found 2 errors in 2 files.",
        ].join("\n"),
      ),
    ).toEqual([
      {
        location: { file: "my dir/a b.ts", line: 3, column: 7 },
        severity: "error",
        code: "TS2322",
      },
      {
        location: { file: "src/x.ts", line: 10, column: 2 },
        severity: "warning",
        code: "TS377135",
      },
      {
        location: { file: "src/y.ts", line: 1, column: 1 },
        severity: "suggestion",
        code: "TS80006",
      },
      { location: { file: "src/z.ts", line: 2, column: 5 }, severity: "message", code: "TS6133" },
      {
        location: { file: "src/long.ts", line: 4, column: 4 },
        severity: "error",
        code: "TS3771350",
      },
      { location: undefined, severity: "error", code: "TS5023" },
    ]);
  });
});

describe("tsgo の診断の出力の読み方は、行頭・大文字小文字・区切りの : まで厳密に決まっている", () => {
  test("path に括弧があり、message にも (n,n): error TSn: が入る行は、最初の位置で 1 件だけ読む", () => {
    expect(
      diagnosticsOf("src/(g)/p.ts(1,2): error TS1005: expected '(3,4): error TS9: z'"),
    ).toEqual([
      { location: { file: "src/(g)/p.ts", line: 1, column: 2 }, severity: "error", code: "TS1005" },
    ]);
  });

  test("code の後の : が無い行・重大度が大文字や code が小文字の行・file が空の位置・行頭に無い診断は読まない", () => {
    expect(
      diagnosticsOf(
        [
          "src/a.ts(1,1): error TS2322 no colon",
          "src/a.ts(1,1): ERROR TS2322: x",
          "src/a.ts(1,1): error ts2322: x",
          "(1,2): error TS2322: empty file",
          "note: error TS9: not at the start of a line",
        ].join("\n"),
      ),
    ).toEqual([]);
  });

  test("字下げした診断は、字下げを含めた file として読む", () => {
    expect(diagnosticsOf("  src/a.ts(1,1): error TS2322: x")).toEqual([
      { location: { file: "  src/a.ts", line: 1, column: 1 }, severity: "error", code: "TS2322" },
    ]);
  });

  test("CRLF で区切った出力も、行ごとに読む", () => {
    expect(
      diagnosticsOf("src/c.ts(5,6): error TS2322: x\r\nsrc/d.ts(7,8): warning TS1: y\r\n"),
    ).toEqual([
      { location: { file: "src/c.ts", line: 5, column: 6 }, severity: "error", code: "TS2322" },
      { location: { file: "src/d.ts", line: 7, column: 8 }, severity: "warning", code: "TS1" },
    ]);
  });
});
