import { expect, test } from "bun:test";
import { orgCodeLabelJa } from "../org-code";

test.each([
  ["PERSONAL", "個人事業主"],
  ["CORPORATE", "法人"],
] as const)("事業所の区分 %s は %s と表示する", (orgCode, label) => {
  expect(orgCodeLabelJa(orgCode)).toBe(label);
});
