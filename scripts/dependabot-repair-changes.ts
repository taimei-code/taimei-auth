import { ok as ensure } from "node:assert";
import { readdir, readFile, readlink } from "node:fs/promises";
import { join, relative } from "node:path";
import { argv } from "node:process";
import { isDeepStrictEqual } from "node:util";
import { ciStep } from "./ci-script";
import { type Change, encodedChanges, holdsClaudeToken } from "./dependabot-repair";

type Entry = Readonly<{ kind: "file" | "link"; content: Buffer }>;

const entriesIn = async (root: string): Promise<ReadonlyMap<string, Entry>> => {
  const found = await readdir(root, { recursive: true, withFileTypes: true });
  return new Map(
    await Promise.all(
      found
        .filter((entry) => !entry.isDirectory())
        .map(async (entry): Promise<readonly [string, Entry]> => {
          const at = join(entry.parentPath, entry.name);
          const path = relative(root, at);
          ensure(entry.isFile() || entry.isSymbolicLink(), `${path} が普通の file でない`);
          return [
            path,
            entry.isFile()
              ? { kind: "file", content: await readFile(at) }
              : { kind: "link", content: Buffer.from(await readlink(at)) },
          ];
        }),
    ),
  );
};

export const changesBetween = async (
  original: string,
  edited: string,
): Promise<ReadonlyArray<Change>> => {
  const [before, after] = await Promise.all([entriesIn(original), entriesIn(edited)]);
  return [...new Set([...before.keys(), ...after.keys()])]
    .toSorted()
    .flatMap((path): ReadonlyArray<Change> => {
      const [old, next] = [before.get(path), after.get(path)];
      if (isDeepStrictEqual(old, next)) return [];
      ensure(old?.kind !== "link" && next?.kind !== "link", `${path} の symlink が変わった`);
      if (next === undefined) return [{ path, status: "deleted", content: Buffer.of() }];
      ensure(
        !holdsClaudeToken(`${path}\n${next.content.toString()}`),
        "直した file に token の形の文字列がある",
      );
      return [{ path, status: old === undefined ? "added" : "modified", content: next.content }];
    });
};

export const LIST_CHANGES = ciStep({ receives: {}, returns: [] });

if (import.meta.main) {
  await LIST_CHANGES.run(async () => {
    const [, , original, edited, output] = argv;
    ensure(
      original !== undefined && edited !== undefined && output !== undefined,
      "元の tree、直した tree、書き出す file の path を渡す",
    );
    await Bun.write(output, encodedChanges(await changesBetween(original, edited)));
    return {};
  });
}
