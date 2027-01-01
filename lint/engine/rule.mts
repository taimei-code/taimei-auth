import {
  type AstNode,
  calleeNameOf,
  type Check,
  isCallee,
  mergeVisitors,
  type Report,
  type RuleContext,
  stringOf,
  TRANSPARENT_NODES,
  type Visitors,
} from "./ast.mts";
import { importSourceCheck, importVisitors, namedImportVisitors } from "./imports.mts";
import {
  importTargetOf,
  matchesAny,
  matchesModule,
  moduleIdOf,
  pathFromConfigRoot,
} from "./paths.mts";
import { destructuredMembersOf, endsWithPath, pathsOf, referentOf } from "./referent.mts";

type ModuleImport = string | { readonly from: string; readonly names: readonly string[] };

type Bans = {
  readonly calls: readonly string[];
  readonly reads: readonly string[];
  readonly invokes: readonly string[];
  readonly names: readonly string[];
  readonly text: RegExp;
  readonly valueImport: RegExp;
  readonly anyImport: RegExp;
  readonly target: RegExp;
  readonly anyTarget: RegExp;
  readonly module: readonly ModuleImport[];
  readonly anyModule: readonly ModuleImport[];
  readonly packages: readonly string[];
  readonly select: string;
  readonly check: Check | readonly Check[];
};

type AtLeastOneBan = { [Key in keyof Bans]: Pick<Bans, Key> & Partial<Bans> }[keyof Bans];

type Example = string | { readonly at: string; readonly code: string };

type Guard = { readonly boundary: string } | { readonly defect: number };

export type Rule = {
  readonly in: readonly string[];
  readonly by?: readonly string[];
  readonly allow?: Readonly<Record<string, readonly string[]>>;
  readonly tests?: true;
  readonly message: string;
  readonly guards?: Guard;
  readonly checkedModules?: readonly string[];
  readonly at?: string | readonly [string, ...string[]];
  readonly bad: Example | readonly [Example, ...Example[]];
  readonly ok?: Example | readonly Example[];
} & AtLeastOneBan;

export type Rules = Readonly<Record<string, Rule>>;

const isTestPath = (path: string) => `/${path}`.includes("/__tests__/");

const appliesTo = (rule: Rule, path: string) =>
  matchesAny(path, rule.in) &&
  !matchesAny(path, rule.by ?? []) &&
  (rule.tests === true || !isTestPath(path));

const isExtraction = (node: AstNode): boolean => {
  const parent = node.parent;
  return (
    node.extracted === true ||
    (parent?.type === "VariableDeclarator" && parent.init === node) ||
    (parent !== undefined && TRANSPARENT_NODES.has(parent.type) && isExtraction(parent))
  );
};

const members = (
  paths: readonly string[],
  callOnly: boolean,
  report: Report,
  context: RuleContext,
): Visitors => ({
  MemberExpression: (node) => {
    const written = pathsOf(context, node);
    if (
      paths.some((each) => written.some((path) => endsWithPath(path, each))) &&
      (!callOnly || isCallee(node) || isExtraction(node))
    ) {
      report(node);
    }
  },
});

const invocations = (names: readonly string[], report: Report, context: RuleContext): Visitors => {
  const check = (node: AstNode) => {
    const called = [calleeNameOf(node.callee), referentOf(context, node.callee)?.segments.at(-1)];
    if (called.some((name) => names.includes(name ?? ""))) {
      report(node);
    }
  };
  return { CallExpression: check, NewExpression: check };
};

const identifiers = (names: readonly string[], report: Report): Visitors => ({
  Identifier: (node) => {
    if (names.includes(node.name ?? "")) {
      report(node);
    }
  },
});

const literals = (pattern: RegExp, report: Report): Visitors => {
  const check = (node: AstNode) => {
    const text = stringOf(node);
    if (text !== undefined && pattern.test(text)) {
      report(node);
    }
  };
  return { Literal: check, TemplateLiteral: check };
};

const specifiers = (source: RegExp, includesTypeImports: boolean, report: Report) =>
  importVisitors(
    (written) => (source.test(written) ? written : undefined),
    includesTypeImports,
    report,
  );

const targets = (
  target: RegExp,
  includesTypeImports: boolean,
  report: Report,
  { filename }: RuleContext,
) =>
  importVisitors(
    (written) => {
      const resolved = importTargetOf(filename, written);
      return target.test(resolved) ? resolved : undefined;
    },
    includesTypeImports,
    report,
  );

const modules = (
  imported: readonly ModuleImport[],
  includesTypeImports: boolean,
  report: Report,
  { filename }: RuleContext,
) => {
  const isWithin = (resolved: string, glob: string) => matchesModule(moduleIdOf(resolved), glob);
  const whole = imported.filter((each) => typeof each === "string");
  const resolvedInWhole = (written: string) => {
    const resolved = importTargetOf(filename, written);
    return whole.some((glob) => isWithin(resolved, glob)) ? resolved : undefined;
  };
  return mergeVisitors([
    importVisitors(resolvedInWhole, includesTypeImports, report),
    includesTypeImports ? { TSImportType: importSourceCheck(resolvedInWhole, report) } : {},
    ...imported
      .filter((each) => typeof each !== "string")
      .map(({ from, names }) =>
        namedImportVisitors(
          (written) => isWithin(importTargetOf(filename, written), from),
          names,
          includesTypeImports,
          report,
        ),
      ),
  ]);
};

const packageImports = (packages: readonly string[], report: Report) =>
  importVisitors(
    (written) =>
      packages.some((name) => written === name || written.startsWith(`${name}/`))
        ? written
        : undefined,
    true,
    report,
  );

type Ban = (rule: Rule, report: Report, context: RuleContext) => Visitors | undefined;

const BANS: readonly Ban[] = [
  ({ calls }, report, context) => calls && members(calls, true, report, context),
  ({ reads }, report, context) => reads && members(reads, false, report, context),
  ({ invokes }, report, context) => invokes && invocations(invokes, report, context),
  ({ names }, report) => names && identifiers(names, report),
  ({ text }, report) => text && literals(text, report),
  ({ valueImport }, report) => valueImport && specifiers(valueImport, false, report),
  ({ anyImport }, report) => anyImport && specifiers(anyImport, true, report),
  ({ target }, report, context) => target && targets(target, false, report, context),
  ({ anyTarget }, report, context) => anyTarget && targets(anyTarget, true, report, context),
  ({ module }, report, context) => module && modules(module, false, report, context),
  ({ anyModule }, report, context) => anyModule && modules(anyModule, true, report, context),
  ({ packages }, report) => packages && packageImports(packages, report),
  ({ select }, report) => (select === undefined ? undefined : { [select]: report }),
];

const visitorsOf = (rule: Rule, report: Report, context: RuleContext): Visitors[] =>
  [
    ...BANS.map((ban) => ban(rule, report, context)),
    ...[rule.check ?? []].flat().map((check) => check(report, context)),
  ].filter((visitors) => visitors !== undefined);

const seeingDestructuredMembers = (visitors: Visitors): Visitors => {
  const onMember = visitors.MemberExpression;
  return onMember === undefined
    ? visitors
    : mergeVisitors([
        visitors,
        {
          VariableDeclarator: (node) => {
            if (node.init !== null && node.init !== undefined) {
              destructuredMembersOf(node.id, node.init).forEach(onMember);
            }
          },
        },
      ]);
};

export const ruleOf = (rule: Rule) => ({
  create: (context: RuleContext): Visitors => {
    const path = pathFromConfigRoot(context.filename);
    if (!appliesTo(rule, path)) {
      return {};
    }
    const allowed = Object.entries(rule.allow ?? {}).flatMap(([glob, texts]) =>
      matchesAny(path, [glob]) ? texts : [],
    );
    const report: Report = (node, matchedText) => {
      if (matchedText === undefined || !allowed.includes(matchedText)) {
        context.report({ node, message: rule.message });
      }
    };
    return seeingDestructuredMembers(mergeVisitors(visitorsOf(rule, report, context)));
  },
});
