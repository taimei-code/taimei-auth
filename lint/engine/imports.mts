import { type AstNode, type Check, type Report, stringOf, type Visitors } from "./ast.mts";
import { importTargetOf } from "./paths.mts";
import { importedNameOf } from "./referent.mts";

export const isTypeOnlyImport = (node: AstNode) =>
  node.importKind === "type" ||
  node.exportKind === "type" ||
  ((node.specifiers ?? []).length > 0 &&
    (node.specifiers ?? []).every(
      (specifier) => specifier.importKind === "type" || specifier.exportKind === "type",
    ));

export const importSourceCheck =
  (matchedTextOf: (source: string) => string | undefined, report: Report) => (node: AstNode) => {
    const source = stringOf(node.source);
    const matchedText = source === undefined ? undefined : matchedTextOf(source);
    if (matchedText !== undefined) {
      report(node, matchedText);
    }
  };

export const importVisitors = (
  matchedTextOf: (source: string) => string | undefined,
  includesTypeImports: boolean,
  report: Report,
): Visitors => {
  const check = importSourceCheck(matchedTextOf, report);
  const checkDeclaration = (node: AstNode) => {
    if (includesTypeImports || !isTypeOnlyImport(node)) {
      check(node);
    }
  };
  return {
    ImportDeclaration: checkDeclaration,
    ExportNamedDeclaration: checkDeclaration,
    ExportAllDeclaration: checkDeclaration,
    ImportExpression: check,
  };
};

const importsFrom = (program: AstNode, isSource: (source: string) => boolean) =>
  (program.body ?? []).some((statement) => isSource(stringOf(statement.source) ?? ""));

export const inFilesImporting =
  (source: RegExp, check: Check): Check =>
  (report, context) => {
    let isImportingFile = false;
    const gated = Object.entries(check(report, context)).map(
      ([selector, visit]): [string, (node: AstNode) => void] => [
        selector,
        (node) => {
          if (isImportingFile) {
            visit(node);
          }
        },
      ],
    );
    return Object.fromEntries<(node: AstNode) => void>([
      ...gated,
      [
        "Program",
        (node) => {
          isImportingFile = importsFrom(node, (written) => source.test(written));
        },
      ],
    ]);
  };

type EffectUiModules = {
  readonly "effect/ui": typeof import("effect/ui");
  readonly "effect/ui/html": typeof import("effect/ui/html");
  readonly "effect/ui/kit": typeof import("effect/ui/kit");
  readonly "effect/ui/testing": typeof import("effect/ui/testing");
  readonly "effect/ui/html/testing": typeof import("effect/ui/html/testing");
};

type ExportName<Source extends string> = Source extends keyof EffectUiModules
  ? keyof EffectUiModules[Source] & string
  : Source extends `effect/ui/${string}`
    ? never
    : string;

export type EffectUiMember<
  Source extends keyof EffectUiModules,
  Module extends keyof EffectUiModules[Source] & string,
> = `${Module}.${keyof EffectUiModules[Source][Module] & string}`;

export const namedImport =
  <const Source extends string>(source: Source, names: readonly ExportName<Source>[]): Check =>
  (report, context) => {
    const check = (node: AstNode) => {
      const written = stringOf(node.source);
      if (
        written !== undefined &&
        importTargetOf(context.filename, written) === source &&
        (node.type === "ExportAllDeclaration" ||
          (node.specifiers ?? []).some(
            (specifier) =>
              specifier.type === "ImportNamespaceSpecifier" ||
              names.some((name) => name === importedNameOf(specifier)),
          ))
      ) {
        report(node);
      }
    };
    return {
      ImportDeclaration: check,
      ExportNamedDeclaration: check,
      ExportAllDeclaration: check,
    };
  };
