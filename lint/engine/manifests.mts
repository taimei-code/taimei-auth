import { readFileSync } from "node:fs";
import { join } from "node:path";
import { memo } from "./ast.mts";

const recordIn = (container: unknown, key: string): object => {
  const value: unknown =
    typeof container === "object" && container !== null
      ? Object.entries(container).find(([name]) => name === key)?.[1]
      : undefined;
  return typeof value === "object" && value !== null ? value : {};
};

const packageNamesIn = (manifest: string, section: "dependencies" | "peerDependencies") =>
  memo((root): readonly string[] =>
    Object.keys(recordIn(JSON.parse(readFileSync(join(root, manifest), "utf8")), section)),
  );

export const sdkPeerDependenciesOf = packageNamesIn(
  "packages/auth-client/package.json",
  "peerDependencies",
);

export const dependenciesOf = packageNamesIn("package.json", "dependencies");
