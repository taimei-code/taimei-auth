import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { RETIRING_ROWS } from "../../lint/oxlint-plugin.mjs";
import { readPackageJson } from "./config-invariant-helpers";
import { REPO_ROOT } from "./source-scan";

type RetireWhen = (typeof RETIRING_ROWS)[number]["retireWhen"];

const PLUGIN_PATH = join(REPO_ROOT, "lint/oxlint-plugin.mts");

const exportedNamesOf = async (module: string): Promise<string[]> => {
  const loaded: unknown = await import(module);
  return typeof loaded === "object" && loaded !== null ? Object.keys(loaded) : [];
};

const isRetirable = async (retireWhen: RetireWhen): Promise<boolean> => {
  switch (retireWhen.kind) {
    case "rootDependenciesRemoved": {
      const { dependencies, devDependencies } = readPackageJson();
      const installed = Object.keys({ ...dependencies, ...devDependencies });
      return retireWhen.names.every((name) => !installed.includes(name));
    }
    case "exportsRemoved": {
      const exported = await exportedNamesOf(retireWhen.module);
      return retireWhen.names.every((name) => !exported.includes(name));
    }
  }
};

describe("期限付きの lint の行は、消す条件を満たした変更で落ちて、行を消させる", () => {
  test.each(
    RETIRING_ROWS.map((row) => [row.name, row.retireWhen.issue, row.retireWhen] as const),
  )("%s は、#%d の消す条件をまだ満たしていない (満たしたら表から行を消す)", async (_name, _issue, retireWhen) => {
    expect(await isRetirable(retireWhen)).toBe(false);
  });

  test("行を消す条件は、message の文ではなく retireWhen に書く", () => {
    expect(readFileSync(PLUGIN_PATH, "utf8")).not.toMatch(/この行は[^"]*消す/);
  });
});
