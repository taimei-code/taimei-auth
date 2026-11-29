import { describe, expect, test } from "bun:test";
import { TYPECHECK_TIMEOUT_MS, typecheckFixture } from "./config-invariant-helpers";

const toneLabel = (parameterType: string) => `
import { Schema } from "effect";

export const Tone = Schema.Literals(["Success", "Error"]);
export type Tone = typeof Tone.Type;

export const toneLabel = (tone: ${parameterType}): string => tone;
`;

const typecheckTone = (fileName: string, parameterType: string) =>
  typecheckFixture({
    prefix: "effect-language-service-suggestions-",
    fileName,
    source: toneLabel(parameterType),
  });

describe("effect の言語サービスが勧める書き方から外れた file は、型検査で落ちる", () => {
  test.each([
    { name: "製品の file", fileName: "tone.ts" },
    { name: "test の file", fileName: "tone.test.ts" },
  ])(
    "$name で、型の名前で書ける所を typeof の Type で書くと、終了コードが 0 でなく勧めの規則の名前が出る",
    ({ fileName }) => {
      const result = typecheckTone(fileName, "typeof Tone.Type");

      expect(result.exitCode).not.toBe(0);
      expect(result.output).toContain("unnecessaryTypeofType");
    },
    TYPECHECK_TIMEOUT_MS,
  );

  test(
    "同じ内容を勧めのとおりに型の名前で書いた file は、型検査を通り何も出力しない",
    () => {
      expect(typecheckTone("tone.ts", "Tone")).toEqual({ exitCode: 0, output: "" });
    },
    TYPECHECK_TIMEOUT_MS,
  );
});
