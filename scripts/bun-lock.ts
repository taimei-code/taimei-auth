import { ok as ensure } from "node:assert";
import { fieldOf } from "./ci-script";

type Needs = Readonly<{ required: readonly string[]; optional: readonly string[] }>;
type Locked = Readonly<{
  name: string;
  version: string;
  identity: string;
  needs: Needs;
  commands: ReadonlyArray<string>;
}>;
type Direct = Readonly<{ name: string; range: string; production: boolean; from: string }>;
export type Lockfile = Readonly<{
  direct: ReadonlyMap<string, Direct>;
  packages: ReadonlyMap<string, Locked>;
}>;

export const LOCKFILE = "bun.lock";
export const DEFAULT_REGISTRY = "https://registry.npmjs.org";
const REGISTRY_ENTRY_TYPES = JSON.stringify(["string", "string", "object", "string"]);

export const nameAndVersionOf = (id: string) => {
  const at = id.indexOf("@", 1);
  return at > 0 ? { name: id.slice(0, at), version: id.slice(at + 1) } : undefined;
};

export const isDefaultRegistryEntry = (
  entry: readonly unknown[],
): entry is readonly [id: string, registry: "", metadata: object | null, integrity: string] =>
  JSON.stringify(entry.map((value) => typeof value)) === REGISTRY_ENTRY_TYPES && entry[1] === "";

const namesIn = (json: unknown, field: string): ReadonlyArray<readonly [string, string]> => {
  const dependencies = fieldOf(json, field) ?? {};
  ensure(typeof dependencies === "object", `${field} が object でない`);
  return Object.entries(dependencies).map(([name, range]: [string, unknown]) => {
    ensure(typeof range === "string", `${field} の ${name} の範囲が文字列でない`);
    return [name, range];
  });
};

const needsOf = (json: unknown): Needs => {
  const optionalPeers = fieldOf(json, "optionalPeers") ?? [];
  ensure(Array.isArray(optionalPeers), "optionalPeers が配列でない");
  return {
    required: namesIn(json, "dependencies").map(([name]) => name),
    optional: [...namesIn(json, "optionalDependencies"), ...namesIn(json, "peerDependencies")]
      .map(([name]) => name)
      .filter((name) => !optionalPeers.includes(name)),
  };
};

const commandsOf = (json: unknown): ReadonlyArray<string> => {
  const bin = fieldOf(json, "bin") ?? fieldOf(json, "binDir") ?? {};
  return typeof bin === "object" ? Object.keys(bin) : [JSON.stringify(bin)];
};

const objectIn = (json: unknown, field: string): object => {
  const value = fieldOf(json, field);
  ensure(typeof value === "object" && value !== null, `bun.lock に ${field} が無い`);
  return value;
};

const lockedOf = (path: string, entry: unknown, workspaces: object): Locked => {
  ensure(Array.isArray(entry), `bun.lock の ${path} が配列でない`);
  const fields: readonly unknown[] = entry;
  const id = String(fields[0]);
  const split = nameAndVersionOf(id);
  ensure(split !== undefined, `bun.lock の ${id} を名前と版に分けられない`);
  if (split.version.startsWith("workspace:")) {
    const workspace = fieldOf(workspaces, split.version.slice("workspace:".length));
    ensure(workspace !== undefined, `bun.lock に ${split.version} が無い`);
    return { ...split, identity: id, needs: needsOf(workspace), commands: [] };
  }
  ensure(isDefaultRegistryEntry(fields), `bun.lock の ${id} は既定の registry の entry でない`);
  return {
    ...split,
    identity: `${id} ${fields[3]}`,
    needs: needsOf(fields[2]),
    commands: commandsOf(fields[2]),
  };
};

export const lockfileOf = (text: string): Lockfile => {
  const lock: unknown = Bun.JSONC.parse(text);
  ensure(fieldOf(lock, "lockfileVersion") === 1, `bun.lock の lockfileVersion が 1 でない`);
  const workspaces = objectIn(lock, "workspaces");
  const direct = Object.entries(workspaces).flatMap(([dir, workspace]: [string, unknown]) =>
    ["dependencies", "optionalDependencies", "peerDependencies", "devDependencies"].flatMap(
      (field) =>
        namesIn(workspace, field).map(([name, range]) => {
          const production = field !== "devDependencies";
          const from = dir === "" ? "" : String(fieldOf(workspace, "name"));
          return [`${dir} ${field} ${name}`, { name, range, production, from }] as const;
        }),
    ),
  );
  return {
    direct: new Map(direct),
    packages: new Map(
      Object.entries(objectIn(lock, "packages")).map(([path, entry]: [string, unknown]) => [
        path,
        lockedOf(path, entry, workspaces),
      ]),
    ),
  };
};

const parentOf = (path: string) => path.replace(/(?:^|\/)(?:@[^/]+\/)?[^/]+$/, "");

export const lockedIn = (
  packages: Lockfile["packages"],
  from: string,
  name: string,
): Readonly<{ path: string; locked: Locked }> | undefined => {
  const path = from === "" ? name : `${from}/${name}`;
  const locked = packages.get(path);
  if (locked !== undefined) return { path, locked };
  return from === "" ? undefined : lockedIn(packages, parentOf(from), name);
};
