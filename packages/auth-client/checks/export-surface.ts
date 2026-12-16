import { cp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Array as Arr, Effect, Order, Schema } from "effect";
import { reasonOf, scratchDirectory } from "./check-cli";
import { API, type Project, SymbolFlags, type Symbol as TsSymbol } from "typescript/unstable/async";
import { type Node, SyntaxKind } from "typescript/unstable/ast";
import {
  isExportDeclaration,
  isExportSpecifier,
  isImportClause,
  isImportEqualsDeclaration,
  isImportSpecifier,
} from "typescript/unstable/ast/is";

export type Meaning = "value" | "type";

export type ExportSurface = ReadonlyMap<string, ReadonlyMap<string, ReadonlySet<Meaning>>>;

export type RemovedExport = {
  readonly subpath: string;
  readonly name: string;
  readonly meaning: Meaning;
};

const MEANING_RANK: Readonly<Record<Meaning, number>> = { value: 0, type: 1 };

const MEANING_FLAGS: ReadonlyArray<readonly [Meaning, SymbolFlags]> = [
  ["value", SymbolFlags.Value],
  ["type", SymbolFlags.Type | SymbolFlags.Namespace],
];

const BOTH_MEANINGS: ReadonlySet<Meaning> = new Set(["value", "type"]);

const bySubpathNameMeaning: Order.Order<RemovedExport> = Order.combineAll([
  Order.mapInput(Order.String, (removed: RemovedExport) => removed.subpath),
  Order.mapInput(Order.String, (removed: RemovedExport) => removed.name),
  Order.mapInput(Order.Number, (removed: RemovedExport) => MEANING_RANK[removed.meaning]),
]);

export const removedExports = (
  base: ExportSurface,
  head: ExportSurface,
): ReadonlyArray<RemovedExport> =>
  Arr.sort(
    [...base].flatMap(([subpath, names]) =>
      [...names].flatMap(([name, meanings]) =>
        [...meanings]
          .filter((meaning) => head.get(subpath)?.get(name)?.has(meaning) !== true)
          .map((meaning) => ({ subpath, name, meaning })),
      ),
    ),
    bySubpathNameMeaning,
  );

export const describeRemovedExport = ({ subpath, name, meaning }: RemovedExport) =>
  `${subpath} の ${name} (${meaning === "value" ? "値" : "型"}) が無い`;

class ExportSurfaceUnreadable extends Schema.TaggedError<ExportSurfaceUnreadable>()(
  "ExportSurfaceUnreadable",
  { reason: Schema.String },
) {}

const DistDeclaration = Schema.String.check(Schema.isPattern(/^\.\/dist\/[^/]+\.d\.ts$/));

const PackageJsonExports = Schema.fromJsonString(
  Schema.Struct({
    exports: Schema.Record(Schema.String, Schema.Struct({ types: DistDeclaration })),
  }),
);

const meaningsOf = (flags: SymbolFlags): ReadonlySet<Meaning> =>
  new Set(MEANING_FLAGS.filter(([, mask]) => (flags & mask) !== 0).map(([meaning]) => meaning));

const marksTypeOnly = (node: Node): boolean =>
  ((isExportSpecifier(node) ||
    isExportDeclaration(node) ||
    isImportSpecifier(node) ||
    isImportEqualsDeclaration(node)) &&
    node.isTypeOnly) ||
  (isImportClause(node) && node.phaseModifier === SyntaxKind.TypeKeyword);

const isTypeOnlyDeclaration = (node: Node | undefined): boolean =>
  node !== undefined && (marksTypeOnly(node) || isTypeOnlyDeclaration(node.parent));

const isTypeOnlyExport = async (project: Project, exported: TsSymbol): Promise<boolean> => {
  let hop: TsSymbol | undefined = exported;
  while (hop !== undefined && (hop.flags & SymbolFlags.Alias) !== 0) {
    for (const declaration of hop.declarations) {
      const node = await declaration.resolve(project);
      if (node !== undefined && isTypeOnlyDeclaration(node)) return true;
    }
    hop = await project.checker.getImmediateAliasedSymbol(hop);
  }
  return false;
};

const withoutValue = (meanings: ReadonlySet<Meaning>): ReadonlySet<Meaning> =>
  new Set([...meanings].filter((meaning) => meaning !== "value"));

const meaningsOfExport = async (project: Project, exported: TsSymbol) => {
  const { checker } = project;
  const target =
    (exported.flags & SymbolFlags.Alias) !== 0
      ? await checker.getAliasedSymbol(exported)
      : exported;
  const meanings = (await checker.isUnknownSymbol(target))
    ? BOTH_MEANINGS
    : meaningsOf(target.flags);
  return (await isTypeOnlyExport(project, exported)) ? withoutValue(meanings) : meanings;
};

const surfaceOfDeclarations = async (
  tsconfig: string,
  declarations: ReadonlyArray<readonly [subpath: string, file: string]>,
): Promise<ExportSurface> => {
  const api = new API({ cwd: dirname(tsconfig) });
  try {
    const project = (await api.updateSnapshot({ openProjects: [tsconfig] })).getProject(tsconfig);
    if (project === undefined) throw new Error(`${tsconfig} を project として開けない`);
    const surface = new Map<string, ReadonlyMap<string, ReadonlySet<Meaning>>>();
    for (const [subpath, file] of declarations) {
      const source = await project.program.getSourceFile(file);
      if (source === undefined) throw new Error(`${file} が program に無い`);
      const module = await project.checker.getSymbolAtLocation(source);
      if (module === undefined) throw new Error(`${file} は module でない`);
      const names = new Map<string, ReadonlySet<Meaning>>();
      for (const exported of await project.checker.getExportsOfModule(module)) {
        names.set(exported.name, await meaningsOfExport(project, exported));
      }
      surface.set(subpath, names);
    }
    return surface;
  } finally {
    await api.close();
  }
};

const unreadableFrom = (cause: unknown) => new ExportSurfaceUnreadable({ reason: reasonOf(cause) });

const attempt = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: unreadableFrom });

export const readExportSurface = (
  root: string,
): Effect.Effect<ExportSurface, ExportSurfaceUnreadable> =>
  Effect.gen(function* () {
    const { exports } = yield* attempt(() => readFile(join(root, "package.json"), "utf8")).pipe(
      Effect.flatMap((json) =>
        Schema.decodeUnknownEffect(PackageJsonExports)(json).pipe(Effect.mapError(unreadableFrom)),
      ),
    );
    const dir = yield* scratchDirectory(tmpdir(), "export-surface-");
    yield* attempt(() => cp(join(root, "api"), join(dir, "api"), { recursive: true }));
    const declarations = Object.entries(exports).map(
      ([subpath, { types }]) => [subpath, join(dir, "api", types.slice("./dist/".length))] as const,
    );
    const tsconfig = join(dir, "tsconfig.json");
    yield* attempt(() =>
      writeFile(
        tsconfig,
        JSON.stringify({
          compilerOptions: { noEmit: true, skipLibCheck: true, types: [] },
          files: declarations.map(([, file]) => file),
        }),
      ),
    );
    return yield* attempt(() => surfaceOfDeclarations(tsconfig, declarations));
  }).pipe(Effect.scoped);
