import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type AstNode, memo, stringOf } from "../engine/ast.mts";
import { configRootOf } from "../engine/paths.mts";
import type { Rules } from "../engine/rule.mts";
import { REPO } from "./scopes.mts";

const SUPERSEDED_STATUS =
  /^## Status\s+(?:Superseded by |\[ADR-\d{4}\]\([^)]+\) により Superseded)/m;

const adrsInForceIn = memo((root): ReadonlySet<string> => {
  const dir = join(root, "docs/adr");
  return new Set(
    readdirSync(dir)
      .filter(
        (file) =>
          file.endsWith(".md") && !SUPERSEDED_STATUS.test(readFileSync(join(dir, file), "utf8")),
      )
      .map((file) => file.slice(0, 4)),
  );
});

export const deadAdrsCitedIn = (text: string, root: string): readonly string[] =>
  [...text.matchAll(/(?:ADR-|docs\/adr\/)(\d{4})/g)]
    .map(([, number = ""]) => number)
    .filter((number) => !adrsInForceIn(root).has(number));

export const adrRules = {
  "cited-adr-in-force": {
    in: REPO,
    by: ["lint/rules/adr.mts", "src/__tests__/oxlint-rules.test.ts"],
    tests: true,
    check: (report, { filename }) => {
      const check = (node: AstNode) => {
        const text = stringOf(node) ?? "";
        if (deadAdrsCitedIn(text, configRootOf(dirname(filename))).length > 0) {
          report(node);
        }
      };
      return { Literal: check, TemplateLiteral: check };
    },
    message:
      "lint の文言・試験名などの文字列で引く ADR は、今も効くものだけにする。docs/adr に無い番号と、置き換え済みの ADR (Status が「Superseded by」か「により Superseded」で始まる) を案内しない",
    at: ["src/probe.ts", "src/__tests__/probe.ts"],
    bad: [
      'export const message = "理由は ADR-9001 にある";',
      `export const message = (at: number) => \`\${at} (docs/adr/9001-old.md)\`;`,
      'export const message = "理由は ADR-9003 にある";',
    ],
    ok: 'export const message = "理由は ADR-9002 (docs/adr/9002-new.md) にある";',
  },
} satisfies Rules;
