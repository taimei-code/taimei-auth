import { ok as ensure } from "node:assert";
import { normalize, resolve, sep } from "node:path";
import { argv } from "node:process";
import { DEFAULT_REGISTRY, LOCKFILE, type Lockfile, lockfileOf } from "./bun-lock";
import { ciStep, fieldOf } from "./ci-script";
import { COMPARED_FILES_LIMIT, isCommitBy } from "./dependabot-gate";
import { REPAIR_APP } from "./dependabot-repair";
import { plannedOf, type Selected } from "./dependabot-review";
import { fileAt, type GitHubRepository, githubRepository, listOf, textOf } from "./github";

const READABLE_FILE_MAX_BYTES = 5_000_000;
const ARCHIVE_MAX_BYTES = 5_000_000;
const SEARCH_IGNORE_FILE = /(?:^|\/)\.(?:git|rg|)ignore$/;
const EXPECTED_BINARY = /\.(?:map|node|wasm|exe|png|jpe?g|gif|ico|webp|woff2?|ttf|otf)$/i;
const PLATFORM_PACKAGE =
  /[-/](?:aix|android|darwin|freebsd|linux|netbsd|openbsd|openharmony|sunos|win32)(?:-|$)/;
const DOWNLOAD_TIMEOUT_MS = 60_000;
const USED_ACTION = /^([-+])\s*(?:-\s*)?uses:\s*([\w.-]+\/[\w.-]+)\S*@([0-9a-f]{40})\b/gm;

type Material = ReadonlyMap<string, string | Blob>;
type Download = (name: string, version: string) => Promise<Uint8Array | undefined>;

const patchesOf = (compared: unknown) => {
  const files = listOf(compared, "files");
  return [
    ...(files.length < COMPARED_FILES_LIMIT
      ? []
      : ["(GitHub が返した file はここまでで、続きがある)"]),
    ...files.map((file) => {
      const patch = fieldOf(file, "patch");
      return [
        `=== ${textOf(file, "filename")} (${textOf(file, "status")})`,
        typeof patch === "string" ? patch : "(GitHub が差分を返さない)",
      ].join("\n");
    }),
  ].join("\n\n");
};

export const movedActionsIn = (patches: string) => {
  const used = [...patches.matchAll(USED_ACTION)].map(([, sign, repository = "", sha = ""]) => ({
    isNew: sign === "+",
    repository,
    sha,
  }));
  const moves = used
    .filter(({ isNew }) => isNew)
    .flatMap((next) =>
      used
        .filter(({ isNew, repository }) => !isNew && repository === next.repository)
        .map(({ repository, sha }) => ({ repository, range: `${sha}...${next.sha}` })),
    );
  return [...new Map(moves.map((move) => [`${move.repository} ${move.range}`, move])).values()];
};

const downloadFromRegistry: Download = async (name, version) => {
  const url = `${DEFAULT_REGISTRY}/${name}/-/${name.split("/").at(-1)}-${version}.tgz`;
  const response = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  ensure(response.ok, `${url} が ${response.status} で失敗した`);
  return Number(response.headers.get("content-length")) > ARCHIVE_MAX_BYTES
    ? undefined
    : response.bytes();
};

export const pathInside = (root: string, path: string) => {
  const inside = resolve(root, path);
  ensure(
    inside.startsWith(`${resolve(root)}${sep}`),
    `資料の置き場の外を指す path がある: ${path}`,
  );
  return inside;
};

export const changedPackagesOf = (base: Lockfile, head: Lockfile) => {
  const inBase = [...base.packages.values()];
  const changed = [...head.packages].flatMap(([path, next]) => {
    const before = base.packages.get(path);
    const isMoved = before === undefined && inBase.some((each) => each.identity === next.identity);
    return before?.identity === next.identity || isMoved
      ? []
      : [{ path, old: before ?? inBase.find((each) => each.name === next.name), new: next }];
  });
  const distinct = new Map(
    changed.map((each) => [`${each.old?.identity} → ${each.new.identity}`, each]),
  );
  return [...distinct.values()].flatMap((each) =>
    (["old", "new"] as const).flatMap((side) => {
      const locked = each[side];
      return locked === undefined || locked.version.startsWith("workspace:")
        ? []
        : [{ directory: `${side}/${each.path.replaceAll("/", "+")}`, ...locked }];
    }),
  );
};

const isReadableText = async (path: string, file: Blob) =>
  file.size <= READABLE_FILE_MAX_BYTES &&
  !path.endsWith(".map") &&
  !new Uint8Array(await file.arrayBuffer()).includes(0);

export const isExpectedBinary = (name: string, entry: string) =>
  PLATFORM_PACKAGE.test(name) || EXPECTED_BINARY.test(entry);

const entriesOf = async (id: string, directory: string, archive: Uint8Array) => {
  const entries = new Map<string, Blob>();
  for (const [entry, file] of await new Bun.Archive(archive).files()) {
    const path = normalize(entry);
    pathInside(directory, path);
    ensure(!entries.has(path), `${id} に、同じ file を指す path が 2 つある: ${entry}`);
    entries.set(path, file);
  }
  return entries;
};

const packageMaterial = async (download: Download, base: Lockfile, head: Lockfile) => {
  const files = new Map<string, Blob>();
  const skipped: string[] = [];
  const unread: string[] = [];
  const leaveOut = (name: string, entry: string, text: string) =>
    (isExpectedBinary(name, entry) ? skipped : unread).push(text);
  const place = async (name: string, directory: string, entries: ReadonlyMap<string, Blob>) => {
    for (const [path, file] of entries) {
      const placed = `${directory}/${path}`;
      if (await isReadableText(path, file)) {
        files.set(SEARCH_IGNORE_FILE.test(path) ? `${placed}.txt` : placed, file);
      } else leaveOut(name, path, placed);
    }
  };
  for (const { directory, name, version } of changedPackagesOf(base, head)) {
    const id = `${name}@${version}`;
    const archive = await download(name, version);
    if (archive === undefined) leaveOut(name, "", `${directory} (${id})`);
    else await place(name, directory, await entriesOf(id, directory, archive));
  }
  return { files, skipped, unread };
};

export const materialOf = async (
  repositoryNamed: (repository?: string) => GitHubRepository,
  download: Download,
  { number, head, notes }: Selected,
): Promise<Material> => {
  const github = repositoryNamed();
  const [pull, compared] = await Promise.all([
    github("GET", `/pulls/${number}`),
    github("GET", `/compare/main...${head}`),
  ]);
  const base = textOf(fieldOf(compared, "merge_base_commit"), "sha");
  const patches = patchesOf(compared);
  const [baseLock, headLock] = await Promise.all([
    fileAt(github, LOCKFILE, base),
    fileAt(github, LOCKFILE, head),
  ]);
  const [packages, actions] = await Promise.all([
    packageMaterial(download, lockfileOf(baseLock), lockfileOf(headLock)),
    Promise.all(
      movedActionsIn(patches).map(
        async ({ repository, range }) =>
          [
            `actions/${repository}/${range}.diff`,
            patchesOf(await repositoryNamed(repository)("GET", `/compare/${range}`)),
          ] as const,
      ),
    ),
  ]);
  return new Map<string, string | Blob>([
    ["pull.md", `# ${textOf(pull, "title")}\n\n${textOf(pull, "body")}`],
    ["pull.diff", patches],
    ["gate.md", notes.map((note) => `- ${note}`).join("\n")],
    [
      "repair.md",
      listOf(compared, "commits")
        .filter((commit) => isCommitBy(REPAIR_APP, commit))
        .map((commit) => `- ${textOf(commit, "sha")}`)
        .join("\n"),
    ],
    ["skipped.md", packages.skipped.map((path) => `- ${path}`).join("\n")],
    ["unread.md", packages.unread.map((path) => `- ${path}`).join("\n")],
    ...actions,
    ...packages.files,
  ]);
};

export const writeMaterial = async (
  root: string | undefined,
  selected: Selected,
  extra: Material = new Map(),
) => {
  ensure(root !== undefined, "資料を置く dir を渡す");
  const material = await materialOf(githubRepository, downloadFromRegistry, selected);
  await Promise.all(
    [...material, ...extra].map(([path, content]) => Bun.write(pathInside(root, path), content)),
  );
};

export const COLLECT_MATERIAL = ciStep({
  receives: { GITHUB_TOKEN: "required", PULL: "required" },
  returns: [],
});

if (import.meta.main) {
  await COLLECT_MATERIAL.run(async ({ PULL }) => {
    await writeMaterial(argv[2], plannedOf(PULL));
    return {};
  });
}
