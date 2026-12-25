import { describe, expect, test } from "bun:test";
import { diagnosticsOf } from "./config-invariant-helpers";

const diagnostic = (
  file: string,
  line: number,
  column: number,
  code: string,
  severity = "error",
) => ({ location: { file, line, column }, severity, code });

describe("tsgo の診断の出力は、位置 (file・行・列)・重大度・code に分けて読む", () => {
  test.each([
    [
      "path の空白は file に含め、重大度を読み分け、code は数字の全部を読み、位置の無い診断も読み、診断でない行は読まない",
      [
        "my dir/a b.ts(3,7): error TS2322: Type 'string' is not assignable to type 'number'.",
        "src/x.ts(10,2): warning TS377135: experimental API",
        "src/y.ts(1,1): suggestion TS80006: could be simpler",
        "src/z.ts(2,5): message TS6133: unused",
        "error TS5023: Unknown compiler option 'probe'.",
        "Found 2 errors in 2 files.",
      ].join("\n"),
      [
        diagnostic("my dir/a b.ts", 3, 7, "TS2322"),
        diagnostic("src/x.ts", 10, 2, "TS377135", "warning"),
        diagnostic("src/y.ts", 1, 1, "TS80006", "suggestion"),
        diagnostic("src/z.ts", 2, 5, "TS6133", "message"),
        { location: undefined, severity: "error", code: "TS5023" },
      ],
    ],
    [
      "path に括弧があり message にも (n,n): error TSn: がある行は、最初の位置で 1 件だけ読む",
      "src/(g)/p.ts(1,2): error TS1005: expected '(3,4): error TS9: z'",
      [diagnostic("src/(g)/p.ts", 1, 2, "TS1005")],
    ],
    [
      "code の後の : が無い行、重大度が大文字や code が小文字の行、file が空の位置、行頭に無い診断は読まない",
      [
        "src/a.ts(1,1): error TS2322 no colon",
        "src/a.ts(1,1): ERROR TS2322: x",
        "src/a.ts(1,1): error ts2322: x",
        "(1,2): error TS2322: empty file",
        "note: error TS9: not at the start of a line",
      ].join("\n"),
      [],
    ],
    [
      "字下げは file に含め、CRLF で区切った出力も行ごとに読む",
      "  src/c.ts(5,6): error TS2322: x\r\nsrc/d.ts(7,8): warning TS1: y\r\n",
      [diagnostic("  src/c.ts", 5, 6, "TS2322"), diagnostic("src/d.ts", 7, 8, "TS1", "warning")],
    ],
  ])("%s", (_, output, expected) => {
    expect<unknown>(diagnosticsOf(output)).toEqual(expected);
  });
});
