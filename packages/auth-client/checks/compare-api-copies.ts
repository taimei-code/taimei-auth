import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Predicate, Schema } from "effect";

export const REPO_ROOT = join(import.meta.dir, "../../..");

const PACKAGE_JSON = "packages/auth-client/package.json";
export const OPENAPI_COPY = "packages/auth-client/api/consumer-api.openapi.json";
export const EXPORT_LIST = "packages/auth-client/api/exports.txt";

type Side = "request" | "response";

const recordOf = (value: unknown) => (Predicate.isObject(value) ? value : {});

const listOf = (value: unknown): ReadonlyArray<unknown> => (Array.isArray(value) ? value : []);

const mapEntries = (value: unknown, map: (child: unknown, key: string) => unknown) =>
  Object.fromEntries(Object.entries(recordOf(value)).map(([key, child]) => [key, map(child, key)]));

const withoutRefs = (
  node: unknown,
  schemas: Readonly<Record<string, unknown>>,
  opened: ReadonlyArray<string> = [],
): unknown => {
  if (Array.isArray(node)) return node.map((item) => withoutRefs(item, schemas, opened));
  if (!Predicate.isObject(node)) return node;
  const { $ref, ...siblings } = node;
  if (typeof $ref !== "string" || opened.includes($ref)) {
    return mapEntries(node, (child) => withoutRefs(child, schemas, opened));
  }
  const target = schemas[$ref.replace("#/components/schemas/", "")];
  if (target === undefined) throw new Error(`components.schemas に無い ${$ref} は比べられない`);
  return withoutRefs({ ...recordOf(target), ...siblings }, schemas, [...opened, $ref]);
};

const withoutAddedFields = (base: unknown, head: unknown, side: Side): unknown => {
  if (Array.isArray(head)) {
    return head.map((item, index) => withoutAddedFields(listOf(base)[index], item, side));
  }
  if (!Predicate.isObject(head)) return head;
  const before = recordOf(base);
  const required = listOf(head.required);
  const added =
    before.additionalProperties === false
      ? Object.keys(recordOf(head.properties)).filter(
          (name) =>
            !Object.hasOwn(recordOf(before.properties), name) &&
            (side === "response" || !required.includes(name)),
        )
      : [];
  return mapEntries(head, (child, key) => {
    if (key === "properties") {
      return Object.fromEntries(
        Object.entries(recordOf(child))
          .filter(([name]) => !added.includes(name))
          .map(([name, schema]) => [
            name,
            withoutAddedFields(recordOf(before.properties)[name], schema, side),
          ]),
      );
    }
    if (key === "required" && added.length > 0) {
      const kept = required.filter((name) => !added.some((each) => each === name));
      return kept.length === 0 && before.required === undefined ? undefined : kept;
    }
    return withoutAddedFields(before[key], child, side);
  });
};

const withoutAddedParameters = (base: unknown, head: unknown) =>
  listOf(head).filter((parameter) => {
    const { name, in: location, required } = recordOf(parameter);
    return (
      required !== false ||
      listOf(base).some((each) => recordOf(each).name === name && recordOf(each).in === location)
    );
  });

const partsOf = (operation: unknown): Readonly<Record<string, unknown>> => {
  const { responses, ...request } = recordOf(operation);
  return {
    ...request,
    ...Object.fromEntries(
      Object.entries(recordOf(responses)).map(([status, answer]) => [
        `responses.${status}`,
        answer,
      ]),
    ),
  };
};

const changedParts = (base: unknown, head: unknown) => {
  const before = partsOf(base);
  const after = partsOf(head);
  return Object.keys({ ...before, ...after }).filter((part) => {
    const side = part.startsWith("responses.") ? "response" : "request";
    const kept =
      part === "parameters" ? withoutAddedParameters(before[part], after[part]) : after[part];
    return !Bun.deepEquals(before[part], withoutAddedFields(before[part], kept, side));
  });
};

const operationsOf = (document: unknown) => {
  const { paths, components } = recordOf(document);
  const schemas = recordOf(recordOf(components).schemas);
  return new Map(
    Object.entries(recordOf(paths)).flatMap(([path, item]) =>
      Object.entries(recordOf(item)).map(
        ([method, operation]) =>
          [`${method.toUpperCase()} ${path}`, withoutRefs(operation, schemas)] as const,
      ),
    ),
  );
};

const outsideOperations = (document: unknown) => {
  const { paths: _paths, tags: _tags, components, ...rest } = recordOf(document);
  const { schemas: _schemas, ...otherComponents } = recordOf(components);
  return { ...rest, components: otherComponents };
};

export const openApiBreaks = (baseText: string, headText: string): ReadonlyArray<string> => {
  const base: unknown = JSON.parse(baseText);
  const head: unknown = JSON.parse(headText);
  const after = operationsOf(head);
  return [
    ...(Bun.deepEquals(outsideOperations(base), outsideOperations(head))
      ? []
      : ["OpenAPI の paths と schemas の外 (openapi、info、security) が変わった"]),
    ...[...operationsOf(base)].flatMap(([operation, before]) =>
      after.has(operation)
        ? changedParts(before, after.get(operation)).map(
            (part) => `${operation}: ${part} が変わった`,
          )
        : [`${operation}: 無くなった`],
    ),
  ];
};

export const removedExports = (base: string, head: string): ReadonlyArray<string> => {
  const kept = new Set(head.split("\n"));
  return base
    .split("\n")
    .filter((line) => !kept.has(line))
    .map((line) => `export が無くなった: ${line}`);
};

const ENV_WITHOUT_GIT_VARIABLES = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")),
);

const git = (repo: string, ...args: ReadonlyArray<string>) =>
  Bun.spawnSync(["git", ...args], {
    cwd: repo,
    env: ENV_WITHOUT_GIT_VARIABLES,
    stdout: "pipe",
    stderr: "pipe",
  });

const gitOutput = (repo: string, ...args: ReadonlyArray<string>) => {
  const ran = git(repo, ...args);
  if (ran.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} が失敗した: ${ran.stderr.toString().trim()}`);
  }
  return ran.stdout.toString();
};

const PackageJson = Schema.fromJsonString(Schema.Struct({ version: Schema.String }));

const majorOf = (packageJson: string) =>
  Number(Schema.decodeUnknownSync(PackageJson)(packageJson).version.split(".")[0]);

export const compareApiCopies = (ref: string | undefined, repo: string = REPO_ROOT) => {
  if (ref === undefined) {
    throw new Error("usage: bun packages/auth-client/checks/compare-api-copies.ts <base ref>");
  }
  const commit = gitOutput(repo, "rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`);
  const baseOf = (path: string) => gitOutput(repo, "show", `${commit.trim()}:${path}`);
  const headOf = (path: string) => readFileSync(join(repo, path), "utf8");
  const baseHasExportList =
    git(repo, "cat-file", "-e", `${commit.trim()}:${EXPORT_LIST}`).exitCode === 0;
  const notices = baseHasExportList
    ? []
    : [`::notice::${ref} に ${EXPORT_LIST} が無いので、export の削除は比べていない`];
  const breaks = [
    ...openApiBreaks(baseOf(OPENAPI_COPY), headOf(OPENAPI_COPY)),
    ...(baseHasExportList ? removedExports(baseOf(EXPORT_LIST), headOf(EXPORT_LIST)) : []),
  ];
  if (breaks.length === 0) {
    return { exitCode: 0, lines: [...notices, "SDK の互換: 破壊的変更なし"] };
  }
  const baseMajor = majorOf(baseOf(PACKAGE_JSON));
  const majorRaised = majorOf(headOf(PACKAGE_JSON)) > baseMajor;
  const verdict = majorRaised
    ? `::notice::破壊的変更がある。SDK の major が ${baseMajor} から上がっている`
    : `::error::破壊的変更がある。SDK の major を上げる (${PACKAGE_JSON} の version、${ref} は major ${baseMajor})`;
  return { exitCode: majorRaised ? 0 : 1, lines: [...notices, ...breaks, verdict] };
};

if (import.meta.main) {
  const { exitCode, lines } = compareApiCopies(process.argv[2]);
  for (const line of lines) console.log(line);
  process.exit(exitCode);
}
