import { existsSync, readFileSync } from "node:fs";
import { dirname, join, posix, relative, resolve } from "node:path";

type AstNode = {
  readonly type: string;
  readonly name?: string;
  readonly value?: unknown;
  readonly computed?: boolean;
  readonly operator?: string;
  readonly importKind?: string;
  readonly exportKind?: string;
  readonly object?: AstNode;
  readonly property?: AstNode;
  readonly meta?: AstNode;
  readonly callee?: AstNode;
  readonly arguments?: readonly AstNode[];
  readonly params?: readonly AstNode[];
  readonly left?: AstNode;
  readonly right?: AstNode;
  readonly key?: AstNode;
  readonly imported?: AstNode;
  readonly local?: AstNode;
  readonly source?: AstNode | null;
  readonly specifiers?: readonly AstNode[];
  readonly elements?: readonly (AstNode | null)[];
  readonly properties?: readonly AstNode[];
  readonly quasis?: readonly AstNode[];
  readonly typeAnnotation?: AstNode;
  readonly expression?: AstNode;
  readonly typeName?: AstNode;
  readonly qualifier?: AstNode | null;
  readonly discriminant?: AstNode;
  readonly declaration?: AstNode | null;
  readonly argument?: AstNode | null;
  readonly consequent?: AstNode;
  readonly alternate?: AstNode | null;
  readonly expressions?: readonly AstNode[];
  readonly id?: AstNode;
  readonly init?: AstNode | null;
  readonly body?: readonly AstNode[];
  readonly kind?: string;
  readonly declare?: boolean;
  readonly parent?: AstNode;
};

type Comment = { readonly type: "Line" | "Block" | "Shebang"; readonly value: string };

type ScopeDefinition = { readonly type: string; readonly node: AstNode };

type Scope = {
  readonly set: ReadonlyMap<string, { readonly defs: readonly ScopeDefinition[] }>;
  readonly upper: Scope | null;
};

type RuleContext = {
  readonly filename: string;
  readonly report: (descriptor: { readonly node: unknown; readonly message: string }) => void;
  readonly sourceCode: {
    readonly getAllComments: () => readonly Comment[];
    readonly getText: (node: AstNode) => string;
    readonly getAncestors: (node: AstNode) => readonly AstNode[];
    readonly getScope: (node: AstNode) => Scope;
  };
};

type Visitors = Readonly<Record<string, (node: AstNode) => void>>;

type Report = (node: unknown, matchedText?: string) => void;

type Matcher =
  | { readonly kind: "identifier"; readonly names: readonly string[]; readonly callOnly?: true }
  | { readonly kind: "member"; readonly paths: readonly string[]; readonly callOnly?: true }
  | { readonly kind: "valueImport"; readonly source: RegExp; readonly includesTypeImports?: true }
  | { readonly kind: "importTarget"; readonly target: RegExp; readonly includesTypeImports?: true }
  | { readonly kind: "typeAssertion"; readonly typeName: RegExp }
  | { readonly kind: "literal"; readonly pattern: RegExp }
  | {
      readonly kind: "custom";
      readonly visitors: (report: Report, path: string, context: RuleContext) => Visitors;
      readonly packages?: readonly string[];
    };

type RetireWhen = { readonly issue: number } & (
  | { readonly kind: "rootDependenciesRemoved"; readonly names: readonly string[] }
  | { readonly kind: "exportsRemoved"; readonly module: string; readonly names: readonly string[] }
);

type Row = {
  readonly name: string;
  readonly within: readonly string[];
  readonly allowedIn?: readonly string[];
  readonly allowedMatches?: Readonly<Record<string, readonly string[]>>;
  readonly includesTestFiles?: true;
  readonly matchers: readonly Matcher[];
  readonly message: string;
  readonly retireWhen?: RetireWhen;
};

export const SOURCE_ROOTS = [
  "src",
  "db",
  "web/src",
  "e2e",
  "management",
  "packages",
  "testing",
] as const;

const PRODUCTION_ROOTS = SOURCE_ROOTS.map((root) => `${root}/**`);

const configRootCache = new Map<string, string>();

const configRootOf = (dir: string): string => {
  const cached = configRootCache.get(dir);
  if (cached !== undefined) {
    return cached;
  }
  const parent = dirname(dir);
  const root =
    existsSync(join(dir, ".oxlintrc.json")) || parent === dir ? dir : configRootOf(parent);
  configRootCache.set(dir, root);
  return root;
};

const pathFromConfigRoot = (filename: string) =>
  relative(configRootOf(dirname(filename)), filename)
    .split("\\")
    .join("/");

const GLOB_TOKENS: ReadonlyArray<readonly [RegExp, string]> = [
  [/[.+^$()|[\]\\]/g, "\\$&"],
  [/\*\*\//g, "\uE000"],
  [/\*\*/g, "\uE001"],
  [/\*/g, "[^/]*"],
  [/\uE000/g, "(?:.*/)?"],
  [/\uE001/g, ".*"],
];

const globPatterns = new Map<string, RegExp>();

const globPattern = (glob: string): RegExp => {
  const cached = globPatterns.get(glob);
  if (cached !== undefined) {
    return cached;
  }
  const pattern = new RegExp(
    `^${GLOB_TOKENS.reduce((pattern, [token, replacement]) => pattern.replace(token, replacement), glob)}$`,
  );
  globPatterns.set(glob, pattern);
  return pattern;
};

const matchesAny = (path: string, globs: readonly string[]) =>
  globs.some((glob) => globPattern(glob).test(path));

const isTestPath = (path: string) => `/${path}`.includes("/__tests__/");

const appliesTo = (row: Row, path: string) =>
  matchesAny(path, row.within) &&
  !matchesAny(path, row.allowedIn ?? []) &&
  (row.includesTestFiles === true || !isTestPath(path));

const UNKNOWN_OBJECT = "";

const PATH_OF: Readonly<Record<string, (node: AstNode) => string>> = {
  Identifier: (node) => node.name ?? UNKNOWN_OBJECT,
  MetaProperty: (node) => `${node.meta?.name}.${node.property?.name}`,
  MemberExpression: (node) =>
    node.computed === true ? UNKNOWN_OBJECT : `${memberPathOf(node.object)}.${node.property?.name}`,
};

const memberPathOf = (node: AstNode | undefined): string =>
  node === undefined ? UNKNOWN_OBJECT : (PATH_OF[node.type]?.(node) ?? UNKNOWN_OBJECT);

const ASSERTION_NODES = new Set([
  "TSNonNullExpression",
  "TSAsExpression",
  "TSSatisfiesExpression",
  "TSTypeAssertion",
]);

const withoutAssertion = (node: AstNode | undefined): AstNode | undefined =>
  node !== undefined && ASSERTION_NODES.has(node.type) ? withoutAssertion(node.expression) : node;

const endsWithPath = (fullPath: string, path: string) =>
  path.startsWith(".")
    ? fullPath.endsWith(path)
    : fullPath === path || fullPath.endsWith(`.${path}`);

const isCallee = (node: AstNode) =>
  node.parent?.type === "CallExpression" && node.parent.callee === node;

const calleeNameOf = (callee: AstNode | undefined): string | undefined =>
  callee?.type === "MemberExpression" && callee.computed !== true
    ? callee.property?.name
    : callee?.type === "Identifier"
      ? callee.name
      : undefined;

const stringOf = (node: AstNode | null | undefined): string | undefined => {
  if (node?.type === "Literal" && typeof node.value === "string") {
    return node.value;
  }
  if (node?.type === "TemplateLiteral") {
    return (node.quasis ?? [])
      .map(({ value }) =>
        typeof value === "object" &&
        value !== null &&
        "cooked" in value &&
        typeof value.cooked === "string"
          ? value.cooked
          : "",
      )
      .join("");
  }
  return undefined;
};

const valueSpecifiersNamed = (node: AstNode, name: string): readonly AstNode[] =>
  isTypeOnlyImport(node)
    ? []
    : (node.specifiers ?? []).filter(
        (each) => each.imported?.name === name && each.importKind !== "type",
      );

const isTypeOnlyImport = (node: AstNode) =>
  node.importKind === "type" ||
  node.exportKind === "type" ||
  ((node.specifiers ?? []).length > 0 &&
    (node.specifiers ?? []).every(
      (specifier) => specifier.importKind === "type" || specifier.exportKind === "type",
    ));

export const TSCONFIG_PATH_ALIASES = [
  { prefix: "@core/", directory: "src" },
  { prefix: "@/", directory: "" },
] as const;

const importTargetOf = (filename: string, specifier: string): string => {
  const alias = TSCONFIG_PATH_ALIASES.find(({ prefix }) => specifier.startsWith(prefix));
  if (alias !== undefined) {
    return posix.join(alias.directory, specifier.slice(alias.prefix.length));
  }
  return specifier.startsWith(".")
    ? pathFromConfigRoot(resolve(dirname(filename), specifier))
    : specifier;
};

type CheckedImports = "valueOnly" | "valueAndType";

const importSourceCheck =
  (matchedTextOf: (source: string) => string | undefined, report: Report) => (node: AstNode) => {
    const source = stringOf(node.source);
    const matchedText = source === undefined ? undefined : matchedTextOf(source);
    if (matchedText !== undefined) {
      report(node, matchedText);
    }
  };

const importVisitors = (
  matchedTextOf: (source: string) => string | undefined,
  checkedImports: CheckedImports,
  report: Report,
): Visitors => {
  const check = importSourceCheck(matchedTextOf, report);
  const checkDeclaration = (node: AstNode) => {
    if (checkedImports === "valueAndType" || !isTypeOnlyImport(node)) {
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

const importTargetVisitors = (
  matcher: Extract<Matcher, { kind: "importTarget" }>,
  filename: string,
  report: Report,
): Visitors =>
  importVisitors(
    (source) => {
      const target = importTargetOf(filename, source);
      return matcher.target.test(target) ? target : undefined;
    },
    matcher.includesTypeImports === true ? "valueAndType" : "valueOnly",
    report,
  );

const importedNameOf = (specifier: AstNode): string | undefined => {
  const imported = specifier.type === "ExportSpecifier" ? specifier.local : specifier.imported;
  return imported?.name ?? stringOf(imported);
};

const namedImport = (source: string, names: readonly string[]): Matcher => ({
  kind: "custom",
  visitors: (report, _path, context) => {
    const check = (node: AstNode) => {
      const written = stringOf(node.source);
      if (
        written !== undefined &&
        importTargetOf(context.filename, written) === source &&
        (node.type === "ExportAllDeclaration" ||
          (node.specifiers ?? []).some(
            (specifier) =>
              specifier.type === "ImportNamespaceSpecifier" ||
              names.includes(importedNameOf(specifier) ?? ""),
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
  },
});

const TYPE_ASSERTION_NODES = ["TSAsExpression", "TSTypeAssertion"] as const;

const onTypeAssertion = (check: (node: AstNode) => void): Visitors =>
  Object.fromEntries(TYPE_ASSERTION_NODES.map((nodeType) => [nodeType, check]));

const DISABLE_NEXT_LINE = /^\s*oxlint-disable-next-line\s/;

export const parseDisableNextLine = (
  commentValue: string,
): { readonly ruleNames: readonly string[]; readonly reason: string | undefined } | undefined => {
  const directive = DISABLE_NEXT_LINE.exec(commentValue);
  if (directive === null) return undefined;
  const [rules = "", reason] = commentValue.slice(directive[0].length).split(/(?:^|\s)--\s+/);
  return {
    ruleNames: rules
      .split(/[\s,]+/)
      .filter((token) => token !== "")
      .map((token) => token.split("/").at(-1) ?? token),
    reason: reason?.trim(),
  };
};

export const isUnsafeRule = (name: string) => name.startsWith("no-unsafe-");

const unsafeTypeException: Matcher = {
  kind: "custom",
  visitors: (report, _path, context) => ({
    Program: () => {
      context.sourceCode.getAllComments().forEach((comment) => {
        const directive = parseDisableNextLine(comment.value);
        if (directive === undefined) return;
        if (directive.ruleNames.length === 0) report(comment);
        else if (directive.ruleNames.some(isUnsafeRule)) report(comment, directive.reason);
      });
    },
  }),
};

export const UNSAFE_TYPE_EXCEPTIONS: Readonly<Record<string, readonly string[]>> = {
  "db/client.ts": [
    "Pool.query の 7 つの overload は、最後の overload の引数を受ける関数 1 つでは型検査が満たされたと認めない",
    "Pool.connect の 2 つの overload は、最後の overload の引数を受ける関数 1 つでは型検査が満たされたと認めない",
  ],
  "src/__tests__/live-runner.ts": [
    "試験の service の偽物は、渡していない method を呼ぶと die する Proxy で、method だけの型に限る",
  ],
  "src/auth-plugins/__tests__/primary-auth-hook.ts": [
    "better-auth の AuthContext は betterAuth の option ごとに型が変わり、auth.$context の型は hook が受ける既定の option の型に代入できない",
  ],
  "src/email/sanitize.ts": ["DisplayText の印は見えない文字を除く toDisplayText だけが付ける"],
  "src/errors.ts": [
    "key ごとの関数の型は Object.fromEntries を通ると型検査が追えない",
    "実行時に確かめられるのは関数かどうかだけで、Promise を返す関数の型は M の key ごとの型からしか決まらない",
  ],
  "src/feature-flag-contract.ts": [
    "gate が受ける endpoint は HttpApiEndpoint.make が作った値で、Constraint の型には annotations・middleware が無い",
  ],
  "src/handlers/__tests__/run-route.test.ts": [
    "catalog の外の failure が届いた時の守りを試すため、型の外の値を RouteError として渡す",
  ],
  "src/handlers/client-facing-error.ts": [
    "httpApiStatus の注釈を持つ failure の class は services を要らない schema で、Schema.isSchema は services の型まで絞れない",
  ],
  "src/membership/__tests__/guard.test.ts": [
    "DB に Role の外の文字列が入った時に fail-closed になることを試すため、型の外の値を Role として渡す",
  ],
  "src/membership/__tests__/role-label.test.ts": [
    "bundle が知らない role の文字列が届いた時の fallback を試すため、型の外の値を Role として渡す",
  ],
  "src/membership/guard/verified.ts": ["Verified の印は guard の検査を通した値にだけ付ける"],
  "src/passkey/__tests__/helpers.ts": [
    "非 string の transports を載せた応答で verifyRegistration の絞り込みを試すため、string でない要素を含む配列を string[] として渡す",
  ],
  "src/transaction.ts": [
    "RollbackSignal を投げるのは inside だけで、運ぶのはこの program の E の失敗",
  ],
  "src/ttl-key.ts": [
    "自前の key の印は ownKey だけが付ける",
    "better-auth の key の印は形を確かめた betterAuthKey だけが付ける",
  ],
  "src/worker.ts": [
    "c.env は worker の fetch が app.fetch に渡した Env で、どの runtime でも同じ app を作る Hono の型は Bindings を持たない",
  ],
};

const UNKNOWN_RECORD_SCHEMA = "Schema.Record(Schema.String,Schema.Unknown)";

const unknownRecordSchema: Matcher = {
  kind: "custom",
  visitors: (report, _path, context) => ({
    CallExpression: (node) => {
      if (context.sourceCode.getText(node).replace(/\s/g, "") === UNKNOWN_RECORD_SCHEMA) {
        report(node);
      }
    },
  }),
};

const importOrTypeImport = (source: RegExp): Matcher => ({
  kind: "valueImport",
  source,
  includesTypeImports: true,
});

const packageImport = (packages: readonly string[]): Matcher => ({
  kind: "custom",
  packages,
  visitors: (report) =>
    importVisitors(
      (source) =>
        packages.some((name) => source === name || source.startsWith(`${name}/`))
          ? source
          : undefined,
      "valueAndType",
      report,
    ),
});

const valueImportVisitors = (
  matcher: Extract<Matcher, { kind: "valueImport" }>,
  report: Report,
): Visitors =>
  importVisitors(
    (source) => (matcher.source.test(source) ? source : undefined),
    matcher.includesTypeImports === true ? "valueAndType" : "valueOnly",
    report,
  );

const visitorsOf = (
  matcher: Matcher,
  report: Report,
  path: string,
  context: RuleContext,
): Visitors => {
  switch (matcher.kind) {
    case "identifier": {
      const reportNamedCallee = (node: AstNode) => {
        if (matcher.names.includes(calleeNameOf(node.callee) ?? "")) {
          report(node);
        }
      };
      return matcher.callOnly === true
        ? { CallExpression: reportNamedCallee, NewExpression: reportNamedCallee }
        : {
            Identifier: (node) => {
              if (matcher.names.includes(node.name ?? "")) {
                report(node);
              }
            },
          };
    }
    case "member":
      return {
        MemberExpression: (node) => {
          const fullPath = memberPathOf(node);
          if (
            matcher.paths.some((each) => endsWithPath(fullPath, each)) &&
            (matcher.callOnly !== true || isCallee(node))
          ) {
            report(node);
          }
        },
      };
    case "valueImport":
      return valueImportVisitors(matcher, report);
    case "importTarget":
      return importTargetVisitors(matcher, context.filename, report);
    case "literal": {
      const check = (node: AstNode) => {
        const text = stringOf(node);
        if (text !== undefined && matcher.pattern.test(text)) {
          report(node);
        }
      };
      return { Literal: check, TemplateLiteral: check };
    }
    case "typeAssertion":
      return onTypeAssertion((node) => {
        if (typeReferenceNamesIn(node.typeAnnotation).some((name) => matcher.typeName.test(name))) {
          report(node);
        }
      });
    case "custom":
      return matcher.visitors(report, path, context);
  }
};

const mergeVisitors = (all: readonly Visitors[]): Visitors =>
  Object.fromEntries(
    [...new Set(all.flatMap((visitors) => Object.keys(visitors)))].map((selector) => [
      selector,
      (node: AstNode) => {
        for (const visitors of all) {
          visitors[selector]?.(node);
        }
      },
    ]),
  );

const ruleOf = (row: Row) => ({
  create: (context: RuleContext): Visitors => {
    const path = pathFromConfigRoot(context.filename);
    if (!appliesTo(row, path)) {
      return {};
    }
    const allowedMatches = row.allowedMatches?.[path] ?? [];
    const report: Report = (node, matchedText) => {
      if (matchedText === undefined || !allowedMatches.includes(matchedText)) {
        context.report({ node, message: row.message });
      }
    };
    return mergeVisitors(row.matchers.map((matcher) => visitorsOf(matcher, report, path, context)));
  },
});

const isArrowIgnoringArgument = (node: AstNode | undefined) =>
  node?.type === "ArrowFunctionExpression" &&
  ((node.params ?? []).length === 0 ||
    ((node.params ?? []).length === 1 && (node.params?.[0]?.name ?? "").startsWith("_")));

const isAstNode = (value: unknown): value is AstNode =>
  typeof value === "object" && value !== null && "type" in value && typeof value.type === "string";

const childNodesOf = (node: AstNode): AstNode[] =>
  Object.entries(node)
    .filter(([key]) => key !== "parent")
    .flatMap(([, value]: [string, unknown]): unknown[] => (Array.isArray(value) ? value : [value]))
    .filter(isAstNode);

const nodesWithin = (node: AstNode, isMatch: (node: AstNode) => boolean): AstNode[] => [
  ...(isMatch(node) ? [node] : []),
  ...childNodesOf(node).flatMap((child) => nodesWithin(child, isMatch)),
];

const lastNameOf = (node: AstNode | undefined): string | undefined =>
  node?.type === "TSQualifiedName" ? lastNameOf(node.right) : node?.name;

const typeReferenceNamesIn = (node: AstNode | undefined): string[] =>
  node === undefined
    ? []
    : [
        ...(node.type === "TSTypeReference" || node.type === "TSImportType"
          ? [lastNameOf(node.typeName ?? node.qualifier ?? undefined)].filter(
              (name) => name !== undefined,
            )
          : []),
        ...childNodesOf(node).flatMap(typeReferenceNamesIn),
      ];

const LINE_DIRECTIVES = [/^\/\s*<reference/, /^\s*@ts-expect-error/, DISABLE_NEXT_LINE];

const BLOCK_DIRECTIVES = [DISABLE_NEXT_LINE, /^\s*@vite-ignore/];

const isDirective = (comment: Comment) =>
  comment.type === "Shebang" ||
  (comment.type === "Line" ? LINE_DIRECTIVES : BLOCK_DIRECTIVES).some((directive) =>
    directive.test(comment.value),
  );

const TEST_FUNCTIONS = new Set(["describe", "it", "test"]);

const isTestFunction = (callee: AstNode | undefined): boolean => {
  if (callee?.type === "Identifier") {
    return TEST_FUNCTIONS.has(callee.name ?? "");
  }
  if (callee?.type === "MemberExpression") {
    return isTestFunction(callee.object);
  }
  return callee?.type === "CallExpression" && isTestFunction(callee.callee);
};

const DESIGN_NUMBER =
  /\b(?:AC|QA-(?!MR-)[A-Z]{1,2})-\d+|(?<![A-Za-z0-9])[A-Z]-\d+\b|^[A-Z]{1,2}\d+[a-z]?:|^T\d |\bStage \d|(?<![\w&])#\d+\b/;

const CLIENT_NAVIGATIONS = new Set(["PushUrl", "pushUrl", "replaceUrl"]);

const ownRouteNamesOf = (program: AstNode): ReadonlySet<string> =>
  new Set(
    (program.body ?? [])
      .filter(
        (statement) =>
          statement.type === "ImportDeclaration" && stringOf(statement.source) === "./route",
      )
      .flatMap((statement) => (statement.specifiers ?? []).map((each) => each.local?.name ?? "")),
  );

const nodeOrUndefined = (value: unknown): AstNode | undefined =>
  isAstNode(value) ? value : undefined;

const propertyKeyNameOf = (property: AstNode): string | undefined =>
  property.type === "Property" && property.computed !== true
    ? (property.key?.name ?? stringOf(property.key))
    : undefined;

const propertyNamed = (object: AstNode, name: string): AstNode | undefined =>
  (object.properties ?? []).find((property) => propertyKeyNameOf(property) === name);

const hrefOf = (call: AstNode): AstNode | undefined => {
  const [first] = call.arguments ?? [];
  if (first?.type !== "ObjectExpression") {
    return first;
  }
  return nodeOrUndefined(propertyNamed(first, "href")?.value);
};

const isOwnRouteCall = (node: AstNode | undefined, ownRoutes: ReadonlySet<string>) =>
  node?.type === "CallExpression" &&
  node.callee?.type === "Identifier" &&
  ownRoutes.has(node.callee.name ?? "");

const isTagMember = (node: AstNode | undefined) =>
  node?.type === "MemberExpression" && node.computed !== true && node.property?.name === "_tag";

const isImportFrom = (statement: AstNode, source: RegExp) =>
  statement.type === "ImportDeclaration" && source.test(stringOf(statement.source) ?? "");

const SCREEN_FRAMEWORK_SOURCE = /^(foldkit(\/|$)|@foldkit\/|effect\/ui(\/|$))/;

const SCREEN_FRAMEWORK_FILE = "Foldkit か effect/ui を import する file";

const importsFrom = (program: AstNode, isSource: (source: string) => boolean) =>
  (program.body ?? []).some((statement) => isSource(stringOf(statement.source) ?? ""));

const isScreenFrameworkSource = (source: string) => SCREEN_FRAMEWORK_SOURCE.test(source);

const isEffectRunPath = (memberPath: string) => memberPath.startsWith("Effect.run");

const isSpaHttpClientValueImport = (statement: AstNode) =>
  isImportFrom(statement, /(^|\/)spa-http-client$/) && !isTypeOnlyImport(statement);

const isOnlyArgumentOf = (node: AstNode, calleeName: string) => {
  const call = node.parent;
  return (
    call?.type === "CallExpression" &&
    calleeNameOf(call.callee) === calleeName &&
    call.arguments?.length === 1 &&
    call.arguments[0] === node
  );
};

const isFirstArgumentOf = (node: AstNode, calleeName: string) => {
  const call = node.parent;
  return (
    call?.type === "CallExpression" &&
    calleeNameOf(call.callee) === calleeName &&
    call.arguments?.[0] === node
  );
};

const isAppEnvPassedToOutsideProductionCheck = (read: AstNode | undefined) =>
  read !== undefined &&
  memberPathOf(read) === "process.env.APP_ENV" &&
  isOnlyArgumentOf(read, "isOutsideProduction");

const NEVER_FAILING_LAYERS = new Set(["succeed", "mergeAll", "provide"]);

const COMPARISONS = new Set(["===", "!==", "==", "!="]);

const DB_ACCESS_TARGET = /^drizzle-orm(\/|$)|^db\/(client|schema)(\/|\.|$)/;

const PG_TARGET = /^pg(\/|$)/;

const peerDependenciesByRoot = new Map<string, readonly string[]>();

const sdkPeerDependencies = (filename: string): readonly string[] => {
  const root = configRootOf(dirname(filename));
  const cached = peerDependenciesByRoot.get(root);
  if (cached !== undefined) {
    return cached;
  }
  const manifest: unknown = JSON.parse(
    readFileSync(join(root, "packages/auth-client/package.json"), "utf8"),
  );
  const peerDependencies: unknown =
    typeof manifest === "object" && manifest !== null && "peerDependencies" in manifest
      ? manifest.peerDependencies
      : undefined;
  const names =
    typeof peerDependencies === "object" && peerDependencies !== null
      ? Object.keys(peerDependencies)
      : [];
  peerDependenciesByRoot.set(root, names);
  return names;
};

export const packageNameOf = (specifier: string): string =>
  specifier
    .split("/")
    .slice(0, specifier.startsWith("@") ? 2 : 1)
    .join("/");

export const WEB_ONLY_DEPENDENCIES = [
  "class-variance-authority",
  "clsx",
  "@effect/platform-browser",
  "@foldkit/ui",
  "foldkit",
  "lucide",
  "qrcode",
  "tailwind-merge",
] as const;

const SERVER_RUNTIME_DIRS = ["src", "db", "management", "testing"];

const SERVER_RUNTIME_ROOTS = SERVER_RUNTIME_DIRS.map((dir) => `${dir}/**`);

const CONTRACT_FILES = ["src/**/*-contract.ts", "src/spa-contract-table.ts"];

const CONTRACT_SAMPLE_FILES_FOR_TESTS = ["src/__tests__/consumer-contract-samples.ts"];

const HTTP_API_HANDLER_FILES = ["src/handlers/*-http-api.ts"];
const WEB_HANDLER_BUILDERS = [
  "toWebHandler",
  "toWebHandlerWith",
  "toWebHandlerLayer",
  "toWebHandlerLayerWith",
];

const IMAGE_SMOKE_PROBE_FILES = ["testing/smoke/*.ts"];

const EFFECT_FROM_ROOT_MESSAGE =
  "effect は root から import する。effect/http や effect/sql などの area module は @stability unstable で、minor で breaking し得る (docs/adr/0017-effect-v4-full-adoption.md)";

const DECIDED_EFFECT_SUBPATHS_MESSAGE =
  "effect の subpath は使い道を決めたものだけ許す。契約 (*-contract.ts) と、契約の endpoint を試験に配る表 (src/__tests__/consumer-contract-samples.ts) は effect/http-api、Hono に載せる実装 (handlers/*-http-api.ts) は加えて effect/http (docs/adr/0017-effect-v4-full-adoption.md)";

const BROWSER_GLOBALS = new Set([
  "window",
  "document",
  "navigator",
  "location",
  "history",
  "localStorage",
  "sessionStorage",
  "fetch",
]);

const TIMER_GLOBALS = new Set(["setTimeout", "setInterval", "requestAnimationFrame"]);

const CLOCK_AND_RANDOM_CALLS = new Set(["Date.now", "Math.random", "crypto.randomUUID"]);

const FORM_ELEMENTS = new Set(["button", "input", "textarea", "select"]);

const isFormElementKey = (key: AstNode | undefined, computed: boolean | undefined) =>
  FORM_ELEMENTS.has((computed === true ? stringOf(key) : (key?.name ?? stringOf(key))) ?? "");

const APPLICATION_STARTS = new Set(["Runtime.makeApplication", "Runtime.run"]);

const isExecuteProperty = (node: AstNode) =>
  node.type === "Property" && node.key?.name === "execute";

const isFunctionNode = (node: AstNode) =>
  node.type === "ArrowFunctionExpression" || node.type === "FunctionExpression";

const EFFECT_OBJECT_FORM_CONSTRUCTORS = new Set(["Effect.try", "Effect.tryPromise"]);

const DEFERRING_EFFECT_FUNCTION = /^Effect\.(?!\w*Eager$)\w+$/;

const CURRIED_EFFECT_FUNCTIONS = new Set(["Effect.fn", "Effect.fnUntraced"]);

const isEffectCallee = (callee: AstNode | undefined): boolean =>
  DEFERRING_EFFECT_FUNCTION.test(memberPathOf(callee)) ||
  (callee?.type === "CallExpression" && CURRIED_EFFECT_FUNCTIONS.has(memberPathOf(callee.callee)));

const isCommandBodyCallee = (callee: AstNode | undefined) =>
  memberPathOf(callee) === "Command.make" ||
  (callee?.type === "MemberExpression" &&
    callee.computed !== true &&
    callee.property?.name === "toLayer");

const isDirectArgument = (node: AstNode, accepts: (callee: AstNode | undefined) => boolean) =>
  node.parent?.type === "CallExpression" &&
  node.parent.arguments?.includes(node) === true &&
  accepts(node.parent.callee);

const isObjectFormEffectProperty = (node: AstNode) =>
  node.parent?.type === "Property" &&
  node.parent.value === node &&
  node.parent.parent?.type === "ObjectExpression" &&
  isDirectArgument(node.parent.parent, (callee) =>
    EFFECT_OBJECT_FORM_CONSTRUCTORS.has(memberPathOf(callee)),
  );

const isDeferredByRuntime = (node: AstNode) =>
  isExecuteProperty(node) ||
  (isFunctionNode(node) &&
    (isDirectArgument(node, isEffectCallee) ||
      isDirectArgument(node, isCommandBodyCallee) ||
      isObjectFormEffectProperty(node)));

const isDeclaredIn = (scope: Scope | null, name: string): boolean =>
  scope !== null && (scope.set.has(name) || isDeclaredIn(scope.upper, name));

const namedNode = (parent: AstNode | undefined) =>
  parent?.type === "MemberExpression" ? parent.property : parent?.key;

const isPropertyName = (node: AstNode) =>
  node.parent?.computed !== true && namedNode(node.parent) === node;

const isGlobalReference = (context: RuleContext, node: AstNode, name: string) =>
  !isPropertyName(node) && !isDeclaredIn(context.sourceCode.getScope(node), name);

const COMPONENT_DEFINERS = new Set(["make", "logic"]);

const isComponentDefiner = (callee: AstNode | undefined) =>
  callee?.type === "MemberExpression" &&
  callee.computed !== true &&
  COMPONENT_DEFINERS.has(callee.property?.name ?? "");

const COMPONENT_PARTS_BESIDE_UPDATE = ["init", "view"];

const componentUpdateOf = (call: AstNode): AstNode | undefined => {
  const options = withoutAssertion(call.arguments?.[0]);
  return isComponentDefiner(call.callee) &&
    options?.type === "ObjectExpression" &&
    COMPONENT_PARTS_BESIDE_UPDATE.some((name) => propertyNamed(options, name) !== undefined)
    ? withoutAssertion(nodeOrUndefined(propertyNamed(options, "update")?.value))
    : undefined;
};

const updateHandlersOf = (update: AstNode | undefined): AstNode[] =>
  update?.type === "ObjectExpression"
    ? (update.properties ?? []).flatMap((property) => {
        const handler =
          property.type === "Property"
            ? withoutAssertion(nodeOrUndefined(property.value))
            : undefined;
        return handler !== undefined && isFunctionNode(handler) ? [handler] : [];
      })
    : [];

const RETURN_BRANCHES: Readonly<
  Record<string, (node: AstNode) => readonly (AstNode | null | undefined)[]>
> = {
  ConditionalExpression: (node) => [node.consequent, node.alternate],
  LogicalExpression: (node) => [node.left, node.right],
  SequenceExpression: (node) => [(node.expressions ?? []).at(-1)],
};

const expandedReturnsOf = (expression: AstNode | null | undefined): AstNode[] => {
  const node = withoutAssertion(expression ?? undefined);
  if (node === undefined) {
    return [];
  }
  const branches = RETURN_BRANCHES[node.type]?.(node);
  return branches === undefined ? [node] : branches.flatMap(expandedReturnsOf);
};

const isNestedFunction = (node: AstNode) =>
  isFunctionNode(node) || node.type === "FunctionDeclaration";

const returnStatementsIn = (node: AstNode): AstNode[] =>
  node.type === "ReturnStatement"
    ? [node]
    : childNodesOf(node)
        .filter((child) => !isNestedFunction(child))
        .flatMap(returnStatementsIn);

const returnedExpressionsOf = (fn: AstNode): AstNode[] => {
  const body = nodeOrUndefined(fn.body);
  if (body?.type === "BlockStatement") {
    return returnStatementsIn(body).flatMap((statement) => expandedReturnsOf(statement.argument));
  }
  return expandedReturnsOf(body);
};

const isModelBuiltOutsideStep = (expression: AstNode) =>
  expression.type === "ObjectExpression" ||
  (expression.type === "CallExpression" &&
    endsWithPath(memberPathOf(expression.callee), "UiStruct.evolve"));

const commandServiceOptionsOf = (call: AstNode): AstNode | undefined => {
  const options = withoutAssertion(call.arguments?.[1]);
  return call.callee?.type === "CallExpression" &&
    endsWithPath(memberPathOf(call.callee.callee), "Command.Service") &&
    options?.type === "ObjectExpression"
    ? options
    : undefined;
};

const reportingOnCall =
  (find: (call: AstNode) => readonly (AstNode | undefined)[]) => (report: Report) => ({
    CallExpression: (node: AstNode) => {
      for (const found of find(node)) {
        if (found !== undefined) {
          report(found);
        }
      }
    },
  });

const reportedOnCall = (find: (call: AstNode) => readonly (AstNode | undefined)[]): Matcher => ({
  kind: "custom",
  visitors: reportingOnCall(find),
});

const effectUiUpdateIsHandlerRecord = reportedOnCall((call) => {
  const update = componentUpdateOf(call);
  return update?.type === "ObjectExpression" ? [] : [update];
});

const noErrorInCommandService = reportedOnCall((call) => {
  const options = commandServiceOptionsOf(call);
  return [options === undefined ? undefined : propertyNamed(options, "error")];
});

const effectUiHandlerReturnsStep = reportedOnCall((call) =>
  updateHandlersOf(componentUpdateOf(call))
    .flatMap(returnedExpressionsOf)
    .filter(isModelBuiltOutsideStep),
);

type VisitorsAfterProgram = Visitors & { readonly Program?: never };

const inFilesImporting = (
  isSource: (source: string) => boolean,
  create: (context: RuleContext, report: Report) => VisitorsAfterProgram,
): Matcher => ({
  kind: "custom",
  visitors: (report, _path, context) => {
    let isImportingFile = false;
    const visitors = Object.entries(create(context, report)).map(
      ([selector, visit]): [string, (node: AstNode) => void] => [
        selector,
        (node: AstNode) => {
          if (isImportingFile) {
            visit(node);
          }
        },
      ],
    );
    return Object.fromEntries<(node: AstNode) => void>([
      ...visitors,
      [
        "Program",
        (node: AstNode) => {
          isImportingFile = importsFrom(node, isSource);
        },
      ],
    ]);
  },
});

const inScreenFrameworkFiles = (
  create: (context: RuleContext, report: Report) => VisitorsAfterProgram,
) => inFilesImporting(isScreenFrameworkSource, create);

const COMPANY_JOINS = new Set(["innerJoin", "leftJoin", "rightJoin", "fullJoin"]);

const isIdentifierNamed = (node: AstNode | undefined, name: string) =>
  node?.type === "Identifier" && node.name === name;

const reportCompanyJoinWithoutActiveCompany = (report: Report): Visitors => ({
  CallExpression: (node) => {
    const [table, condition] = node.arguments ?? [];
    if (
      COMPANY_JOINS.has(calleeNameOf(node.callee) ?? "") &&
      isIdentifierNamed(table, "company") &&
      !isIdentifierNamed(condition, "activeCompanyOfMembership")
    ) {
      report(node);
    }
  },
});

const SCREEN_PATHS = ["web/src/**", "web/non-production/**"];

const NON_PRODUCTION_ENTRY_PATH = "web/non-production/main.ts";

const EFFECT_UI_ENTRY_PATHS = [
  NON_PRODUCTION_ENTRY_PATH,
  "web/src/app/auth/entry.ts",
  "web/src/app/account/entry.ts",
];

const FOLDKIT_IMPORT = importOrTypeImport(/(^|\/)foldkit(\/|$)|^@foldkit\//);

const ROUTER_KEEPING_TYPED_URL = "web/src/app/router-keeping-typed-url.ts";

const WEB_SRC_ENTRY_PATHS = ["web/src/app/*/entry.ts", "web/src/app/*/foldkit/entry.ts"];

export const APPLICATION_ENTRY_PATHS = [...WEB_SRC_ENTRY_PATHS, NON_PRODUCTION_ENTRY_PATH];

const WEB_EFFECT_SUBPATHS_FOR_SCREENS = [
  "effect/http",
  "effect/crypto",
  "effect/persistence",
  "effect/ui",
  "effect/ui/html",
  "effect/ui/kit",
] as const;

const WEB_EFFECT_SUBPATHS_FOR_TESTS = ["effect/ui/testing", "effect/ui/html/testing"] as const;

const WEB_EFFECT_SUBPATHS: readonly string[] = [
  ...WEB_EFFECT_SUBPATHS_FOR_SCREENS,
  ...WEB_EFFECT_SUBPATHS_FOR_TESTS,
];

const isEffectUiTestingSource = (source: string) =>
  WEB_EFFECT_SUBPATHS_FOR_TESTS.some((subpath) => subpath === source);

const EFFECT_UI_TEST_RUNNERS = "web/src/shared/__tests__/effect-ui-runners.ts";

const CURSORS_WITHOUT_END_CHECK = ["Story.start", "Scene.start", "HtmlScene.start"];

const bypassesRunners = (memberPath: string) =>
  isEffectRunPath(memberPath) ||
  CURSORS_WITHOUT_END_CHECK.some((cursor) => endsWithPath(memberPath, cursor));

const effectSubpathImport = (reports: (source: string) => boolean): Matcher => ({
  kind: "custom",
  visitors: (report) =>
    importVisitors((source) => (reports(source) ? source : undefined), "valueAndType", report),
});

const effectSubpathOutside = (allowed: readonly string[]) =>
  effectSubpathImport((source) => source.startsWith("effect/") && !allowed.includes(source));

const namedImportOnly = (module: string, names: readonly string[]) =>
  `${module} を namespace (import * as) や export * で読むと ${names.join("・")} も入るので、ほかの file は named import で書く`;

const ROUTE_NAMES = ["Route"];

const BROWSER_MOUNT_NAMES = ["BrowserHost", "BrowserRouter", "HtmlHydrate"];

const QUERY_OR_ATOM_NAMES = ["Query", "QueryPersistence", "UiAtom", "UiHttpApi", "UiRpc"];

const FOLDKIT_DIALOG_NAMES = ["Dialog"];

const KIT_DIALOG_NAMES = ["Dialog", "AlertDialog"];

const CONFIRMATION_DIALOG_MODULE = "web/src/shared/ui/confirmation-dialog";

const CONFIRMATION_TRANSITION_NAMES = new Set([
  "open",
  "cancel",
  "confirm",
  "reviseDraft",
  "closeThen",
  "closeQuietly",
  "returnToConfirming",
  "settle",
]);

const isIdentifierIn = (node: AstNode | null | undefined, names: ReadonlySet<string>) =>
  node?.type === "Identifier" && names.has(node.name ?? "");

const isDialogMember = (node: AstNode | null | undefined, dialogs: ReadonlySet<string>) =>
  node?.type === "MemberExpression" && isIdentifierIn(node.object, dialogs);

const isDialogMemberNamed = (
  node: AstNode | null | undefined,
  dialogs: ReadonlySet<string>,
  names: ReadonlySet<string>,
) =>
  isDialogMember(node, dialogs) && node?.computed !== true && names.has(node?.property?.name ?? "");

const STEPPED_NAMES = new Set(["stepped"]);

const isCalledAsFirstArgumentOfStepped = (call: AstNode, dialogs: ReadonlySet<string>) =>
  call.parent?.type === "CallExpression" &&
  call.parent.arguments?.[0] === call &&
  isDialogMemberNamed(call.parent.callee, dialogs, STEPPED_NAMES);

const isSteppedTransitionMember = (member: AstNode, dialogs: ReadonlySet<string>) =>
  member.parent?.type === "CallExpression" &&
  member.parent.callee === member &&
  isCalledAsFirstArgumentOfStepped(member.parent, dialogs);

const recordConfirmationDialogImport = (
  declaration: AstNode,
  specifier: AstNode,
  dialogs: Set<string>,
  report: Report,
) => {
  if (declaration.importKind === "type" || specifier.importKind === "type") {
    return;
  }
  if (specifier.type === "ImportNamespaceSpecifier") {
    report(specifier);
  } else if (importedNameOf(specifier) === "ConfirmationDialog") {
    dialogs.add(specifier.local?.name ?? "");
  }
};

const confirmationTransitionOutsideStepped: Matcher = {
  kind: "custom",
  visitors: (report, _path, context) => {
    const dialogs = new Set<string>();
    const isFromConfirmationDialog = (node: AstNode) => {
      const written = stringOf(node.source);
      return (
        written !== undefined &&
        importTargetOf(context.filename, written) === CONFIRMATION_DIALOG_MODULE
      );
    };
    const reportReexport = (node: AstNode) => {
      if (isFromConfirmationDialog(node)) {
        report(node);
      }
    };
    return {
      ImportDeclaration: (node) => {
        if (isFromConfirmationDialog(node)) {
          for (const specifier of node.specifiers ?? []) {
            recordConfirmationDialogImport(node, specifier, dialogs, report);
          }
        }
      },
      ExportNamedDeclaration: reportReexport,
      ExportAllDeclaration: reportReexport,
      MemberExpression: (node) => {
        const isTransition =
          (isDialogMember(node, dialogs) && node.computed === true) ||
          isDialogMemberNamed(node, dialogs, CONFIRMATION_TRANSITION_NAMES);
        if (isTransition && !isSteppedTransitionMember(node, dialogs)) {
          report(node);
        }
      },
      VariableDeclarator: (node) => {
        if (node.id?.type === "ObjectPattern" && isIdentifierIn(node.init, dialogs)) {
          report(node);
        }
      },
    };
  },
};

const KIT_FORM_PART_NAMES = ["Button", "Input", "Select", "Checkbox", "Switch"];

const SUBMISSION_MODULE = "web/src/shared/submission";

const SUBMISSION_PREDICATE_PATHS = ["Submission.is", "Submission.guards"];

const submissionPredicateOutsideSubmission: Matcher = {
  kind: "custom",
  visitors: (report, _path, context) => {
    let importsSubmission = false;
    return {
      Program: (node) => {
        importsSubmission = importsFrom(
          node,
          (source) => importTargetOf(context.filename, source) === SUBMISSION_MODULE,
        );
      },
      MemberExpression: (node) => {
        const path = memberPathOf(node);
        if (
          importsSubmission &&
          SUBMISSION_PREDICATE_PATHS.some((each) => endsWithPath(path, each))
        ) {
          report(node);
        }
      },
    };
  },
};

type WrittenAttribute = {
  readonly name: string;
  readonly value: AstNode | undefined;
  readonly node: AstNode;
};

const isMethodCall = (call: AstNode, method: string) =>
  call.callee?.type === "MemberExpression" &&
  call.callee.computed !== true &&
  call.callee.property?.name === method;

const attributesWrittenBy = (call: AstNode): readonly WrittenAttribute[] => {
  if (isMethodCall(call, "attr")) {
    const [first, second] = call.arguments ?? [];
    const name = stringOf(first)?.toLowerCase();
    return name === undefined ? [] : [{ name, value: second, node: call }];
  }
  const [first] = call.arguments ?? [];
  if (isMethodCall(call, "attrs") && first?.type === "ObjectExpression") {
    return (first.properties ?? []).flatMap((property) => {
      const name = propertyKeyNameOf(property)?.toLowerCase();
      return name === undefined
        ? []
        : [{ name, value: nodeOrUndefined(property.value), node: property }];
    });
  }
  return [];
};

const attributeWritten = (reports: (attribute: WrittenAttribute) => boolean): Matcher =>
  reportedOnCall((call) =>
    attributesWrittenBy(call)
      .filter(reports)
      .map((attribute) => attribute.node),
  );

const isFalse = (node: AstNode | undefined) => node?.type === "Literal" && node.value === false;

const enabledCheckSeeingOneWayToDisable = reportedOnCall((call) => {
  const [first, second] = call.arguments ?? [];
  const seesOnlyNative = isMethodCall(call, "toBeDisabled") && isFalse(first);
  const seesOnlyAria =
    isMethodCall(call, "toHaveAttribute") && stringOf(first) === "aria-disabled" && isFalse(second);
  return seesOnlyNative || seesOnlyAria ? [call] : [];
});

const isRouteHrefCall = (node: AstNode | undefined) =>
  node?.type === "CallExpression" && isMethodCall(node, "href");

const announcesNavigation = (call: AstNode) => {
  const [options] = call.arguments ?? [];
  const announce =
    options?.type === "ObjectExpression" ? propertyNamed(options, "announce") : undefined;
  const value = nodeOrUndefined(announce?.value);
  return !(value?.type === "Literal" && value.value === false);
};

const browserRouterThatAnnounces = reportedOnCall((call) =>
  memberPathOf(call.callee) === "BrowserRouter.layer" && announcesNavigation(call) ? [call] : [],
);

const ownRouterRoutes: Matcher = {
  kind: "custom",
  visitors: (report) => ({
    ObjectExpression: (node: AstNode) => {
      const routes = propertyNamed(node, "routes");
      if (routes !== undefined) {
        report(routes);
      }
    },
  }),
};

const PAGE_MODULE = /^web\/src\/[^/]+\/pages\/[^/]+$/;

const PAGE_COMPONENT_NAME = /Page$/;

const KEYED_BY_PROPS_MODULE = "web/src/app/keyed-by-props";

const pageContractFilledByOtherName = reportedOnCall((call) => {
  const contract = memberPathOf(call.callee).match(/(?:^|\.)(\w+)Page\.toLayer$/)?.[1];
  const [page] = call.arguments ?? [];
  return contract === undefined || (page?.type === "Identifier" && page.name === contract)
    ? []
    : [call];
});

const isRequestTo = (endpoints: readonly string[]) => (call: AstNode) =>
  endpoints.some((endpoint) => endsWithPath(memberPathOf(call.callee), endpoint));

const COMPANY_OPERATIONS_DELETING_OWN_ACCOUNT = ["company.delete", "membership.remove"];

const COMPANY_CHANGING_REQUESTS = [
  "company.add",
  "company.update",
  "membership.transferOwnership",
  ...COMPANY_OPERATIONS_DELETING_OWN_ACCOUNT,
];

const COMPANY_OPERATIONS_KEEPING_COMPANY_STATE = [
  "membership.changeRole",
  "invitation.create",
  "invitation.revoke",
];

const REQUESTS_DELETING_OWN_ACCOUNT = [
  "account.deleteAccount",
  ...COMPANY_OPERATIONS_DELETING_OWN_ACCOUNT,
];

const isRequestDeletingOwnAccount = isRequestTo(REQUESTS_DELETING_OWN_ACCOUNT);

const isInsideCall = (
  node: AstNode,
  accepts: (enclosing: AstNode, inside: AstNode) => boolean,
): boolean => {
  const parent = nodeOrUndefined(node.parent);
  return (
    parent !== undefined &&
    ((parent.type === "CallExpression" && accepts(parent, node)) || isInsideCall(parent, accepts))
  );
};

const isRaisedAfterCall = (call: AstNode) => memberPathOf(call.callee).endsWith(".raisedAfter");

const ownAccountDeletedSilently = reportedOnCall((call) =>
  isRequestDeletingOwnAccount(call) && !isInsideCall(call, isRaisedAfterCall) ? [call] : [],
);

const isCompanyChangingRequest = isRequestTo(COMPANY_CHANGING_REQUESTS);

const isRaisedIfPageLeftCall = (call: AstNode) =>
  memberPathOf(call.callee).endsWith(".raisedIfPageLeft");

const companyChangedSilently = reportedOnCall((call) =>
  isCompanyChangingRequest(call) && !isInsideCall(call, isRaisedIfPageLeftCall) ? [call] : [],
);

const CHANGE_REQUESTS = [
  "mfa.enroll",
  "mfa.activate",
  "mfa.disable",
  "passkey.delete",
  "passkey.register",
  ...COMPANY_OPERATIONS_KEEPING_COMPANY_STATE,
];

const isChangeRequest = isRequestTo([
  ...CHANGE_REQUESTS,
  "passkeyApi.delete",
  "passkeyApi.register",
]);

const isUninterruptible = (node: AstNode | undefined) =>
  memberPathOf(node) === "Effect.uninterruptible";

const appliesUninterruptibleTo = (call: AstNode, inside: AstNode) => {
  const steps = call.arguments ?? [];
  return (
    isUninterruptible(call.callee) || steps.slice(steps.indexOf(inside) + 1).some(isUninterruptible)
  );
};

const changeRequestInterruptible = reportedOnCall((call) =>
  isChangeRequest(call) && !isInsideCall(call, appliesUninterruptibleTo) ? [call] : [],
);

const COMPANY_OPERATIONS = [
  ...COMPANY_CHANGING_REQUESTS,
  ...COMPANY_OPERATIONS_KEEPING_COMPANY_STATE,
];

const isCompanyOperation = isRequestTo(COMPANY_OPERATIONS);

const COMPANY_CHANGING_READ_IN_UPDATE = /^\$\.reads\.\w+\.isCompanyChanging$/;

const isReportingPageOperations = (read: AstNode) =>
  memberPathOf(nodeOrUndefined(propertyNamed(read, "provider")?.value)) === "PageOperations" &&
  propertyNamed(read, "report") !== undefined;

const enclosing = (node: AstNode, accepts: (outer: AstNode) => boolean): AstNode | undefined => {
  const parent = nodeOrUndefined(node.parent);
  return parent === undefined || accepts(parent) ? parent : enclosing(parent, accepts);
};

const enclosingUpdateHandler = (node: AstNode) =>
  enclosing(node, ({ params }) => params?.[0]?.name === "$");

const enclosingClassName = (node: AstNode) =>
  enclosing(node, ({ type }) => type === "ClassDeclaration")?.id?.name;

const companyOperationOutsideExclusion: Matcher = {
  kind: "custom",
  visitors: (report) => {
    const requests: AstNode[] = [];
    const issues: AstNode[] = [];
    const handlersReadingCompanyChanging = new Set<AstNode | undefined>();
    let reportsOperating = false;
    const isGuarded = (issue: AstNode) => {
      const handler = enclosingUpdateHandler(issue);
      return handler !== undefined && handlersReadingCompanyChanging.has(handler);
    };
    return {
      CallExpression: (node) => {
        if (isCompanyOperation(node)) {
          requests.push(node);
        }
        if (memberPathOf(node.callee).endsWith(".make")) {
          issues.push(node);
        }
      },
      ObjectExpression: (node) => {
        reportsOperating ||= isReportingPageOperations(node);
      },
      MemberExpression: (node) => {
        if (COMPANY_CHANGING_READ_IN_UPDATE.test(memberPathOf(node))) {
          handlersReadingCompanyChanging.add(enclosingUpdateHandler(node));
        }
      },
      "Program:exit": () => {
        for (const request of requests) {
          const command = enclosingClassName(request);
          const issuesOfCommand = issues.filter(
            ({ callee }) => command !== undefined && memberPathOf(callee) === `${command}.make`,
          );
          if (!reportsOperating || issuesOfCommand.length === 0) {
            report(request);
          } else {
            issuesOfCommand.filter((issue) => !isGuarded(issue)).forEach((issue) => report(issue));
          }
        }
      },
    };
  },
};

const writesOnEmit = (call: AstNode) =>
  objectPropertiesOf(call.arguments?.[1]).some(
    (property) => propertyKeyNameOf(property) === "onEmit",
  );

const pageRenderedWithoutOnEmit = reportedOnCall((call) =>
  /(?:^|\.)\w+Page\.render$/.test(memberPathOf(call.callee)) && !writesOnEmit(call) ? [call] : [],
);

const CHILDREN_WITHOUT_EVENTS = ["CopyResult"];

const isChildComponentName = (name: string) =>
  /^[A-Z]/.test(name) && !CHILDREN_WITHOUT_EVENTS.includes(name);

const childPlacedWithoutOnEmit: Matcher = {
  kind: "custom",
  visitors: (report) => {
    const children = new Set<string>();
    return {
      ImportDeclaration: (node) => {
        if (!stringOf(node.source)?.startsWith(".")) {
          return;
        }
        for (const specifier of node.specifiers ?? []) {
          if (isChildComponentName(importedNameOf(specifier) ?? "")) {
            children.add(specifier.local?.name ?? "");
          }
        }
      },
      CallExpression: (node) => {
        if (isCallOf(node, children) && !writesOnEmit(node)) {
          report(node);
        }
      },
    };
  },
};

const isCallOf = (node: AstNode | undefined, names: ReadonlySet<string>) =>
  node?.type === "CallExpression" &&
  node.callee?.type === "Identifier" &&
  names.has(node.callee.name ?? "");

const isOnEmitObject = (property: AstNode | undefined) =>
  property !== undefined &&
  propertyKeyNameOf(property) === "onEmit" &&
  nodeOrUndefined(property.value)?.type === "ObjectExpression";

const objectPropertiesOf = (node: AstNode | undefined): readonly AstNode[] =>
  node?.type === "ObjectExpression" ? (node.properties ?? []) : [];

const spreadFirst = ([first, second]: readonly AstNode[]) =>
  first?.type === "SpreadElement" ? [first, second] : [second, first];

const isKeyedByPropsSpread = (node: AstNode | undefined, keyedByPropsNames: ReadonlySet<string>) =>
  node?.type === "SpreadElement" && isCallOf(nodeOrUndefined(node.argument), keyedByPropsNames);

const isKeyedPageChildOptions = (
  options: AstNode | undefined,
  keyedByPropsNames: ReadonlySet<string>,
) => {
  const properties = objectPropertiesOf(options);
  const [spread, onEmit] = spreadFirst(properties);
  return (
    properties.length === 2 &&
    isKeyedByPropsSpread(spread, keyedByPropsNames) &&
    isOnEmitObject(onEmit)
  );
};

type PageChildImports = Readonly<{
  pageComponents: Set<string>;
  keyedByPropsNames: Set<string>;
}>;

type PageChildImportKind = "keyedByProps" | "pageNamespace" | "pageComponent" | "other";

const pageModuleImportKind = (specifier: AstNode, imported: string): PageChildImportKind => {
  if (specifier.type === "ImportNamespaceSpecifier") {
    return "pageNamespace";
  }
  return PAGE_COMPONENT_NAME.test(imported) ? "pageComponent" : "other";
};

const pageChildImportKind = (
  target: string,
  specifier: AstNode,
  imported: string,
): PageChildImportKind => {
  if (target === KEYED_BY_PROPS_MODULE && imported === "keyedByProps") {
    return "keyedByProps";
  }
  return PAGE_MODULE.test(target) ? pageModuleImportKind(specifier, imported) : "other";
};

const recordPageChildImport = (
  target: string,
  specifier: AstNode,
  imports: PageChildImports,
  report: Report,
) => {
  const local = specifier.local?.name ?? "";
  const kind = pageChildImportKind(target, specifier, importedNameOf(specifier) ?? "");
  const record: Record<PageChildImportKind, () => void> = {
    keyedByProps: () => imports.keyedByPropsNames.add(local),
    pageNamespace: () => report(specifier),
    pageComponent: () => imports.pageComponents.add(local),
    other: () => undefined,
  };
  record[kind]();
};

const pageChildNotKeyedByProps: Matcher = {
  kind: "custom",
  visitors: (report, _path, context) => {
    const imports: PageChildImports = { pageComponents: new Set(), keyedByPropsNames: new Set() };
    return {
      ImportDeclaration: (node) => {
        const written = stringOf(node.source);
        const target = written === undefined ? "" : importTargetOf(context.filename, written);
        for (const specifier of node.specifiers ?? []) {
          recordPageChildImport(target, specifier, imports, report);
        }
      },
      CallExpression: (node) => {
        const [, options] = node.arguments ?? [];
        if (
          isCallOf(node, imports.pageComponents) &&
          !isKeyedPageChildOptions(options, imports.keyedByPropsNames)
        ) {
          report(node);
        }
      },
    };
  },
};

const CURRENT_COMPANY_MODULE = "web/src/account/current-company";

const CURRENT_COMPANY_TRANSITION_NAMES = new Set(["switchTo", "refresh", "update"]);

type CurrentCompanyImports = Readonly<{ transitions: Set<string>; stepped: Set<string> }>;

const recordCurrentCompanyImport = (
  declaration: AstNode,
  specifier: AstNode,
  imports: CurrentCompanyImports,
  report: Report,
) => {
  const local = specifier.local?.name ?? "";
  const imported = importedNameOf(specifier) ?? "";
  if (specifier.type === "ImportNamespaceSpecifier" && declaration.importKind !== "type") {
    report(specifier);
  } else if (CURRENT_COMPANY_TRANSITION_NAMES.has(imported)) {
    imports.transitions.add(local);
  } else if (imported === "stepped") {
    imports.stepped.add(local);
  }
};

const isFirstArgumentOfCall = (node: AstNode, names: ReadonlySet<string>) =>
  isCallOf(node.parent, names) && node.parent?.arguments?.[0] === node;

const isCurrentCompanySource = (filename: string, node: AstNode) => {
  const written = stringOf(node.source);
  return written !== undefined && importTargetOf(filename, written) === CURRENT_COMPANY_MODULE;
};

const currentCompanyTransitionOutsideStepped: Matcher = {
  kind: "custom",
  visitors: (report, _path, context) => {
    const imports: CurrentCompanyImports = { transitions: new Set(), stepped: new Set() };
    const reportReexport = (node: AstNode) => {
      if (isCurrentCompanySource(context.filename, node)) {
        report(node);
      }
    };
    return {
      ImportDeclaration: (node) => {
        if (isCurrentCompanySource(context.filename, node)) {
          for (const specifier of node.specifiers ?? []) {
            recordCurrentCompanyImport(node, specifier, imports, report);
          }
        }
      },
      ExportNamedDeclaration: reportReexport,
      ExportAllDeclaration: reportReexport,
      CallExpression: (node) => {
        if (isCallOf(node, imports.transitions) && !isFirstArgumentOfCall(node, imports.stepped)) {
          report(node);
        }
      },
      Identifier: (node) => {
        const parent = node.parent;
        if (
          isIdentifierIn(node, imports.transitions) &&
          parent?.type !== "ImportSpecifier" &&
          !(parent?.type === "CallExpression" && parent.callee === node)
        ) {
          report(node);
        }
      },
    };
  },
};

const ROUTE_HREF_MODULE = "web/src/shared/route-href";

const isRouteHrefSchema = (node: AstNode | undefined) =>
  node?.type === "Identifier" && node.name === "RouteHref";

const routeHrefMintedOutsideRouteHref: Matcher = {
  kind: "custom",
  visitors: (report) => ({
    MemberExpression: (node) => {
      if (isRouteHrefSchema(nodeOrUndefined(node.object))) {
        report(node);
      }
    },
    CallExpression: (node) => {
      if ((node.arguments ?? []).some(isRouteHrefSchema)) {
        report(node);
      }
    },
    VariableDeclarator: (node) => {
      if (isRouteHrefSchema(nodeOrUndefined(node.init))) {
        report(node);
      }
    },
  }),
};

const HIDDEN_TRAP_LINK_VIEW_MODULE = "web/src/shared/ui/hidden-trap-link-view";

const TOAST_VIEW_MODULE = "web/src/shared/ui/toast-view";

const DIALOG_VIEW_MODULE = "web/src/shared/ui/dialog-view";

const EFFECT_UI_SOURCE = /^effect\/ui(\/|$)/;

const isEffectUiSource = (source: string) => EFFECT_UI_SOURCE.test(source);

const inEffectUiFiles = (
  create: (context: RuleContext, report: Report) => VisitorsAfterProgram,
): Matcher => inFilesImporting(isEffectUiSource, create);

const inEffectUiFilesOnCall = (
  find: (call: AstNode) => readonly (AstNode | undefined)[],
): Matcher => inEffectUiFiles((_context, report) => reportingOnCall(find)(report));

const SINGLE_VALUE_MAP_NAMESPACES = new Set([
  "Command",
  "Effect",
  "Exit",
  "Fiber",
  "Layer",
  "Match",
  "Option",
  "Record",
  "Result",
  "Schema",
  "Stream",
]);

const listMapArgumentsOf = (call: AstNode): readonly AstNode[] =>
  isMethodCall(call, "map") &&
  !SINGLE_VALUE_MAP_NAMESPACES.has(lastNameOf(call.callee?.object) ?? "")
    ? (call.arguments ?? [])
    : [];

const mapCallbackOf = (call: AstNode): AstNode | undefined =>
  listMapArgumentsOf(call).find(isFunctionNode);

const CHAIN_SEGMENTS: Readonly<Record<string, (node: AstNode) => readonly string[]>> = {
  CallExpression: (node) => chainSegmentsOf(node.callee),
  MemberExpression: (node) =>
    node.computed === true ? [] : [...chainSegmentsOf(node.object), node.property?.name ?? ""],
  Identifier: (node) => [node.name ?? ""],
};

const chainSegmentsOf = (node: AstNode | undefined): readonly string[] =>
  node === undefined ? [] : (CHAIN_SEGMENTS[node.type]?.(node) ?? []);

const ROW_ELEMENT_TAGS = new Set(["article", "div", "li", "section", "tr"]);

const elementBuiltBy = (expression: AstNode): AstNode =>
  expression.type === "CallExpression" && memberPathOf(expression.callee) === "View.build"
    ? (expression.arguments?.[0] ?? expression)
    : expression;

const isUnkeyedRowElement = (expression: AstNode) => {
  const [root, tag, ...rest] = chainSegmentsOf(elementBuiltBy(expression));
  return root === "h" && ROW_ELEMENT_TAGS.has(tag ?? "") && !rest.includes("key");
};

const definitionNamed = (scope: Scope | null, name: string): ScopeDefinition | undefined =>
  scope === null ? undefined : (scope.set.get(name)?.defs[0] ?? definitionNamed(scope.upper, name));

const DEFINED_VALUE: Readonly<Record<string, (node: AstNode) => AstNode | undefined>> = {
  Variable: (node) => nodeOrUndefined(node.init),
  FunctionName: (node) => node,
};

const valueReferredBy = (context: RuleContext, node: AstNode | undefined): AstNode | undefined => {
  if (node?.type !== "Identifier") {
    return node;
  }
  const definition = definitionNamed(context.sourceCode.getScope(node), node.name ?? "");
  return definition === undefined ? undefined : DEFINED_VALUE[definition.type]?.(definition.node);
};

const elementsDrawnBy = (
  context: RuleContext,
  written: AstNode | undefined,
  visited: ReadonlySet<AstNode> = new Set(),
): readonly AstNode[] => {
  const value = valueReferredBy(context, written);
  if (value === undefined || visited.has(value)) {
    return [];
  }
  const next = new Set([...visited, value]);
  if (isNestedFunction(value)) {
    return returnedExpressionsOf(value).flatMap((each) => elementsDrawnBy(context, each, next));
  }
  return value.type === "CallExpression" && value.callee?.type === "Identifier"
    ? elementsDrawnBy(context, value.callee, next)
    : [value];
};

const unkeyedMappedRow: Matcher = inEffectUiFiles((context, report) =>
  reportingOnCall((call) =>
    listMapArgumentsOf(call)
      .slice(0, 1)
      .flatMap((callback) => elementsDrawnBy(context, callback))
      .filter(isUnkeyedRowElement),
  )(report),
);

const keyArgumentsIn = (node: AstNode): readonly AstNode[] =>
  nodesWithin(
    node,
    (candidate) => candidate.type === "CallExpression" && isMethodCall(candidate, "key"),
  ).flatMap((call) => (call.arguments ?? []).slice(0, 1));

const mentionsIdentifier = (node: AstNode, name: string): boolean =>
  nodesWithin(
    node,
    (candidate) =>
      candidate.type === "Identifier" && candidate.name === name && !isPropertyName(candidate),
  ).length > 0;

const indexKeysOf = (call: AstNode): readonly AstNode[] => {
  const callback = mapCallbackOf(call);
  const index = callback?.params?.[1];
  return callback === undefined || index?.type !== "Identifier"
    ? []
    : keyArgumentsIn(callback).filter((key) => mentionsIdentifier(key, index.name ?? ""));
};

const isModuleLevelMutableDeclaration = (node: AstNode) =>
  (node.kind === "let" || node.kind === "var") &&
  node.declare !== true &&
  (node.parent?.type === "Program" ||
    (node.parent?.type === "ExportNamedDeclaration" && node.parent.parent?.type === "Program"));

const NOOP_MESSAGE_NAMES = new Set(["NoOp", "Noop", "NoOperation"]);

const noopMessagesDeclaredBy = (call: AstNode): readonly AstNode[] =>
  endsWithPath(memberPathOf(call.callee), "UiSchema.TaggedEnum")
    ? objectPropertiesOf(withoutAssertion(call.arguments?.[0])).filter((property) =>
        NOOP_MESSAGE_NAMES.has(propertyKeyNameOf(property) ?? ""),
      )
    : [];

const isObjectWithLiteralTag = (node: AstNode) => {
  const tag = propertyNamed(node, "_tag");
  return (
    nodeOrUndefined(tag?.value)?.type === "Literal" &&
    stringOf(nodeOrUndefined(tag?.value)) !== undefined
  );
};

const ROUTE_LITERAL_START = /^(\/|https?:\/\/)/;

const cookedHeadOf = (node: AstNode | undefined): string | undefined => {
  if (node?.type !== "TemplateLiteral") {
    return stringOf(node);
  }
  const value = node.quasis?.[0]?.value;
  return typeof value === "object" &&
    value !== null &&
    "cooked" in value &&
    typeof value.cooked === "string"
    ? value.cooked
    : undefined;
};

const leftmostOperandOf = (node: AstNode | undefined): AstNode | undefined =>
  node?.type === "BinaryExpression" && node.operator === "+"
    ? leftmostOperandOf(nodeOrUndefined(node.left))
    : node;

const navigationsToWrittenRoute = (call: AstNode): readonly AstNode[] =>
  isMethodCall(call, "navigate") &&
  ROUTE_LITERAL_START.test(cookedHeadOf(leftmostOperandOf(call.arguments?.[0])) ?? "")
    ? [call]
    : [];

const withConstructorDefaultCallsIn = (node: AstNode): readonly AstNode[] =>
  nodesWithin(
    node,
    (candidate) =>
      candidate.type === "CallExpression" &&
      endsWithPath(memberPathOf(candidate.callee), "Schema.withConstructorDefault"),
  );

const constructorDefaultsInRouteSearch = (call: AstNode): readonly AstNode[] => {
  const options = withoutAssertion(call.arguments?.[1]);
  const search =
    endsWithPath(memberPathOf(call.callee), "Route.make") && options?.type === "ObjectExpression"
      ? nodeOrUndefined(propertyNamed(options, "search")?.value)
      : undefined;
  return search === undefined ? [] : withConstructorDefaultCallsIn(search);
};

const PROTECTIVE_REL = /noopener|noreferrer/;

const outermostChainCall = (call: AstNode): AstNode => {
  const member = call.parent;
  const outer = member?.parent;
  return member?.type === "MemberExpression" &&
    member.object === call &&
    outer?.type === "CallExpression" &&
    outer.callee === member
    ? outermostChainCall(outer)
    : call;
};

const attributesInChainFrom = (node: AstNode | undefined): readonly WrittenAttribute[] =>
  node?.type === "CallExpression"
    ? [
        ...attributesWrittenBy(node),
        ...attributesInChainFrom(
          node.callee?.type === "MemberExpression" ? node.callee.object : undefined,
        ),
      ]
    : [];

const isTargetBlank = (attribute: WrittenAttribute) =>
  attribute.name === "target" && stringOf(attribute.value)?.toLowerCase() === "_blank";

const isProtectiveRel = (attribute: WrittenAttribute) => {
  const rel = stringOf(attribute.value);
  return attribute.name === "rel" && (rel === undefined || PROTECTIVE_REL.test(rel));
};

const targetBlankWithoutProtectiveRel = (call: AstNode): readonly AstNode[] => {
  const blanks = attributesWrittenBy(call).filter(isTargetBlank);
  return blanks.length > 0 && !attributesInChainFrom(outermostChainCall(call)).some(isProtectiveRel)
    ? blanks.map((attribute) => attribute.node)
    : [];
};

const RAW_EVENT_ATTRIBUTE = /^on[a-z]+$/;

const rawEventAttributesWrittenBy = (call: AstNode): readonly AstNode[] =>
  attributesWrittenBy(call)
    .filter(({ name }) => RAW_EVENT_ATTRIBUTE.test(name))
    .map((attribute) => attribute.node);

const STREAM_OPERATOR_PATHS = new Set([
  "Stream.filter",
  "Stream.filterEffect",
  "Stream.filterMap",
  "Stream.filterMapEffect",
  "Stream.map",
  "Stream.mapEffect",
  "Stream.tap",
]);

const preventDefaultCallsIn = (node: AstNode): readonly AstNode[] =>
  nodesWithin(
    node,
    (candidate) => candidate.type === "CallExpression" && isMethodCall(candidate, "preventDefault"),
  );

const preventDefaultInStreamOperator = (call: AstNode): readonly AstNode[] =>
  STREAM_OPERATOR_PATHS.has(memberPathOf(call.callee))
    ? (call.arguments ?? []).filter(isFunctionNode).flatMap(preventDefaultCallsIn)
    : [];

const isEffectCall = (call: AstNode, name: string) =>
  call.type === "CallExpression" && endsWithPath(memberPathOf(call.callee), `Effect.${name}`);

const returnedOnlyOf = (body: AstNode | undefined): AstNode | undefined => {
  if (body?.type !== "BlockStatement") {
    return body;
  }
  const [only, ...rest] = body.body ?? [];
  return rest.length === 0 && only?.type === "ReturnStatement"
    ? nodeOrUndefined(only.argument)
    : undefined;
};

const isThunkOfIdentifier = (call: AstNode) => {
  const thunk = call.arguments?.[0];
  return (
    thunk?.type === "ArrowFunctionExpression" &&
    returnedOnlyOf(nodeOrUndefined(thunk.body))?.type === "Identifier"
  );
};

const isEagerAcquire = (acquire: AstNode | undefined) =>
  acquire !== undefined &&
  (isEffectCall(acquire, "succeed") ||
    (isEffectCall(acquire, "sync") && isThunkOfIdentifier(acquire)));

const eagerAcquireReleases = (call: AstNode): readonly AstNode[] =>
  isEffectCall(call, "acquireRelease") && isEagerAcquire(withoutAssertion(call.arguments?.[0]))
    ? [call]
    : [];

const isAliasedEffectModule = (specifier: AstNode) => {
  const imported = importedNameOf(specifier) ?? "";
  const local = specifier.local?.name ?? "";
  return (
    specifier.type === "ImportSpecifier" &&
    specifier.importKind !== "type" &&
    /^[A-Z]/.test(imported) &&
    local !== imported &&
    local !== `Effect${imported}`
  );
};

const aliasedEffectModulesOf = (declaration: AstNode): readonly AstNode[] =>
  stringOf(declaration.source) === "effect" && declaration.importKind !== "type"
    ? (declaration.specifiers ?? []).filter(isAliasedEffectModule)
    : [];

export const SHARED_BUTTON_VIEW_MODULE = "web/src/shared/ui/button-view";

const ROWS: readonly Row[] = [
  {
    name: "no-effect-run-in-web",
    within: SCREEN_PATHS,
    allowedIn: EFFECT_UI_ENTRY_PATHS,
    matchers: [
      {
        kind: "custom",
        visitors: (report) => ({
          MemberExpression: (node) => {
            if (isEffectRunPath(memberPathOf(node))) {
              report(node);
            }
          },
        }),
      },
    ],
    message: `web の画面は Effect を自分で走らせない。update か init が Command を返し、runtime が走らせる。Effect.run* を書けるのは、BrowserHost.mount の Layer を launch する effect/ui の application の起動の file (${EFFECT_UI_ENTRY_PATHS.join("・")}) だけで、そこでも launch の 1 回にとどめる`,
  },
  {
    name: "no-browser-global-outside-command",
    within: SCREEN_PATHS,
    allowedIn: APPLICATION_ENTRY_PATHS,
    matchers: [
      inScreenFrameworkFiles((context, report) => ({
        Identifier: (node) => {
          const name = node.name ?? "";
          if (
            BROWSER_GLOBALS.has(name) &&
            isGlobalReference(context, node, name) &&
            !context.sourceCode.getAncestors(node).some(isDeferredByRuntime)
          ) {
            report(node);
          }
        },
      })),
    ],
    message: `${SCREEN_FRAMEWORK_FILE} の update・view・init は window・document・navigator・location・history・localStorage・sessionStorage・fetch に触れない。Foldkit の Command の execute、effect/ui の Command の body (Command.make・toLayer)、Effect の関数 (Effect.sync・Effect.gen・Effect.map などに渡す関数) の中に置く`,
  },
  {
    name: "screen-framework-static-import-only",
    within: ["web/**"],
    includesTestFiles: true,
    matchers: [
      {
        kind: "custom",
        visitors: (report) => ({
          ImportExpression: importSourceCheck(
            (source) => (isScreenFrameworkSource(source) ? source : undefined),
            report,
          ),
        }),
      },
    ],
    message: `web は Foldkit と effect/ui を import 文で読み、import() で読まない。${SCREEN_FRAMEWORK_FILE} に効く行と、effect/ui の試験を helper に通す行は、file の先頭の import 文で対象の file を見分けるので、import() で読む file には効かない`,
  },
  {
    name: "no-timer-clock-random-in-foldkit",
    within: SCREEN_PATHS,
    matchers: [
      inScreenFrameworkFiles((context, report) => ({
        Identifier: (node) => {
          const name = node.name ?? "";
          if (TIMER_GLOBALS.has(name) && isGlobalReference(context, node, name)) {
            report(node);
          }
        },
        MemberExpression: (node) => {
          if (CLOCK_AND_RANDOM_CALLS.has(memberPathOf(node))) {
            report(node);
          }
        },
      })),
    ],
    message: `${SCREEN_FRAMEWORK_FILE} は setTimeout・setInterval・requestAnimationFrame・Date.now・Math.random・crypto.randomUUID を使わない。待つのは Effect.sleep、次の描画は Subscription で書き、時刻は Clock、乱数と ID は Random か SecureRandom を Command の中で使う`,
  },
  {
    name: "no-atom-import-in-foldkit",
    within: SCREEN_PATHS,
    matchers: [
      inScreenFrameworkFiles((_context, report) => ({
        ImportDeclaration: (node) => {
          if (/-atom(\.tsx?)?$/.test(stringOf(node.source) ?? "")) {
            report(node);
          }
        },
      })),
    ],
    message: `${SCREEN_FRAMEWORK_FILE} は *-atom.ts を import しない。状態は Model、通信は Command に置く`,
  },
  {
    name: "no-raw-form-element",
    within: SCREEN_PATHS,
    allowedIn: ["web/src/shared/ui/**", "web/src/shared/foldkit/ui/**"],
    matchers: [
      {
        kind: "custom",
        visitors: (report) => ({
          MemberExpression: (node) => {
            if (node.object?.name === "h" && isFormElementKey(node.property, node.computed)) {
              report(node);
            }
          },
          Property: (node) => {
            if (
              node.parent?.type === "ObjectPattern" &&
              node.parent.parent?.type === "VariableDeclarator" &&
              node.parent.parent.init?.name === "h" &&
              isFormElementKey(node.key, node.computed)
            ) {
              report(node);
            }
          },
        }),
      },
    ],
    message:
      "h.button・h.input・h.textarea・h.select は shared/ui/ と shared/foldkit/ui/ の部品だけが書く。画面はその部品を使う",
  },
  {
    name: "no-direct-application-start",
    within: SCREEN_PATHS,
    allowedIn: ["web/src/app/start-application.ts"],
    matchers: [
      {
        kind: "custom",
        visitors: (report) => ({
          MemberExpression: (node) => {
            if (APPLICATION_STARTS.has(memberPathOf(node))) {
              report(node);
            }
          },
          ImportDeclaration: (node) => {
            if ((stringOf(node.source) ?? "") !== "foldkit/runtime") {
              return;
            }
            const started = (node.specifiers ?? []).find((specifier) =>
              APPLICATION_STARTS.has(`Runtime.${specifier.imported?.name}`),
            );
            if (started !== undefined) {
              report(started);
            }
          },
        }),
      },
    ],
    message:
      "Runtime.makeApplication と Runtime.run は app/start-application.ts の startApplication だけが呼ぶ (resources の渡し忘れを型で止めるため)",
  },
  {
    name: "spa-transport-failure-only-in-contract-failure",
    within: ["web/src/**"],
    allowedIn: ["web/src/shared/spa-contract-failure.ts"],
    matchers: [
      {
        kind: "custom",
        visitors: (report) => {
          const isSettledElsewhere = (tag: string | undefined) =>
            tag === undefined || tag === "HttpClientError" || tag === "SchemaError";
          const tagsOf: Readonly<
            Record<string, (first: AstNode | undefined) => (string | undefined)[]>
          > = {
            catchTags: (table) =>
              table?.type === "ObjectExpression"
                ? (table.properties ?? []).map(propertyKeyNameOf)
                : [undefined],
            catchTag: (tags) =>
              (tags?.type === "ArrayExpression" ? (tags.elements ?? []) : [tags]).map(stringOf),
            catchReason: (tag) => [stringOf(tag)],
            catchReasons: (tag) => [stringOf(tag)],
          };
          return {
            CallExpression: (node) => {
              const tags = tagsOf[calleeNameOf(node.callee) ?? ""]?.(node.arguments?.[0]);
              if (tags?.some(isSettledElsewhere) === true) {
                report(node);
              }
            },
          };
        },
      },
    ],
    message:
      "通信と応答の decode の失敗 (HttpClientError、SchemaError) を受けるのは web/src/shared/spa-contract-failure.ts の messageOnFailure だけ。Command は、区別する失敗の一覧を contractFailure に 1 回書き、想定外に倒す失敗と Message を作る関数を添えて messageOnFailure に渡す (通信の失敗の扱いを 1 か所にする。#580)。ほかの失敗を catchTag・catchTags・catchReason で受ける時は、tag をその場の文字列で書く (変数や helper が作った表は、通信の失敗を受けていないと確かめられない)",
  },
  {
    name: "no-fetch-in-web",
    within: ["web/src/**"],
    matchers: [{ kind: "identifier", names: ["fetch"], callOnly: true }],
    message:
      "web は fetch を書かない。SPA の API は shared/spa-http-client.ts の SpaHttpClient で呼ぶ",
  },
  {
    name: "spa-http-client-only-in-foldkit-files",
    within: ["web/src/**"],
    allowedIn: WEB_SRC_ENTRY_PATHS,
    matchers: [
      {
        kind: "custom",
        visitors: (report) => ({
          Program: (program) => {
            if (!importsFrom(program, isScreenFrameworkSource)) {
              (program.body ?? [])
                .filter(isSpaHttpClientValueImport)
                .forEach((node) => report(node));
            }
          },
        }),
      },
    ],
    message: `SpaHttpClient を使うのは ${SCREEN_FRAMEWORK_FILE} (Command の中) と application の起動 (${WEB_SRC_ENTRY_PATHS.join("・")}) だけ`,
  },
  {
    name: "no-effect-http-value-import-in-web",
    within: ["web/src/**"],
    allowedIn: ["web/src/shared/spa-http-client.ts", "web/src/shared/spa-contract-failure.ts"],
    matchers: [{ kind: "valueImport", source: /^effect\/http$/ }],
    message:
      "web は effect/http を値で import しない。通信は SpaHttpClient の Command で書く。例外は、client を組む shared/spa-http-client.ts と、時間切れを判定する shared/spa-contract-failure.ts だけ",
  },
  {
    name: "spa-response-limit-only-in-spa-http-client",
    within: ["web/src/**"],
    allowedIn: ["web/src/shared/spa-http-client.ts"],
    matchers: [{ kind: "member", paths: ["HttpClient.timeout"] }],
    message:
      "SPA の API の要求の待つ上限は shared/spa-http-client.ts だけが付ける (要求ごとに付けると、付け忘れた画面が読み込み中のまま残る)",
  },
  {
    name: "timeout-wording-only-in-failure-message",
    within: ["web/src/**"],
    allowedIn: ["web/src/shared/failure-message.ts"],
    matchers: [{ kind: "literal", pattern: /時間切れ/ }],
    message:
      "時間切れの文言は shared/failure-message.ts だけが書く。画面は transportOutcomeTexts・unavailableText・staleNoticeOf で失敗の種類から選ぶ (画面ごとに書くと言い回しが割れる)",
  },
  {
    name: "timed-out-text-only-in-failure-message",
    within: ["web/src/**"],
    allowedIn: ["web/src/shared/failure-message.ts"],
    matchers: [
      {
        kind: "custom",
        visitors: (report) => ({
          Property: (node) => {
            if (
              node.parent?.type === "ObjectExpression" &&
              (node.key?.name === "TimedOut" || node.key?.value === "TimedOut")
            ) {
              report(node);
            }
          },
        }),
      },
    ],
    message:
      "失敗の文言の表に TimedOut の文言を書くのは shared/failure-message.ts だけ。画面は transportOutcomeTexts を表に spread する (画面ごとに書くと、時間切れの言い回しが「時間切れ」の語を避けて割れる)",
  },
  {
    name: "response-timeout-check-only-in-spa-contract-failure",
    within: ["web/src/**"],
    allowedIn: ["web/src/shared/spa-contract-failure.ts"],
    matchers: [{ kind: "identifier", names: ["isTimeoutError"] }],
    message:
      "時間切れの判定は shared/spa-contract-failure.ts だけが書く。画面は失敗の TimedOut で分ける",
  },
  {
    name: "auth-client-list-only-in-auth-client-read",
    within: ["web/src/**"],
    allowedIn: ["web/src/account/auth-client-read.ts"],
    matchers: [{ kind: "member", paths: [".listSessions", ".listAccounts"] }],
    message:
      "better-auth の一覧の読み出しは account/auth-client-read.ts だけが書く (失敗の応答を失敗にする読み手を 1 つにする)",
  },
  {
    name: "passkey-list-only-in-passkey-settings",
    within: ["web/src/**"],
    allowedIn: [
      "web/src/passkey/foldkit/passkey-settings.ts",
      "web/src/passkey/passkey-settings.ts",
    ],
    matchers: [{ kind: "member", paths: [".passkeys"] }],
    message:
      "パスキーの一覧の応答を読み、登録の操作を出すかを決めるのは passkey/passkey-settings.ts (旧い形は passkey/foldkit/passkey-settings.ts) の loadPasskeyList だけ (画面は返った PasskeyList を match する)",
  },
  {
    name: "passkey-sign-in-only-in-passkey-sign-in",
    within: ["web/src/**"],
    allowedIn: ["web/src/passkey/passkey-sign-in.ts"],
    matchers: [{ kind: "member", paths: [".passkeySignIn"] }],
    message:
      "パスキーのログインの API を呼び、ログインの結果を決めるのは passkey/passkey-sign-in.ts だけ (失敗は理由を区別しない 1 種類にする。画面は返った PasskeySignIn を match する)",
  },
  {
    name: "released-features-only-in-shared",
    within: ["web/src/**"],
    allowedIn: [
      "web/src/shared/foldkit/released-features.ts",
      "web/src/shared/released-features.ts",
    ],
    matchers: [{ kind: "member", paths: [".releasedFeatures.get"] }],
    message:
      "公開中の機能の API を呼ぶのは shared/foldkit/released-features.ts と shared/released-features.ts だけ。root が起動の時に 1 回読み、使う page には viewInputs (Foldkit) か props (effect/ui) で渡す (page ごとに読むと、flag を取り除いた後も読み込みの部品が型エラーにならずに残る)",
  },
  {
    name: "leave-spa-only-in-leave-spa",
    within: ["web/src/**"],
    allowedIn: ["web/src/shared/leave-spa.ts"],
    matchers: [
      {
        kind: "member",
        paths: ["location.replace", "location.assign", "Navigation.load", "Router.Load"],
      },
      {
        kind: "custom",
        visitors: (report) => ({
          AssignmentExpression: (node) => {
            if (node.operator === "=" && endsWithPath(memberPathOf(node.left), "location.href")) {
              report(node);
            }
          },
          ImportDeclaration: (node) => {
            if (stringOf(node.source) === "foldkit/navigation") {
              valueSpecifiersNamed(node, "load").forEach((node) => report(node));
            }
          },
        }),
      },
    ],
    message:
      "SPA を離れる遷移 (window.location・foldkit の load・effect/ui の Router.Load) は shared/leave-spa.ts だけが書く",
  },
  {
    name: "no-ignored-cause-in-web",
    within: ["web/src/**"],
    matchers: [
      {
        kind: "custom",
        visitors: (report) => ({
          Property: (node) => {
            if (
              node.key?.name === "onFailure" &&
              isAstNode(node.value) &&
              isArrowIgnoringArgument(node.value)
            ) {
              report(node);
            }
          },
          CallExpression: (node) => {
            if (
              memberPathOf(node.callee) === "Effect.catch" &&
              isArrowIgnoringArgument(node.arguments?.[0])
            ) {
              report(node);
            }
          },
        }),
      },
    ],
    message: "失敗の cause を捨てない。失敗は Message の失敗に写し、画面が文言を選ぶ",
  },
  {
    name: "no-or-else-succeed",
    within: ["src/**", "web/src/**"],
    matchers: [{ kind: "identifier", names: ["orElseSucceed"] }],
    message:
      "失敗を黙って成功の値に倒さない (orElseSucceed を使わない)。失敗は値で返すか、記録して型に残す",
  },
  {
    name: "sign-out-only-in-sign-out",
    within: ["web/src/**"],
    allowedIn: ["web/src/auth/sign-out.ts"],
    matchers: [{ kind: "member", paths: [".signOut"], callOnly: true }],
    message: "sign-out で better-auth を呼ぶのは auth/sign-out.ts の signOut だけ",
  },
  {
    name: "cause-lookup-only-in-failure-message",
    within: ["web/src/**"],
    allowedIn: ["web/src/shared/failure-message.ts"],
    matchers: [{ kind: "member", paths: ["Cause.findErrorOption"] }],
    message: "Cause.findErrorOption で失敗を取り出すのは shared/failure-message.ts だけ",
  },
  {
    name: "no-tag-comparison-in-web",
    within: SCREEN_PATHS,
    matchers: [
      {
        kind: "custom",
        visitors: (report) => ({
          BinaryExpression: (node) => {
            if (
              COMPARISONS.has(node.operator ?? "") &&
              (isTagMember(node.left) || isTagMember(node.right))
            ) {
              report(node);
            }
          },
          SwitchStatement: (node) => {
            if (isTagMember(node.discriminant)) {
              report(node);
            }
          },
          MemberExpression: (node) => {
            if (memberPathOf(node) === "Predicate.isTagged") {
              report(node);
            }
          },
        }),
      },
    ],
    message:
      "web は _tag を直接比べない。union の guards・match、Schema.is で分ける。Command の失敗は、SPA の API の呼び出しなら shared/spa-contract-failure.ts の messageOnFailure、ほかは Effect.catchTag で分ける",
  },
  {
    name: "client-navigation-uses-own-routes",
    within: ["web/src/**"],
    allowedIn: ["web/src/app/foldkit/document-navigation.ts"],
    matchers: [
      {
        kind: "custom",
        visitors: (report) => {
          let ownRoutes: ReadonlySet<string> = new Set();
          return {
            Program: (node) => {
              ownRoutes = ownRouteNamesOf(node);
            },
            CallExpression: (node) => {
              if (
                CLIENT_NAVIGATIONS.has(calleeNameOf(node.callee) ?? "") &&
                !isOwnRouteCall(hrefOf(node), ownRoutes)
              ) {
                report(node);
              }
            },
          };
        },
      },
    ],
    message:
      "client 側の遷移 (PushUrl・pushUrl・replaceUrl) には、同じ application の ./route の router が作る path だけを渡す。他方の application へは ReplaceDocument か LoadDocument で document を読み直す (ADR-0002、ADR-0023)",
  },
  {
    name: "no-inner-html-in-web",
    within: SCREEN_PATHS,
    includesTestFiles: true,
    matchers: [
      { kind: "member", paths: [".InnerHTML"] },
      {
        kind: "custom",
        visitors: (report) => ({
          Property: (node) => {
            if (node.parent?.type === "ObjectPattern" && node.key?.name === "InnerHTML") {
              report(node);
            }
          },
        }),
      },
    ],
    message:
      "web の画面は生の HTML を挿入しない (h.InnerHTML を使わない)。文字列は text の子として描く",
  },
  {
    name: "app-env-only-in-sentry-options",
    within: ["src/**"],
    allowedIn: ["src/sentry-options.ts"],
    matchers: [{ kind: "identifier", names: ["APP_ENV"] }],
    message:
      "本番の code は自分が本番かどうかを知らない。src で APP_ENV を読むのは Sentry の環境名を決める src/sentry-options.ts だけ (ADR-0021)",
  },
  {
    name: "no-build-mode-in-web",
    within: ["web/src/**"],
    matchers: [
      {
        kind: "member",
        paths: ["import.meta.env.MODE", "import.meta.env.PROD", "import.meta.env.DEV"],
      },
    ],
    message:
      "本番の code は自分が本番かどうかを知らない。web/src は vite の build の mode を読まない (ADR-0021)",
  },
  {
    name: "run-in-transaction-only-in-transaction",
    within: ["src/**"],
    allowedIn: ["src/transaction.ts"],
    matchers: [{ kind: "identifier", names: ["runInTransaction"] }],
    message:
      "transaction は Transaction.run で取る。runInTransaction を直接使うのは src/transaction.ts だけ (ADR-0012)",
  },
  {
    name: "spa-api-path-only-in-contract",
    within: ["src/**"],
    allowedIn: ["src/**/*-contract.ts"],
    matchers: [
      {
        kind: "custom",
        visitors: (report) => {
          const check = (node: AstNode) => {
            const text = stringOf(node);
            if (
              text !== undefined &&
              /^\/api\/(?!auth(\/|$))/.test(text) &&
              !(text === "/api/*" && isFirstArgumentOf(node, "use"))
            ) {
              report(node);
            }
          };
          return { Literal: check, TemplateLiteral: check };
        },
      },
    ],
    message:
      "SPA の API (/api/auth 以外の /api/*) は Hono に直接登録せず、契約 (*-contract.ts) を handlers/*-http-api.ts で実装して mountSpaApi で載せる",
  },
  {
    name: "no-raw-http-response-in-handlers",
    within: ["src/handlers/**"],
    matchers: [
      {
        kind: "member",
        paths: [
          "HttpServerResponse.json",
          "HttpServerResponse.text",
          "HttpServerResponse.empty",
          "HttpServerResponse.raw",
          "HttpServerResponse.unsafeJson",
          "HttpServerResponse.html",
          "HttpServerResponse.stream",
        ],
      },
    ],
    message:
      "HttpApi の handler は HttpServerResponse を直接組まない (契約の応答の型を素通りしない)",
  },
  {
    name: "port-import-only-in-reading-transport",
    within: ["src/handlers/**"],
    allowedIn: ["src/handlers/spa-http-api.ts", "src/handlers/auth-entry-redirect.ts"],
    matchers: [{ kind: "valueImport", source: /\/ports$/ }],
    message:
      "Transport は repository の port を値で import せず、guard の値を use-case か読み出しの関数に渡す (repository へ直接 write しない)。許した file は port を読み出しにだけ使う",
  },
  {
    name: "no-policy-or-transaction-in-transport",
    within: ["src/handlers/**"],
    matchers: [{ kind: "valueImport", source: /(^|\/)(policy|transaction)$/ }],
    message:
      "Transport (handlers/) は policy 述語と transaction を持たない。認可は Guard、transaction は Use-case が受け持つ (ADR-0012)",
  },
  {
    name: "no-audit-in-transport",
    within: ["src/handlers/**"],
    matchers: [{ kind: "valueImport", source: /(^|\/)audit\/(append|ports)$/ }],
    message:
      "Transport (handlers/) は audit event を記帳しない。記帳は操作の成立を知る use-case が受け持ち、handler は要求の header を渡すだけ (ADR-0012)",
  },
  {
    name: "no-effect-in-db",
    within: ["db/**"],
    includesTestFiles: true,
    matchers: [{ kind: "literal", pattern: /^effect(\/.*)?$/ }],
    message:
      "db/ は effect を import しない (Repository の境界。Effect の面は src の ports が持つ。ADR-0017)",
  },
  {
    name: "repository-import-only-in-wiring",
    within: ["src/**"],
    allowedIn: ["src/**/wiring.ts", "src/id-generator.ts", "src/transaction.ts", "src/auth.ts"],
    matchers: [{ kind: "importTarget", target: /^db\/(repositories|transaction)(\/|\.|$)/ }],
    message:
      "Use-case は Repository を ports 経由で使う。db/repositories と db/transaction を値で import するのは wiring.ts・id-generator.ts・transaction.ts・auth.ts だけ",
  },
  {
    name: "passkey-provider-only-for-display",
    within: ["src/**", "web/src/**", "management/**"],
    allowedIn: ["src/passkey/list-passkeys.ts", "src/passkey/notify-passkey-change.ts"],
    matchers: [
      {
        kind: "importTarget",
        target: /^src\/passkey\/passkey-providers(\.ts)?$/,
        includesTypeImports: true,
      },
    ],
    message:
      "パスキーの提供元の表 (src/passkey/passkey-providers) を import するのは一覧の use case (src/passkey/list-passkeys.ts) と通知 (src/passkey/notify-passkey-change.ts) だけ。提供元は一覧と通知メールの表示に使い、登録やログインの許可と拒否の判定に使わない (aaguid は attestation の無い登録では偽れる)",
  },
  {
    name: "no-promise-all",
    within: ["src/**"],
    matchers: [{ kind: "member", paths: ["Promise.all"], callOnly: true }],
    message: "Promise.all を直接呼ばない (Effect.all にそろえる)",
  },
  {
    name: "run-background-only-in-background",
    within: ["src/**"],
    allowedIn: ["src/background.ts"],
    matchers: [
      { kind: "identifier", names: ["runBackground"], callOnly: true },
      { kind: "member", paths: ["Effect.forkDetach"] },
    ],
    message:
      "fire-and-forget は Background.run で書く。runBackground を呼び、fiber を切り離す (Effect.forkDetach) のは src/background.ts だけ",
  },
  {
    name: "sentry-capture-only-in-sentry-facade",
    within: ["src/**"],
    allowedIn: ["src/sentry.ts", "src/handlers/client-facing-error.ts"],
    matchers: [
      {
        kind: "member",
        paths: ["Sentry.captureException", "Sentry.captureMessage"],
        callOnly: true,
      },
    ],
    message:
      "Sentry の facade を直接呼ぶのは src/sentry.ts と settleCause (client-facing-error.ts) だけ。ほかは SentryService を使う",
  },
  {
    name: "security-notification-only-in-notifiers",
    within: ["src/**"],
    allowedIn: ["src/mfa/notification-adapter.ts", "src/passkey/notify-passkey-change.ts"],
    matchers: [
      {
        kind: "member",
        paths: [".sendMfaEnabled", ".sendMfaDisabled", ".sendPasskeyChanged"],
        callOnly: true,
      },
    ],
    message:
      "MFA とパスキーの通知メールを送るのは src/mfa/notification-adapter.ts と src/passkey/notify-passkey-change.ts だけ (要求の応答は notifyInBackground で送信を待たず、送れなかった時は Sentry に残す)",
  },
  {
    name: "audit-append-only-in-append",
    within: ["src/**"],
    allowedIn: ["src/audit/append.ts"],
    matchers: [{ kind: "member", paths: [".appendAuditLog", ".appendAuditLogs"], callOnly: true }],
    message: "audit log を書き込むのは src/audit/append.ts の 2 つの入口だけ",
  },
  {
    name: "no-effect-ignore",
    within: ["src/**"],
    matchers: [{ kind: "member", paths: ["Effect.ignore"] }],
    message:
      "失敗を黙って捨てない (Effect.ignore を使わない)。値に倒すなら captureCauseAs で記録する",
  },
  {
    name: "log-error-only-in-email-client",
    within: ["src/**"],
    allowedIn: ["src/email/client.ts"],
    matchers: [{ kind: "member", paths: ["Effect.logError"] }],
    message: "logError だけで失敗を握らない。Effect.logError を使うのは src/email/client.ts だけ",
  },
  {
    name: "capture-cause-only-in-listed-files",
    within: ["src/**"],
    allowedIn: [
      "src/account/delete-sessions.ts",
      "src/audit/append.ts",
      "src/auth-plugins/mfa-challenge.ts",
      "src/auth-plugins/sign-in-observer.ts",
      "src/background.ts",
      "src/invitation/create.ts",
      "src/email/notify-in-background.ts",
      "src/membership/guard/core.ts",
      "src/mfa/disable-attempt-budget.ts",
      "src/mfa/totp/login-challenge.ts",
      "src/sentry.ts",
      "src/session-check.ts",
    ],
    matchers: [{ kind: "identifier", names: ["captureCause"], callOnly: true }],
    message:
      "captureCause を直接呼ぶのは fail-closed か void の経路の決まった file だけ。値に倒す経路は captureCauseAs を使う",
  },
  {
    name: "increment-rate-window-only-in-attempt-budget",
    within: ["src/**"],
    allowedIn: ["src/attempt-budget.ts", "src/ttl-store-service.ts", "src/ttl-store.ts"],
    matchers: [{ kind: "identifier", names: ["incrementRateWindow"] }],
    message:
      "試行枠の計数 (incrementRateWindow) を呼ぶのは attempt-budget だけ (fail-open / fail-closed の宣言を迂回させない)",
  },
  {
    name: "membership-write-only-in-apply-change",
    within: ["src/**"],
    allowedIn: ["src/membership/apply-change.ts"],
    matchers: [
      {
        kind: "member",
        paths: [
          ".insertMembership",
          ".updateMembershipRole",
          ".deleteMembership",
          ".removeMembershipsOfCompany",
        ],
        callOnly: true,
      },
    ],
    message: "membership 行の増減と role の変更は src/membership/apply-change.ts だけが呼ぶ",
  },
  {
    name: "invitation-status-only-in-invitation-policy",
    within: ["src/**", "web/src/**", "management/**"],
    allowedIn: ["src/invitation/policy.ts"],
    matchers: [{ kind: "literal", pattern: /^(PENDING|ACCEPTED|REVOKED)$/ }],
    message:
      "招待の状態 (PENDING・ACCEPTED・REVOKED) の文字列を書くのは src/invitation/policy.ts だけ (「受諾できる」の判定を isAcceptableAt に集める。SQL 側の acceptableAt との向きは policy.test.ts が揃える)",
  },
  {
    name: "invitation-token-key-only-in-sign-in-params-and-accept-path",
    within: ["src/**", "web/src/**"],
    allowedIn: ["src/sign-in-params.ts", "src/invitation/accept-path.ts"],
    matchers: [{ kind: "literal", pattern: /invitation_token/ }],
    message:
      "招待の token を query から読むのは src/sign-in-params.ts と src/invitation/accept-path.ts だけ。通常のログインの値は SignInPurpose で絞り、メールの callback からは invitationTokenOf で読む",
  },
  {
    name: "company-join-only-with-active-company",
    within: ["db/repositories/**"],
    matchers: [{ kind: "custom", visitors: reportCompanyJoinWithoutActiveCompany }],
    message:
      "membership から company を結ぶ時は、ON 条件に db/active-company.ts の activeCompanyOfMembership を渡す (使える事業所への所属の絞り込みを 1 つの定義にする。ADR-0010 の二重の安全弁)",
  },
  {
    name: "company-activation-status-only-in-active-company",
    within: ["src/**", "db/**", "web/src/**", "management/**", "testing/**"],
    allowedIn: ["db/schema.ts", "db/enums.ts", "db/active-company.ts", "src/company/policy.ts"],
    matchers: [
      { kind: "literal", pattern: /^(ACTIVE|DELETED)$/ },
      { kind: "literal", pattern: /activation_status/ },
    ],
    message:
      "事業所の状態 (ACTIVE・DELETED・activation_status) の文字列を書くのは db/active-company.ts (SQL) と src/company/policy.ts (TypeScript) だけ (使える事業所への所属の判定を 1 つの定義にする。2 つの向きは policy.test.ts が揃える)",
  },
  {
    name: "last-used-company-write-only-in-current-company",
    within: ["src/**"],
    allowedIn: ["src/membership/current-company.ts"],
    matchers: [
      {
        kind: "member",
        paths: [".updateUserLastUsedCompany", ".reassignLastUsedCompanyAfterLeaving"],
        callOnly: true,
      },
    ],
    message: "現在の事業所の書き込みは src/membership/current-company.ts だけが呼ぶ",
  },
  {
    name: "last-used-company-column-only-in-listed-files",
    within: ["src/**", "testing/**", "management/**"],
    allowedIn: [
      "src/membership/current-company.ts",
      "src/membership/guard/core.ts",
      "src/account/actor-contract.ts",
      "src/feature-flags.ts",
      "src/auth.ts",
      "testing/chosen-account.ts",
      "testing/create-signed-in-user.ts",
    ],
    matchers: [{ kind: "identifier", names: ["lastUsedCompanyId"] }],
    message:
      "user 行の lastUsedCompanyId を読めるのは、現在の事業所の書き込みと Actor を作る file だけ。現在の事業所と role は currentCompanyMembersOf の current の組で受け取る (組が無い所属の無い事業所を、事業所として返さないため)",
  },
  {
    name: "settle-cause-only-in-adapters",
    within: ["src/**"],
    allowedIn: [
      "src/handlers/client-facing-error.ts",
      "src/handlers/reporter-http-api.ts",
      "src/handlers/run-route.ts",
      "src/auth.ts",
      "src/app.ts",
    ],
    matchers: [{ kind: "identifier", names: ["settleCause", "captureThrown"], callOnly: true }],
    message:
      "failure と defect を client-facing の応答と Sentry への報告に分けるのは adapter (run-route)、HttpApi の reporter (reporter-http-api.ts)、better-auth の結線 (auth.ts・app.ts) だけ",
  },
  {
    name: "error-reporter-only-in-reporter-http-api",
    within: ["src/**"],
    allowedIn: ["src/handlers/reporter-http-api.ts"],
    matchers: [{ kind: "identifier", names: ["ErrorReporter"] }],
    message:
      "HttpApi の handler は Sentry への報告を httpApiErrorReporterLayer (reporter-http-api.ts) で登録する。ErrorReporter を直に使うと、元の失敗を Error に作り直す reporter (ErrorReporter.make) や、Sentry に送らない reporter を登録できてしまう",
  },
  {
    name: "to-web-handler-only-in-web-handler-http-api",
    within: ["src/**", "testing/**"],
    allowedIn: ["src/handlers/web-handler-http-api.ts"],
    matchers: [
      { kind: "member", paths: WEB_HANDLER_BUILDERS.map((name) => `.${name}`) },
      { kind: "identifier", names: WEB_HANDLER_BUILDERS },
    ],
    message:
      "HttpApi の契約を web handler にするのは httpApiResponder (web-handler-http-api.ts) だけ。HttpRouter と HttpEffect の toWebHandler の仲間を直に呼ぶと、request ごとの services、Sentry への報告、Layer を当てる順番が handler ごとに分かれる",
  },
  {
    name: "parse-client-facing-error-only-in-client-facing-error",
    within: ["src/**"],
    allowedIn: ["src/handlers/client-facing-error.ts"],
    matchers: [{ kind: "identifier", names: ["parseClientFacingError"] }],
    message:
      "失敗が client-facing かを判定するのは settleCause (client-facing-error.ts) だけ。parseClientFacingError を直に呼ぶと、client に返す失敗と Sentry に送る失敗の分け方が呼び出し元ごとに分かれる",
  },
  {
    name: "auth-api-layer-only-in-run-route",
    within: ["src/**"],
    allowedIn: ["src/handlers/run-route.ts"],
    matchers: [
      { kind: "identifier", names: ["authApiLayer"] },
      { kind: "literal", pattern: /^authApiLayer$/ },
    ],
    message:
      "route の AuthApi を差し替える authApiLayer は test だけが設定する (本番の code は run-route.ts が読むだけ)",
  },
  {
    name: "auth-module-import-only-in-entry-files",
    within: ["src/**"],
    allowedIn: ["src/app.ts", "src/auth-wiring.ts", "src/boot.ts"],
    matchers: [{ kind: "valueImport", source: /^(@\/src\/|(\.\.?\/)+)auth$/ }],
    message:
      "auth module を値で import するのは app.ts・auth-wiring.ts と、initAuth を呼ぶ boot.ts だけ。Effect からの入口は AuthApi",
  },
  {
    name: "auth-instance-import-only-in-app-and-auth-wiring",
    within: ["src/**"],
    allowedIn: ["src/app.ts", "src/auth-wiring.ts"],
    matchers: [
      {
        kind: "custom",
        visitors: (report) => ({
          ImportDeclaration: (node) => {
            if (/^(\.\.?\/)+auth$/.test(stringOf(node.source) ?? "")) {
              valueSpecifiersNamed(node, "auth").forEach((node) => report(node));
            }
          },
        }),
      },
    ],
    message:
      "better-auth の auth instance を値で import するのは app.ts と auth-wiring.ts だけ (Effect からの入口は AuthApi)",
  },
  {
    name: "init-runtime-only-in-boot",
    within: ["src/**", "management/**"],
    allowedIn: ["src/auth.ts", "src/boot.ts", "src/runtime.ts"],
    matchers: [{ kind: "identifier", names: ["initRuntime", "initAuth"], callOnly: true }],
    message:
      "initRuntime と initAuth を呼ぶのは boot.ts だけ (runtime と better-auth に同じ TTL store を渡す)",
  },
  {
    name: "issue-session-only-in-establish-sign-in",
    within: ["src/**"],
    allowedIn: ["src/auth-service.ts", "src/auth-wiring.ts", "src/establish-sign-in.ts"],
    matchers: [
      { kind: "identifier", names: ["issueSession"] },
      { kind: "literal", pattern: /^issueSession$/ },
    ],
    message:
      "資格情報を確かめずに session を発行する AuthApi.issueSession を呼ぶのは、ログインの成立の手順 establish-sign-in.ts だけ (session の発行、ログインの記帳、redirect_url の検査を 1 つにまとめる)",
  },
  {
    name: "establish-sign-in-only-after-credential-check",
    within: PRODUCTION_ROOTS,
    allowedIn: ["src/mfa/totp/complete-login-challenge.ts", "src/passkey/sign-in-with-passkey.ts"],
    matchers: [{ kind: "importTarget", target: /^src\/establish-sign-in(\.ts)?$/ }],
    message:
      "ログインの成立の手順 (establish-sign-in.ts) は資格情報を確かめずに session を発行するので、import するのは資格情報の検証を終えた complete-login-challenge.ts と sign-in-with-passkey.ts だけ",
  },
  {
    name: "simplewebauthn-import-only-in-webauthn",
    within: ["**"],
    allowedIn: ["src/passkey/webauthn.ts"],
    includesTestFiles: true,
    matchers: [{ kind: "importTarget", target: /^@simplewebauthn\//, includesTypeImports: true }],
    message:
      "@simplewebauthn/* を import するのは検証の入口 src/passkey/webauthn.ts だけ (生体か PIN の確認の必須、期待する origin、RP ID、失敗の写し方をこの file が固定する。画面は library を使わず browser の WebAuthn の API を直接呼ぶ。ADR-0029)",
  },
  {
    name: "webauthn-call-only-in-passkey-webauthn",
    within: SCREEN_PATHS,
    allowedIn: ["web/src/passkey/webauthn.ts"],
    matchers: [
      { kind: "identifier", names: ["PublicKeyCredential"] },
      { kind: "literal", pattern: /^PublicKeyCredential$/ },
      { kind: "member", paths: ["navigator.credentials"] },
    ],
    message:
      "browser の WebAuthn の API (PublicKeyCredential、navigator.credentials) を呼ぶのは web/src/passkey/webauthn.ts だけ (対応の判定、取り消しと失敗の区別、応答の decode をこの file が固定する。ADR-0029)",
  },
  {
    name: "no-webauthn-package-in-web",
    within: ["web/**"],
    includesTestFiles: true,
    matchers: [
      {
        kind: "importTarget",
        target: /^(?!(?:web|src|db|e2e|management|packages|testing)\/|\.).*(?:webauthn|passkey)/i,
        includesTypeImports: true,
      },
      { kind: "identifier", names: ["passkeyClient"] },
    ],
    message:
      "画面は WebAuthn の library も polyfill も import しない。browser の WebAuthn の API を web/src/passkey/webauthn.ts から直接呼び、JSON の補助の API を持たない browser は非対応にする (ADR-0029、#490)",
  },
  {
    name: "get-session-only-in-session-check",
    within: ["src/**"],
    allowedIn: ["src/auth-wiring.ts", "src/session-check.ts"],
    matchers: [{ kind: "member", paths: [".getSession"] }],
    message:
      "有効な session の判定 (AuthApi.getSession) を呼ぶのは session-check.ts だけ (入口・SPA の guard・consumer の API が同じ判定を使う)",
  },
  {
    name: "stale-session-only-in-session-check",
    within: ["src/**"],
    allowedIn: ["src/auth-wiring.ts", "src/session-check.ts"],
    matchers: [
      { kind: "member", paths: [".signOut"], callOnly: true },
      { kind: "member", paths: ["user.revision"] },
    ],
    message:
      "session の user の revision を比べて古い session を終える (AuthApi.signOut) のは session-check.ts の verifiedUserOf だけ",
  },
  {
    name: "api-error-shape-only-in-auth-wiring",
    within: ["src/**"],
    allowedIn: ["src/auth-wiring.ts"],
    matchers: [
      { kind: "member", paths: ["cause.body", "body.code"] },
      { kind: "identifier", names: ["UNAUTHORIZED"] },
      { kind: "literal", pattern: /UNAUTHORIZED/ },
    ],
    message:
      "better-auth の APIError の形 (body.code・UNAUTHORIZED) を読むのは auth-wiring.ts だけ",
  },
  {
    name: "db-import-in-src-tests-only-in-test-db",
    within: ["src/**/__tests__/**"],
    allowedIn: ["src/__tests__/test-db.ts"],
    includesTestFiles: true,
    matchers: [{ kind: "importTarget", target: /^db\// }],
    message:
      "src の test の DB 接触は TestDb の面 (src/__tests__/test-db.ts) に閉じる。db/ を値で import しない (型の import は可)",
  },
  {
    name: "db-import-in-e2e-only-db-testing",
    within: ["e2e/**"],
    matchers: [{ kind: "importTarget", target: /^db\/(?!testing\/)/ }],
    message:
      "e2e が値で import する db/ は db/testing/* だけ (seed・観測・cleanup の実体は db/ が持つ。spec の process に pg の Pool を開くと閉じる手段が無く、runner が止まらない)",
  },
  {
    name: "scripts-import-only-node-builtins",
    within: ["scripts/**"],
    matchers: [
      { kind: "importTarget", target: /^(?!node:|scripts\/)/, includesTypeImports: true },
      { kind: "valueImport", source: /^(?!node:|\.)/, includesTypeImports: true },
      { kind: "identifier", names: ["createRequire"] },
      { kind: "member", paths: ["import.meta.require"] },
    ],
    message:
      "scripts/ の検査は依存を install する前に走り、検査の対象の package に結果を書き換えさせないため、node: の組み込みの module と、同じ規則に従う scripts/ の中の file (./) だけを import する (ADR-0009 §H)",
  },
  {
    name: "no-failing-layer-constructor-in-src",
    within: ["src/**"],
    allowedMatches: {
      "src/handlers/spa-http-api.ts": ["effect(Authenticated)", "effect(Reauthenticated)"],
      "src/handlers/request-http-api.ts": ["effectContext(getRuntime().contextEffect)"],
      "src/feature-flags.ts": ["effect(FeatureGate)", "effect(CompanyFeatureGate)"],
      "src/handlers/attempt-budget-http-api.ts": [
        "effect(ChallengeVerifyBudget)",
        "effect(ChallengeStateBudget)",
        "effect(MfaChangeBudget)",
        "effect(PasskeyChangeBudget)",
        "effect(PasskeySignInBudget)",
      ],
    },
    matchers: [
      {
        kind: "custom",
        visitors: (report, _path, context) => ({
          CallExpression: (node) => {
            const [, constructor] =
              /^Layer\.([a-z][A-Za-z]*)$/.exec(memberPathOf(node.callee)) ?? [];
            if (constructor !== undefined && !NEVER_FAILING_LAYERS.has(constructor)) {
              const [service] = node.arguments ?? [];
              report(
                node,
                `${constructor}(${service === undefined ? "" : context.sourceCode.getText(service)})`,
              );
            }
          },
        }),
      },
    ],
    message:
      "appLayer は構築で失敗しない Layer (Layer.succeed・Layer.mergeAll・Layer.provide) だけで組む。ManagedRuntime は初回の run で Layer を構築するので、失敗し得る Layer は本番の初回の request で落ちる (ADR-0017)",
  },
  {
    name: "no-code-comment",
    within: [
      "src/**",
      "db/**",
      "web/**",
      "e2e/**",
      "management/**",
      "infra/**",
      "testing/**",
      "scripts/**",
      "lint/**",
      "packages/**",
    ],
    allowedIn: ["**/*.d.ts"],
    includesTestFiles: true,
    matchers: [
      {
        kind: "custom",
        visitors: (report, _path, context) => ({
          Program: () => {
            context.sourceCode
              .getAllComments()
              .filter((comment) => !isDirective(comment))
              .forEach((node) => report(node));
          },
        }),
      },
    ],
    message:
      "TS にコメントを書かない。理由は名前・型・test 名へ移す。書けるのは directive (@ts-expect-error・oxlint-disable-next-line・/// <reference・@vite-ignore) だけ。SDK の consumer への説明は README と型の名前に書く",
  },
  {
    name: "no-design-number-in-test-name",
    within: SOURCE_ROOTS.flatMap((root) =>
      ["*.test.ts", "*.test.tsx", "*.e2e.ts"].map((name) => `${root}/**/${name}`),
    ),
    includesTestFiles: true,
    matchers: [
      {
        kind: "custom",
        visitors: (report) => {
          const numberedRows: AstNode[] = [];
          let runsEach = false;
          return {
            CallExpression: (node) => {
              if (!isTestFunction(node.callee)) {
                return;
              }
              runsEach ||= calleeNameOf(node.callee) === "each";
              const name = stringOf(node.arguments?.[0]);
              if (name !== undefined && DESIGN_NUMBER.test(name)) {
                report(node);
              }
            },
            ArrayExpression: (node) => {
              const label = stringOf(node.elements?.[0]);
              if (
                node.parent?.type === "ArrayExpression" &&
                label !== undefined &&
                DESIGN_NUMBER.test(label)
              ) {
                numberedRows.push(node);
              }
            },
            "Program:exit": () => {
              if (runsEach) {
                numberedRows.forEach((node) => report(node));
              }
            },
          };
        },
      },
    ],
    message:
      "test 名は振る舞いの文で書き、repo の外にしか定義の無い番号 (AC-001・#52 など) を書かない。番号から意味を引けないためである。書いてよいのは repo に定義のある QA-MR-* (docs/qa/manual-regression.md) と ADR-NNNN だけ",
  },
  {
    name: "proxy-hops-env-only-in-request-context",
    within: ["src/**"],
    allowedIn: ["src/request-context.ts"],
    matchers: [{ kind: "member", paths: ["process.env.AUTH_TRUSTED_PROXY_HOPS"] }],
    message:
      "AUTH_TRUSTED_PROXY_HOPS を読むのは request-context.ts だけ (boot guard も proxyTrustFromEnv を通る)",
  },
  {
    name: "with-client-ip-only-in-app",
    within: ["src/**", "testing/**"],
    allowedIn: ["src/app.ts", "src/client-ip.ts"],
    matchers: [{ kind: "identifier", names: ["withClientIp"] }],
    message:
      "client の IP の header を置き直すのは buildApp (src/app.ts) だけ。入口は buildApp の resolveClientIp で IP の決め方を渡し、自分で置き直さない",
  },
  {
    name: "test-app-import-only-in-tests",
    within: PRODUCTION_ROOTS,
    matchers: [{ kind: "importTarget", target: /^src\/__tests__\/test-app(\.ts)?$/ }],
    message:
      "src/__tests__/test-app.ts の buildTestApp は、試験が付けた client の IP の header をそのまま信じる。試験の外から import しない",
  },
  {
    name: "no-hand-written-error-body",
    within: ["src/**"],
    matchers: [
      {
        kind: "custom",
        visitors: (report) => ({
          CallExpression: (node) => {
            const [body] = node.arguments ?? [];
            const [first] = body?.type === "ObjectExpression" ? (body.properties ?? []) : [];
            if (
              memberPathOf(node.callee) === "c.json" &&
              (first?.key?.name ?? "").startsWith("error")
            ) {
              report(node);
            }
          },
        }),
      },
    ],
    message:
      "応答の失敗の body (c.json({ error: … })) を手で書かない。失敗の class の httpApiStatus と adapter が応答を作る",
  },
  {
    name: "sentry-sdk-import-only-in-init-files",
    within: ["src/**", "testing/**"],
    allowedIn: ["src/sentry-cloudflare.ts", "src/worker.ts", "testing/sentry-bun.ts"],
    matchers: [{ kind: "valueImport", source: /^@sentry\// }],
    message:
      "Sentry の SDK を import するのは runtime ごとの初期化 file と worker.ts だけ (共通の sentry.ts から import すると Workers の bundle に @sentry/bun が混ざる)",
  },
  {
    name: "listed-mfa-import-only-in-auth-plugins",
    within: ["src/auth-plugins/**"],
    allowedMatches: {
      "src/auth-plugins/mfa-challenge.ts": [
        "../mfa/kill-switch",
        "../mfa/totp/challenge-required",
        "../mfa/totp/login-challenge",
      ],
      "src/auth-plugins/primary-auth.ts": ["../mfa/kill-switch"],
    },
    matchers: [{ kind: "valueImport", source: /(^|\/)mfa\// }],
    message:
      "ログインの経路 (auth-plugins) が import してよい mfa の module は、決まった file の決まった 3 つだけ",
  },
  {
    name: "mfa-kill-switch-env-only-in-kill-switch",
    within: ["src/**", "web/src/**"],
    allowedIn: ["src/mfa/kill-switch.ts"],
    matchers: [
      { kind: "identifier", names: ["MFA_CHALLENGE_ENABLED"] },
      { kind: "literal", pattern: /MFA_CHALLENGE_ENABLED/ },
    ],
    message:
      "MFA の kill switch の env を読むのは kill-switch.ts の mfaChallengeSwitchFromEnv だけ (program は parse した状態を引数で受ける)",
  },
  {
    name: "no-hand-written-cookie-attribute",
    within: ["src/mfa/**", "src/auth-wiring.ts"],
    matchers: [{ kind: "literal", pattern: /Max-Age=|HttpOnly|SameSite=/ }],
    message:
      "session cookie は hono の serialize で組み、属性 (Max-Age・HttpOnly・SameSite) を手で書かない",
  },
  {
    name: "mfa-totp-repo-only-in-listed-files",
    within: ["src/**", "management/**"],
    allowedIn: [
      "src/id-generator.ts",
      "src/mfa/totp/enroll-mfa.ts",
      "src/mfa/totp/ports.ts",
      "src/mfa/totp/wiring.ts",
    ],
    matchers: [{ kind: "literal", pattern: /db\/repositories\/mfa-totp/ }],
    message: "db/repositories/mfa-totp を import する本番の code は決まった file だけ",
  },
  {
    name: "login-cookie-name-only-in-login-challenge",
    within: ["src/**", "web/src/**"],
    allowedIn: ["src/mfa/totp/login-challenge.ts"],
    matchers: [{ kind: "literal", pattern: /mfa_login_challenge/ }],
    message: "MFA チャレンジの cookie の名前の文字列は login-challenge.ts だけが持つ",
  },
  {
    name: "passkey-challenge-keys-only-in-webauthn",
    within: ["src/**", "web/src/**"],
    allowedIn: ["src/ttl-key.ts", "src/passkey/webauthn.ts"],
    matchers: [{ kind: "literal", pattern: /^passkey:(registration|sign-in)-challenge$/ }],
    message:
      "パスキーの challenge の key の接頭辞は検証の入口 src/passkey/webauthn.ts だけが使う (登録の検証は登録用の key だけを、ログインの検証はログイン用の key だけを引く。ログイン用の challenge で登録の TOTP の確認を迂回させない。#483)",
  },
  {
    name: "find-mfa-totp-only-in-listed-files",
    within: ["src/**", "db/**", "management/**"],
    allowedIn: [
      "db/repositories/mfa-totp.ts",
      "src/mfa/totp/activate-mfa.ts",
      "src/mfa/totp/enroll-mfa.ts",
      "src/mfa/totp/verify-code.ts",
      "src/mfa/totp/wiring.ts",
    ],
    matchers: [{ kind: "identifier", names: ["findMfaTotp"] }],
    message: "secret を返す findMfaTotp を使う code は決まった file だけ",
  },
  {
    name: "verified-at-only-in-mfa-policy",
    within: ["src/**", "web/src/**", "management/**"],
    allowedIn: ["src/mfa/policy.ts"],
    matchers: [{ kind: "identifier", names: ["verifiedAt"] }],
    message:
      "MFA の verifiedAt を読む本番の code は src/mfa/policy.ts だけ (登録状態を 3 状態の値に parse する所を 1 つにする。呼び出し側は parseMfaRegistrationState の値を読む)",
  },
  {
    name: "session-issued-at-only-in-reauthentication",
    within: ["src/**", "web/src/**", "management/**"],
    allowedIn: [
      "src/account/actor-contract.ts",
      "src/membership/guard/core.ts",
      "src/account/reauthentication.ts",
    ],
    matchers: [{ kind: "identifier", names: ["issuedAt"] }],
    message:
      "session の発行時刻 (issuedAt) を比べるのは src/account/reauthentication.ts の requireRecentSignIn だけ (再認証の時間窓の判定を 1 つに集める。ADR-0031)。値を作るのは requireActor だけ",
  },
  {
    name: "within-session-attempt-budget-only-from-session-budget",
    within: ["src/**"],
    allowedIn: [
      "src/account/reauthentication-contract.ts",
      "src/mfa/mfa-contract.ts",
      "src/passkey/passkey-contract.ts",
      "src/handlers/attempt-budget-http-api.ts",
    ],
    matchers: [{ kind: "identifier", names: ["WithinSessionAttemptBudget"] }],
    message:
      "WithinSessionAttemptBudget (session ごとの試行枠を数えた後だという印) を書けるのは、定義と提供を宣言する契約と、試行枠を数えた後に渡す src/handlers/attempt-budget-http-api.ts だけ (再認証による拒否は audit event に残るので、再認証は試行枠を数えた後に評価する。ほかの所が印を渡すと、試行枠を数えずに再認証を求める宣言が型検査を通る)",
  },
  {
    name: "passkey-transports-only-in-passkey-entry",
    within: ["src/**", "db/**", "web/src/**", "management/**"],
    allowedIn: ["db/enums.ts", "db/schema.ts", "src/passkey/webauthn.ts"],
    matchers: [{ kind: "identifier", names: ["PASSKEY_TRANSPORTS"] }],
    message:
      "既知の transports で絞る判定は src/passkey/webauthn.ts の検証の入口だけが持つ (保存の前の判定を 1 か所に集める。DB の CHECK は db/schema.ts)",
  },
  {
    name: "passkey-limit-only-in-passkey-policy",
    within: ["src/**", "db/**", "web/src/**", "management/**"],
    allowedIn: ["db/enums.ts", "db/repositories/passkey.ts", "src/passkey/policy.ts"],
    matchers: [{ kind: "identifier", names: ["PASSKEY_LIMIT"] }],
    message:
      "パスキーの数の上限 (PASSKEY_LIMIT) と比べるのは、保存の文 db/repositories/passkey.ts と述語 src/passkey/policy.ts の isPasskeyLimitReached だけ (server の options と画面は述語を呼ぶ。上限は目安で、同時の登録で超えうるので、比較は「以上」に揃える。#494)",
  },
  {
    name: "flagship-binding-only-in-feature-flags",
    within: ["src/**", "testing/**"],
    allowedIn: ["src/feature-flags.ts"],
    matchers: [
      {
        kind: "identifier",
        names: ["Flagship", "FlagshipEvaluationContext", "FlagshipEvaluationDetails"],
      },
      {
        kind: "member",
        paths: [
          ".getBooleanValue",
          ".getBooleanDetails",
          ".getStringValue",
          ".getStringDetails",
          ".getNumberValue",
          ".getNumberDetails",
          ".getObjectValue",
          ".getObjectDetails",
        ],
      },
      { kind: "literal", pattern: /^FLAGS$/ },
    ],
    message:
      "Flagship の binding に触れるのは src/feature-flags.ts だけ (評価の失敗と flag が無い時を off に倒し、既定の値を常に off で渡す。ほかの file から呼ぶと失敗の扱いが散る。ADR-0030)",
  },
  {
    name: "feature-flags-port-only-in-flag-decisions",
    within: ["src/**"],
    allowedIn: ["src/feature-flags.ts", "src/runtime.ts", "src/boot.ts", "src/worker.ts"],
    matchers: [{ kind: "identifier", names: ["FeatureFlags"] }],
    message:
      "フィーチャーフラグの port で評価するのは src/feature-flags.ts だけ。endpoint は contract の宣言で gate(flag) を付けて守り、画面には公開中の機能の応答で渡す。port を直接呼ぶと、機能の中に判断と wire が散り、flag を取り除く時に型が消す箇所を示さない (ADR-0030)",
  },
  {
    name: "feature-gate-only-through-gate",
    within: ["src/**"],
    allowedIn: ["src/feature-flag-contract.ts", "src/feature-flags.ts"],
    matchers: [{ kind: "identifier", names: ["FeatureGate", "CompanyFeatureGate", "GatedBy"] }],
    message:
      "endpoint を flag で守るのは src/feature-flag-contract.ts の gate(flag) だけ。middleware と、守る flag の名前の annotation を別々に付けると、片方だけの endpoint が要求の時に落ちる (ADR-0030)",
  },
  {
    name: "no-flag-evaluation-outside-mechanism",
    within: [
      "src/**",
      "web/src/**",
      "packages/auth-client/src/**",
      "packages/auth-client-non-production/src/**",
    ],
    allowedIn: [
      "src/feature-flags.ts",
      "src/feature-flag-contract.ts",
      "src/handlers/feature-flag-http-api.ts",
      "src/runtime.ts",
      "src/boot.ts",
      "src/worker.ts",
    ],
    matchers: [
      {
        kind: "importTarget",
        target: /^src\/(feature-flags|feature-flag-registry)(\.ts)?$/,
        includesTypeImports: true,
      },
    ],
    message:
      "機能の code、handler、画面はフィーチャーフラグを評価しない。endpoint は contract の宣言で gate(flag) を付けて守り、画面は公開中の機能の応答に従う。評価して応答にするのは src/handlers/feature-flag-http-api.ts だけ (ADR-0030)",
  },
  {
    name: "no-flag-contract-in-consumer-paths",
    within: [
      "src/handlers/consumer-http-api.ts",
      "src/membership/consumer-session.ts",
      "packages/auth-client/src/**",
      "packages/auth-client-non-production/src/**",
    ],
    matchers: [
      {
        kind: "importTarget",
        target: /^src\/feature-flag-contract(\.ts)?$/,
        includesTypeImports: true,
      },
    ],
    message:
      "consumer の API の handler と auth-client は consumer に届くので、フィーチャーフラグの宣言も公開中の機能も扱わない (ADR-0030 の Decision 2)",
  },
  {
    name: "listed-import-only-in-management",
    within: ["management/**"],
    allowedMatches: {
      "management/disable-user-mfa.ts": ["../src/boot", "../src/mfa/totp/disable-mfa"],
      "management/sweep-abandoned-signups.ts": [
        "../src/account/sweep-abandoned-signups",
        "../src/boot",
      ],
    },
    matchers: [{ kind: "valueImport", source: /^((\.\.\/)+(src|db)\/|@\/|@core\/)/ }],
    message:
      "management/ が import してよい src と db の module は、決まった file の決まったものだけ",
  },
  {
    name: "no-src-import-in-db",
    within: ["db/**"],
    matchers: [{ kind: "literal", pattern: /^(\.\.\/)+src\// }],
    message: "db/ は src/ を import しない (identity DB を分離する時に逆向きの依存を作らない)",
  },
  {
    name: "no-import-in-mfa-policy",
    within: ["src/mfa/policy.ts"],
    matchers: [
      {
        kind: "custom",
        visitors: (report) => ({ ImportDeclaration: report }),
      },
    ],
    message:
      "MFA 登録状態を parse する src/mfa/policy.ts は何も import しない (verified_at を直接比べる第 2 の parse の経路を生やさない)",
  },
  {
    name: "no-hono-in-guard",
    within: [
      "src/membership/guard/**",
      "src/membership/policy.ts",
      "src/invitation/accept.ts",
      "src/invitation/policy.ts",
    ],
    matchers: [{ kind: "literal", pattern: /^hono(\/.*)?$/ }],
    message: "Guard 層は型も値も hono を import しない (Hono に依存しない操作単位の認可)",
  },
  {
    name: "verified-only-in-guard",
    within: PRODUCTION_ROOTS,
    allowedIn: ["src/membership/guard/**"],
    matchers: [
      { kind: "identifier", names: ["verified"], callOnly: true },
      { kind: "typeAssertion", typeName: /^Verified/ },
    ],
    message: "guard を通った印 (Verified) を付けられるのは guard (src/membership/guard/) だけ",
  },
  {
    name: "account-deletion-only-in-delete-account",
    within: ["src/**"],
    allowedIn: ["src/account/delete-account.ts"],
    matchers: [
      {
        kind: "identifier",
        names: ["findCompaniesBlockingUserDeletion", "lockOwnerMembershipsOfUserCompanies"],
      },
      { kind: "identifier", names: ["deleteSessionsOf"], callOnly: true },
      { kind: "member", paths: [".deleteUser"], callOnly: true },
    ],
    message:
      "退会の判定 (sole OWNER の検査と OWNER 行の lock)、user の削除、commit 後の session の削除を呼ぶのは delete-account.ts だけ",
  },
  {
    name: "delete-account-only-in-delete-account-and-orphan",
    within: ["src/**"],
    allowedIn: ["src/account/delete-account.ts", "src/account/orphan.ts"],
    matchers: [{ kind: "identifier", names: ["deleteAccount"], callOnly: true }],
    message: "deleteAccount を呼ぶのは delete-account.ts と orphan.ts だけ",
  },
  {
    name: "no-unordered-owner-lock",
    within: ["db/repositories/membership.ts"],
    matchers: [{ kind: "literal", pattern: /(?<!ORDER BY id )FOR UPDATE/ }],
    message:
      "OWNER 行の lock は全て id 順に取る (ORDER BY id FOR UPDATE。順が違うと deadlock する)",
  },
  {
    name: "no-better-auth-delete-user",
    within: ["src/auth.ts"],
    matchers: [{ kind: "identifier", names: ["deleteUser"] }],
    message:
      "better-auth の退会の endpoint (deleteUser) を有効にしない。退会は delete-account.ts の use-case が行う",
  },
  {
    name: "delete-user-sessions-only-in-delete-sessions",
    within: ["src/**"],
    allowedIn: ["src/account/delete-sessions.ts", "src/auth-wiring.ts"],
    matchers: [{ kind: "member", paths: [".deleteUserSessions"], callOnly: true }],
    message: "deleteUserSessions を呼ぶのは delete-sessions.ts と auth-wiring.ts だけ",
  },
  {
    name: "route-literals-only-in-primary-auth-routes",
    within: ["src/auth-plugins/**"],
    allowedIn: ["src/auth-plugins/primary-auth-routes.ts"],
    matchers: [{ kind: "literal", pattern: /^(github|\/callback\/:id|\/magic-link\/verify)$/ }],
    message:
      "一次認証の route と provider の文字列を比べるのは primary-auth-routes.ts だけ (parser を 1 本に集める)",
  },
  {
    name: "display-text-cast-only-in-sanitize",
    within: ["src/**"],
    allowedIn: ["src/email/sanitize.ts"],
    matchers: [{ kind: "typeAssertion", typeName: /^DisplayText/ }],
    message:
      "メールの表示名は DisplayText を通す。DisplayText への cast は sanitize.ts の toDisplayText だけ",
  },
  {
    name: "unsafe-type-exception-only-in-listed-places",
    within: ["**"],
    includesTestFiles: true,
    allowedMatches: UNSAFE_TYPE_EXCEPTIONS,
    matchers: [unsafeTypeException],
    message:
      "型検査を外す例外 (oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 理由。no-unsafe- で始まる規則はどれも同じ) は、この行の allowedMatches に path と理由を並べた場所にだけ置く。規則の名前の無い directive は書かない。値は型どおりに作り、外から来た値は decode する",
  },
  {
    name: "unknown-record-schema-only-in-config-invariant-helpers",
    within: ["src/**/__tests__/**", "testing/**"],
    allowedIn: ["src/__tests__/config-invariant-helpers.ts"],
    includesTestFiles: true,
    matchers: [unknownRecordSchema],
    message:
      "試験で key を落とさずに受ける schema は src/__tests__/config-invariant-helpers.ts の UnknownRecord (decodeUnknownRecord) を使う。同じ schema を別の名前で作らない",
  },
  {
    name: "fetch-stub-only-in-live-runner",
    within: [
      "src/**/__tests__/**",
      "testing/**",
      "web/**/__tests__/**",
      "packages/**/__tests__/**",
    ],
    allowedIn: [
      "src/__tests__/live-runner.ts",
      "web/src/shared/__tests__/replying-spa-http-client.ts",
    ],
    includesTestFiles: true,
    matchers: [{ kind: "identifier", names: ["preconnect"] }],
    message:
      "fetch の偽物は範囲ごとの fetchStub (src・testing は src/__tests__/live-runner.ts、web は web/src/shared/__tests__/replying-spa-http-client.ts) で作る。preconnect を足して typeof fetch に合わせる書き方を各 file で繰り返さない",
  },
  {
    name: "global-fetch-swap-only-in-shared-fake",
    within: ["web/**/__tests__/**"],
    allowedIn: ["web/src/shared/__tests__/replying-spa-http-client.ts"],
    includesTestFiles: true,
    matchers: [
      {
        kind: "custom",
        visitors: (report) => ({
          AssignmentExpression: (node) => {
            if (memberPathOf(node.left) === "globalThis.fetch") {
              report(node);
            }
          },
        }),
      },
    ],
    message:
      "web の試験が globalThis.fetch を差し替えるのは、shared/__tests__/replying-spa-http-client.ts の answeringFetchWith だけ。Scope が閉じる時に元へ戻すので、戻し忘れて次の試験に漏れない",
  },
  {
    name: "health-ping-only-in-probe",
    within: ["src/**"],
    allowedIn: ["src/health/probe.ts"],
    matchers: [{ kind: "member", paths: [".pingDatabase", ".ping"], callOnly: true }],
    message: "/health の probe (pingDatabase・ping) を呼ぶのは src/health/probe.ts だけ",
  },
  {
    name: "no-catch-in-health-drivers",
    within: ["db/repositories/health.ts", "src/ttl-store.ts"],
    matchers: [
      {
        kind: "custom",
        visitors: (report) => ({
          CatchClause: report,
          Identifier: (node) => {
            if ((node.name ?? "").startsWith("catch")) {
              report(node);
            }
          },
        }),
      },
    ],
    message:
      "health の repository と driver は失敗を握らない (catch を書かない)。失敗は probe が受ける",
  },
  {
    name: "health-route-only-in-health-handler",
    within: ["src/app.ts"],
    matchers: [
      { kind: "literal", pattern: /^\.\/(health\/ports|ttl-store-service)$/ },
      {
        kind: "custom",
        visitors: (report) => ({
          CallExpression: (node) => {
            if (
              memberPathOf(node.callee) === "app.get" &&
              stringOf(node.arguments?.[0]) === "/health"
            ) {
              report(node);
            }
          },
        }),
      },
    ],
    message:
      "app.ts は /health を handlers/health に任せ、route を直接書かず、probe の service (health/ports・ttl-store-service) を触らない",
  },
  {
    name: "no-direct-runtime-in-health-handler",
    within: ["src/handlers/health.ts"],
    matchers: [
      { kind: "member", paths: ["Effect.runPromise"] },
      { kind: "identifier", names: ["getRuntime"], callOnly: true },
    ],
    message: "handlers/health.ts は runRoute で走らせ、runtime を直接呼ばない",
  },
  {
    name: "local-hostname-check-only-in-local-database",
    within: PRODUCTION_ROOTS,
    allowedIn: ["db/testing/local-database.ts"],
    includesTestFiles: true,
    matchers: [
      { kind: "member", paths: ["LOCAL_DATABASE_HOSTNAMES.has"], callOnly: true },
      {
        kind: "custom",
        visitors: (report) => ({
          NewExpression: (node) => {
            if (
              node.callee?.name === "URL" &&
              memberPathOf(withoutAssertion(node.arguments?.[0])) === "process.env.DATABASE_URL"
            ) {
              report(node);
            }
          },
        }),
      },
    ],
    message: "DATABASE_URL の向き先が local かを判定するのは db/testing/local-database.ts だけ",
  },
  {
    name: "create-user-only-in-test-user-use-case",
    within: PRODUCTION_ROOTS,
    allowedIn: ["src/auth-service.ts", "src/auth-wiring.ts", "testing/create-signed-in-user.ts"],
    matchers: [{ kind: "identifier", names: ["createUser"], callOnly: true }],
    message:
      "AuthApi.createUser を呼ぶのは、試験の利用者を作る use-case (testing/create-signed-in-user.ts) だけ (ADR-0020)",
  },
  {
    name: "app-env-only-in-outside-production-check",
    within: ["testing/**"],
    allowedIn: ["testing/serve-only-outside-production.ts"],
    matchers: [
      {
        kind: "custom",
        visitors: (report) => ({
          Identifier: (node) => {
            if (node.name === "APP_ENV" && !isAppEnvPassedToOutsideProductionCheck(node.parent)) {
              report(node);
            }
          },
        }),
      },
    ],
    message:
      "testing/ で APP_ENV を読むのは、判定の file と isOutsideProduction に渡す行だけ (ADR-0021)",
  },
  {
    name: "no-io-resource-import-in-runtime",
    within: ["src/runtime.ts"],
    matchers: [
      { kind: "valueImport", source: /^(@\/db\/client|\.\/ttl-store)$/ },
      { kind: "importTarget", target: PG_TARGET },
    ],
    message:
      "runtime.ts は db/client と ttl-store を値で import しない (Layer に I/O resource を持たせない。ADR-0011)",
  },
  {
    name: "current-company-write-only-in-testing-use-cases",
    within: ["testing/**"],
    allowedIn: ["testing/create-signed-in-user.ts", "testing/set-current-company.ts"],
    matchers: [
      {
        kind: "identifier",
        names: ["applyRemoval", "applyCompanyRemoval", "switchCurrentCompany"],
        callOnly: true,
      },
      { kind: "member", paths: [".updateUserLastUsedCompany"], callOnly: true },
    ],
    message:
      "試験の module で現在の事業所を書き換えるのは、試験の利用者を作る use-case と現在の事業所を切り替える use-case だけ (ADR-0020)",
  },
  {
    name: "membership-only-through-use-cases-in-testing",
    within: ["testing/**"],
    matchers: [
      { kind: "identifier", names: ["applyJoin"], callOnly: true },
      { kind: "member", paths: [".insertMembership"], callOnly: true },
    ],
    message:
      "試験の module は所属を直接書かない。所属は事業所の作成か、その事業所の OWNER の招待と受諾の use-case で作る (既存の事業所に入れる時も別の OWNER を足さず、不変条件の検査を通すため。ADR-0020 の Decision 4)",
  },
  {
    name: "db-import-only-in-db",
    within: ["**"],
    allowedIn: ["db/**"],
    allowedMatches: {
      "src/auth.ts": ["db/client", "db/schema"],
      "src/worker.ts": ["db/client"],
    },
    matchers: [
      { kind: "importTarget", target: DB_ACCESS_TARGET, includesTypeImports: true },
      { kind: "importTarget", target: PG_TARGET },
    ],
    message:
      "DB への接触は db/ に閉じる (identity DB を別 process へ分けるため)。db/ の外は pg・drizzle-orm・db/client・db/schema を import せず、db/repositories を ports 経由で使う。例外は、better-auth の DB adapter を結線する src/auth.ts (db/client・db/schema) と、request ごとの pool を供給する src/worker.ts (db/client。ADR-0011) だけ",
  },
  {
    name: "db-value-import-only-in-db-in-tests",
    within: ["**/__tests__/**"],
    allowedIn: ["db/**"],
    includesTestFiles: true,
    matchers: [
      { kind: "importTarget", target: DB_ACCESS_TARGET },
      { kind: "importTarget", target: PG_TARGET },
    ],
    message:
      "test も pg・drizzle-orm・db/client・db/schema を値で import しない (型の import は可)。seed・観測・cleanup は db/testing/* を通す",
  },
  {
    name: "db-testing-import-only-in-listed-files",
    within: ["**"],
    allowedIn: ["db/**", "testing/**", "src/__tests__/test-db.ts", "e2e/fixtures.ts"],
    includesTestFiles: true,
    matchers: [{ kind: "importTarget", target: /^db\/testing(\/|$)/ }],
    message:
      "db/testing/* (test の seed・観測・cleanup) を値で import するのは、src の test の面 src/__tests__/test-db.ts (ADR-0017)、e2e の seed (e2e/fixtures.ts)、本番以外の entry の testing/** (ADR-0020・ADR-0022) だけ",
  },
  {
    name: "non-production-database-mark-only-in-tests",
    within: ["**"],
    allowedIn: ["**/__tests__/**"],
    matchers: [
      { kind: "importTarget", target: /^db\/testing\/non-production-database-mark(\.ts)?$/ },
    ],
    message:
      "本番以外の DB の印を付け外すのは test だけ。staging の入口が印を付けると、本番の DB に向けた staging が試験の表と行を書く (印の表は、その書き込みを止める守り)",
  },
  {
    name: "local-flag-store-entry-only-from-compose",
    within: ["**"],
    matchers: [{ kind: "importTarget", target: /^testing\/dev-worker(\.ts)?$/ }],
    message:
      "フィーチャーフラグを wrangler の手元の置き場で評価する入口 testing/dev-worker.ts は、開発環境の compose だけが起動する。ほかの file はこの入口を import しない (ADR-0030 の Decision 6)",
  },
  {
    name: "consumer-api-over-http-only-in-consumer-entries",
    within: ["testing/**"],
    allowedIn: ["testing/server.ts", "testing/dev-worker.ts", "testing/consumer-api-over-http.ts"],
    matchers: [
      { kind: "importTarget", target: /^testing\/consumer-api-over-http(\.ts)?$/ },
      { kind: "importTarget", target: /^src\/handlers\/consumer-http-api(\.ts)?$/ },
    ],
    message:
      "consumer の API を HTTP に載せるのは、consumer app が URL で呼ぶ 2 つの入口 (Bun の試験の環境 server.ts、開発環境 dev-worker.ts) だけ。staging に載せると、公開の host から届かないことを staging で確かめられなくなる (ADR-0035)",
  },
  {
    name: "consumer-api-mount-only-for-http-entries",
    within: ["src/**"],
    allowedIn: ["src/handlers/consumer-http-api.ts"],
    matchers: [{ kind: "identifier", names: ["mountConsumerApi"] }],
    message:
      "src の中では、consumer の API を Hono の route に載せない (載せる口は testing/ の本番以外の HTTP の入口だけが使う)。src の公開の route に載せると、インターネットから checkMemberships が呼べる (ADR-0035 の Decision 2)",
  },
  {
    name: "consumer-api-responder-only-in-named-entrypoint",
    within: ["src/**", "testing/**"],
    allowedIn: ["src/handlers/consumer-http-api.ts", "src/worker.ts"],
    matchers: [{ kind: "identifier", names: ["consumerApiResponder"] }],
    message:
      "consumer の API の handler を要求に当てるのは、名前付き entrypoint を作る src/worker.ts だけ。公開の default export で当てると、インターネットから届く (ADR-0035 の Decision 2)",
  },
  {
    name: "worker-entry-checks-no-caller",
    within: [
      "src/worker.ts",
      "testing/worker.ts",
      "testing/dev-worker.ts",
      "testing/staging-worker.ts",
      "testing/non-production-worker.ts",
    ],
    matchers: [
      { kind: "identifier", names: ["props"] },
      { kind: "literal", pattern: /^props$/ },
    ],
    message:
      "Worker の入口は ctx.props で呼び出し元を確かめない。信頼の境界は Cloudflare の account で、名前付き entrypoint に届くこと自体が binding を張った Worker からの呼び出しを示す (ADR-0035 の Decision 3)",
  },
  {
    name: "entry-passes-no-fake-flagship",
    within: ["testing/dev-worker.ts", "testing/server.ts"],
    matchers: [{ kind: "importTarget", target: /^testing\/feature-flags(\.ts)?$/ }],
    message:
      "開発環境の入口 testing/dev-worker.ts と試験用の image の入口 testing/server.ts は Flagship の偽物を渡さない。開発環境は本番と同じ評価の実装で wrangler の手元の置き場を読み、試験用の image は featureFlagsAllOff ですべての flag を未公開にする (ADR-0030 の Decision 6)",
  },
  {
    name: "pg-import-only-in-db-client",
    within: ["db/**"],
    allowedIn: ["db/client.ts"],
    includesTestFiles: true,
    matchers: [{ kind: "importTarget", target: PG_TARGET }],
    message:
      "pg の Pool を作るのは db/client.ts だけ。workerd は別の request で開いた socket を再利用できないので、db は単一のまま、中の Pool を request ごとに差し替える (ADR-0011)",
  },
  {
    name: "tagged-error-only-in-failure",
    within: ["src/**"],
    allowedIn: ["src/failure.ts"],
    matchers: [{ kind: "member", paths: ["Schema.TaggedError"] }],
    message:
      "client に出る失敗の class は src/failure.ts の failure() で作る (status が必須で、表に無い status は型エラーになる)。Schema.TaggedError を直接書かない",
  },
  {
    name: "failure-only-in-failures-and-domain-errors",
    within: ["src/**"],
    allowedIn: ["src/failure.ts", "src/failures.ts", "src/*/errors.ts"],
    matchers: [
      {
        kind: "custom",
        visitors: (report) => ({
          CallExpression: (node) => {
            if (node.callee?.type === "Identifier" && node.callee.name === "failure") {
              report(node);
            }
          },
        }),
      },
    ],
    message:
      "失敗の class の置き場は 2 つ: どの domain にも属さない失敗は src/failures.ts、domain の不変条件が破れた失敗はその domain の errors.ts。ほかの domain は、その errors.ts から import する",
  },
  {
    name: "boundary-error-construction-only-in-errors",
    within: ["src/**"],
    allowedIn: ["src/errors.ts"],
    matchers: [
      {
        kind: "identifier",
        names: ["DbError", "AuthApiError", "TtlStoreError", "EmailError"],
        callOnly: true,
      },
    ],
    message:
      "サードパーティ境界の失敗 (DbError・AuthApiError・TtlStoreError・EmailError) を作るのは src/errors.ts だけ。producer は tryDb・tryAuthApi・tryTtlStore・tryEmail と timeoutAsBoundary を使う",
  },
  {
    name: "effect-run-only-in-listed-files",
    within: ["src/**"],
    allowedIn: [
      "src/handlers/run-route.ts",
      "src/transaction.ts",
      "src/background.ts",
      "src/auth.ts",
      "src/auth-plugins/primary-auth.ts",
      "src/ttl-store-better-auth.ts",
      "src/passkey/webauthn.ts",
    ],
    matchers: [
      {
        kind: "member",
        paths: [
          ".runPromise",
          ".runPromiseExit",
          ".runPromiseWith",
          ".runPromiseExitWith",
          ".runFork",
          ".runForkWith",
          ".runSync",
          ".runSyncExit",
          ".runCallback",
        ],
      },
    ],
    message:
      "Effect を走らせ、failure と defect を応答に変えるのは adapter (runRoute・runMiddleware) だけ。ほかに走らせてよいのは、runtime の外から呼ばれる口 (transaction の callback、切り離した fiber、better-auth の hook、検証の library が呼ぶ challenge の照合) の file だけ。program は Effect を返す",
  },
  {
    name: "clock-and-id-only-in-services",
    within: ["src/**"],
    allowedIn: ["src/kv-store.do.ts", "src/kv-store.memory.ts", "src/id-generator.ts"],
    matchers: [{ kind: "member", paths: ["Date.now", "crypto.randomUUID", "Math.random"] }],
    message:
      "時刻は Clock.currentTimeMillis、ID は IdGenerator から取る (test が Layer で差し替える)。Date.now・crypto.randomUUID・Math.random を書けるのは、Effect の外で動く TTL store の driver と id-generator.ts だけ",
  },
  {
    name: "ttl-store-driver-import-only-in-entry-files",
    within: ["src/**"],
    allowedIn: ["src/worker.ts", "src/boot.ts"],
    matchers: [{ kind: "valueImport", source: /(^|\/)(ttl-store|kv-store\.(do|memory))$/ }],
    message:
      "TTL store は TtlStore の service で使う。driver (ttl-store・kv-store.*) を値で import して結線するのは entry (worker.ts・boot.ts) だけ",
  },
  {
    name: "email-send-only-in-email-wiring",
    within: ["src/**"],
    allowedIn: ["src/email/wiring.ts", "src/email/send-*.ts"],
    matchers: [
      { kind: "valueImport", source: /(^|\/)send-[a-z-]+$/ },
      { kind: "identifier", names: ["renderAndSendEmail"], callOnly: true },
    ],
    message:
      "メールは EmailSender の service で送る。send-* を値で import し、renderAndSendEmail を呼ぶのは email/wiring.ts と email/send-*.ts だけ",
  },
  {
    name: "no-with-headers-in-http-api",
    within: ["src/**"],
    matchers: [{ kind: "member", paths: ["HttpApiSchema.WithHeaders"] }],
    message:
      "HttpApiSchema.WithHeaders は複数の Set-Cookie を 1 本に連結するので使わない。better-auth の Set-Cookie は HttpEffect.appendPreResponseHandler で足す (request-http-api.ts の forwardSetCookies)",
  },
  {
    name: "no-services-or-utils-dir",
    within: ["src/**/services/**", "src/**/utils/**"],
    includesTestFiles: true,
    matchers: [{ kind: "custom", visitors: (report) => ({ Program: (node) => report(node) }) }],
    message:
      "services/ や utils/ のような、無関係な実装の寄せ集めの dir を作らない。変更理由を所有する domain の dir に置き、肥大化したら操作名で下位 dir を作る",
  },
  {
    name: "fixtures-import-only-in-seed",
    within: ["e2e/**"],
    allowedIn: ["e2e/seed.ts"],
    matchers: [{ kind: "valueImport", source: /(^|\/)fixtures$/ }],
    message:
      "e2e の spec は DB を import しない。fixtures.ts を import するのは seed.ts だけで、spec は helpers.ts の reseedFixture (子 process) で行を作り直す。spec の process に pg の Pool を開くと閉じる手段が無く、runner が止まらない",
  },
  {
    name: "page-route-only-in-contract-mock",
    within: ["e2e/**"],
    allowedIn: ["e2e/contract-mock.ts"],
    matchers: [{ kind: "member", paths: ["page.route", "context.route"], callOnly: true }],
    message:
      "SPA の API のモックは contract-mock.ts の routeEndpoint で張る (path と method を契約から取る)。契約の外の応答は routeOutsideContract で張る",
  },
  {
    name: "server-log-only-in-helpers",
    within: ["e2e/**"],
    allowedIn: ["e2e/helpers.ts"],
    matchers: [{ kind: "literal", pattern: /\.server\.log/ }],
    message:
      "送ったメールの URL は helpers.ts の sentLinkAfter で、その操作より後に log に出た行から読む (server の log は spec をまたいで残るので、同じ email の古い行を拾わないため)",
  },
  {
    name: "feature-flag-switch-only-in-helpers",
    within: ["e2e/**"],
    allowedIn: ["e2e/helpers.ts"],
    matchers: [{ kind: "literal", pattern: /\/feature-flags/ }],
    message:
      "フィーチャーフラグは helpers.ts の test の fixture featureFlags の on・off・onlyFor で切り替える (試験 API の body の形を spec ごとに書かず、fixture が test の後に既定へ戻す)",
  },
  {
    name: "login-links-only-in-helpers",
    within: ["e2e/**"],
    allowedIn: ["e2e/helpers.ts"],
    matchers: [{ kind: "literal", pattern: /\/login-links/ }],
    message:
      "ログインは helpers.ts の signInWithMagicLink で行う (e2e 専用の試験 API から URL を取って開く)。ログイン画面から Magic Link を送るのは、その画面を確かめる spec だけ (signInThroughMagicLinkForm)",
  },
  {
    name: "session-age-only-in-helpers",
    within: ["e2e/**"],
    allowedIn: ["e2e/helpers.ts"],
    matchers: [{ kind: "literal", pattern: /\/session-age/ }],
    message:
      "session を古くするのは helpers.ts の agePastReauthenticationWindow で行う (e2e 専用の試験 API の path と body の形を spec ごとに書かない)",
  },
  {
    name: "page-scroll-lock-only-in-helpers",
    within: ["e2e/**"],
    allowedIn: ["e2e/helpers.ts"],
    matchers: [
      { kind: "literal", pattern: /^overflow(?:-?[xy])?$/i },
      { kind: "member", paths: [".overflow", ".overflowX", ".overflowY"] },
    ],
    message:
      "dialog が背景の scroll を止めているかは helpers.ts の expectPageScrollLocked で確かめる。Foldkit の dialog は <html> に、effect/ui の kit は <body> に overflow: hidden を掛けるので、片方だけを見ると、止めたままでも通る",
  },
  {
    name: "declared-failure-only-in-contract-mock",
    within: ["e2e/**"],
    allowedIn: ["e2e/contract-mock.ts"],
    matchers: [{ kind: "identifier", names: ["_tag"] }],
    message:
      "契約で宣言した失敗の応答は contract-mock.ts の declaredFailure で作る (契約を変えると、モックを作る所で throw する)。契約に無い応答 (body の無い 500、遅延、abort) は応答だけを手で書く",
  },
  {
    name: "leave-spa-import-only-in-app",
    within: ["web/src/**"],
    allowedIn: ["web/src/app/**"],
    matchers: [{ kind: "valueImport", source: /(^|\/)leave-spa$/ }],
    message:
      "document を離れるのは application (web/src/app/**) だけ。page は結果を message で返し、application が document を読み直す (退会の成功は、表示中の page に関係なく application が受ける。認証の状態が変わった後は document を読み直す。ADR-0023 Decision 2)",
  },
  {
    name: "account-deleted-message-only-in-owning-page",
    within: ["web/src/**"],
    allowedIn: [
      "web/src/account/foldkit/account-deletion.ts",
      "web/src/account/pages/foldkit/Profile.ts",
      "web/src/company/foldkit/company-deletion.ts",
      "web/src/company/pages/foldkit/CompanySettings.ts",
      "web/src/company/pages/foldkit/Companies.ts",
    ],
    matchers: [
      {
        kind: "member",
        paths: [
          ".SucceededDeleteAccount",
          ".SucceededDeleteLastCompany",
          ".SucceededLeaveLastCompany",
        ],
      },
    ],
    message:
      "本人のアカウントが消えたことを page の message で表さない。effect/ui の Command は、削除の要求を account/own-account-deleted-signal.ts の OwnAccountDeletedSignal の raisedAfter で包み (応答から本人のアカウントが消えたかを返す関数も渡す。ほかのメンバーを外した時の account_deleted は本人のことではない)、application がその知らせを受けて document を離れる (page を離れると message は届かない)。Foldkit の旧い形は、その message を持つ page の述語 (Profile.isAccountDeleted・Companies.isLastCompanyLeft・CompanySettings.isLastCompanyDeleted) で判定する",
  },
  {
    name: "company-change-message-only-in-owning-module",
    within: ["web/src/**"],
    allowedIn: [
      "web/src/company/add-company.ts",
      "web/src/company/company-deletion.ts",
      "web/src/company/foldkit/add-company.ts",
      "web/src/company/foldkit/company-deletion.ts",
      "web/src/company/pages/Companies.ts",
      "web/src/company/pages/CompanySettings.ts",
      "web/src/company/pages/foldkit/Companies.ts",
      "web/src/company/pages/foldkit/CompanySettings.ts",
      "web/src/membership/ownership-transfer.ts",
      "web/src/membership/foldkit/ownership-transfer.ts",
    ],
    matchers: [
      {
        kind: "member",
        paths: [
          ".SucceededAddCompany",
          ".SucceededDeleteCompany",
          ".SucceededLeaveCompany",
          ".SucceededTransferOwnership",
          ".SucceededUpdateCompany",
        ],
      },
    ],
    message:
      "事業所を変えた成功の message は、それを持つ module の外で直接比べない。effect/ui の形は、component が events (AddedCompany・DeletedCompany・TransferredOwnership) で親に知らせ、page が events の UpdatedCompanyState (事業所の削除だけは、一覧へ移るので DeletedCompany) で application に読み直しを頼む (page を離れた後の成功は届かないので、要求を account/company-changed-signal.ts の CompanyChangedSignal の raisedIfPageLeft で包み、application がその知らせを受けて読み直す)。Foldkit の旧い形は、その module の visitOfCompanyChange (Companies・CompanySettings が入れ子の分も返す) で判定する (page を離れた後に届いた成功で、application が事業所の状態を読み直す判定を迂回させない)",
  },
  {
    name: "failure-messages-not-exported",
    within: ["web/src/**"],
    allowedIn: [
      "web/src/shared/failure-message.ts",
      "web/src/mfa/mfa-failure-messages.ts",
      "web/src/passkey/passkey-failure-messages.ts",
    ],
    matchers: [
      {
        kind: "custom",
        visitors: (report, _path, context) => {
          const tables = new Set<string>();
          const namesFailureMessages = (node: AstNode) =>
            /\bFailureMessages\b/.test(context.sourceCode.getText(node));
          return {
            VariableDeclarator: (node) => {
              if (node.id?.name !== undefined && namesFailureMessages(node)) {
                tables.add(node.id.name);
              }
            },
            ExportNamedDeclaration: (node) => {
              const declaration = node.declaration ?? undefined;
              if (
                (declaration !== undefined && namesFailureMessages(declaration)) ||
                (node.specifiers ?? []).some((each) => tables.has(each.local?.name ?? ""))
              ) {
                report(node);
              }
            },
          };
        },
      },
    ],
    message:
      "失敗の文言の表 (FailureMessages) は画面ごとに置き、export しない (同じ _tag でも画面ごとに意味が違う)。共有するのは MFA の表 (mfa/mfa-failure-messages.ts) とパスキーの表 (passkey/passkey-failure-messages.ts) だけ",
  },
  {
    name: "dialog-visible-only-by-is-dialog-visible",
    within: ["web/src/**/pages/**"],
    matchers: [{ kind: "member", paths: [".dialog.isOpen"] }],
    message:
      "dialog を描くかどうかは shared/foldkit/ui/dialog-view.ts の isDialogVisible で決める (dialog は isOpen が false になった後も、閉じる animation が終わるまで描く)",
  },
  {
    name: "dialog-transition-state-only-in-dialog-view",
    within: ["web/src/**"],
    allowedIn: ["web/src/shared/foldkit/ui/dialog-view.ts"],
    matchers: [{ kind: "member", paths: [".dialog.animation.transitionState"] }],
    message:
      "dialog が閉じる途中かどうかは shared/foldkit/ui/dialog-view.ts の isDialogVisible で読む (Foldkit の Dialog の animation の状態を、ほかの file が直接比べない)",
  },
  {
    name: "dialog-held-report-only-in-dialog-view",
    within: ["web/src/**"],
    allowedIn: ["web/src/shared/foldkit/ui/dialog-view.ts"],
    matchers: [{ kind: "member", paths: [".maybeOutMessageAfterClose"] }],
    message:
      "dialog が閉じた後に出す報告は shared/foldkit/ui/dialog-view.ts の reportingDialogFoldsOf の reportAfterClose で置く (置いた報告を、ほかの file が直接読まない)",
  },
  {
    name: "confirmation-phase-only-in-confirmation-dialog",
    within: ["web/src/**"],
    allowedIn: [
      "web/src/shared/foldkit/ui/confirmation-dialog.ts",
      "web/src/shared/ui/confirmation-dialog.ts",
    ],
    matchers: [{ kind: "member", paths: [".confirmation.phase", ".confirmation._tag"] }],
    message:
      "確認の dialog の状態 (閉じている・確認中・送信中・閉じかけ) は shared/foldkit/ui/confirmation-dialog.ts の confirmationFoldsOf・contextOf・isSubmitting か、shared/ui/confirmation-dialog.ts の関数で読み書きする (対象と下書きを読めるのは確認中の確定の中だけにする)",
  },
  {
    name: "confirmation-transition-only-through-stepped",
    within: ["web/src/**"],
    allowedIn: ["web/src/shared/ui/confirmation-dialog.ts"],
    matchers: [confirmationTransitionOutsideStepped],
    message:
      "shared/ui/confirmation-dialog.ts の ConfirmationDialog の遷移 (open・cancel・confirm・reviseDraft・closeThen・closeQuietly・returnToConfirming・settle) は、ConfirmationDialog.stepped の第 1 引数に直に渡す。結果の confirmation だけを読むと、閉じ始めに出す報告と閉じ終わりの focus の Command が落ちる",
  },
  {
    name: "low-level-dialog-folds-only-in-enrollment",
    within: ["web/src/**"],
    allowedIn: [
      "web/src/shared/foldkit/ui/dialog-view.ts",
      "web/src/mfa/foldkit/mfa-enrollment.ts",
    ],
    matchers: [{ kind: "identifier", names: ["reportingDialogFoldsOf", "ReportingDialog"] }],
    message:
      "確認の dialog は shared/foldkit/ui/confirmation-dialog.ts の ConfirmationDialog と confirmationFoldsOf で書く。開いたまま報告を置く低水準の fold (reportingDialogFoldsOf) と ReportingDialog は、段階を持つ MFA の有効化 (mfa/foldkit/mfa-enrollment.ts) だけが使う",
  },
  {
    name: "low-level-dialog-view-only-in-enrollment",
    within: ["web/src/**"],
    allowedIn: ["web/src/shared/ui/confirmation-dialog.ts", "web/src/mfa/mfa-enrollment.ts"],
    matchers: [namedImport(DIALOG_VIEW_MODULE, ["dialogView", "dialogEmitsOf"])],
    message:
      "確認の dialog は shared/ui/confirmation-dialog.ts の ConfirmationDialog で書く。開閉を自分で持つ shared/ui/dialog-view.ts の dialogView は、段階を持つ MFA の有効化 (mfa/mfa-enrollment.ts) だけが使う",
  },
  {
    name: "no-external-font-host",
    within: ["web/**", "testing/**", "src/email/**"],
    matchers: [{ kind: "literal", pattern: /fonts\.(googleapis|gstatic)\.com/ }],
    message:
      "外部の font (Google Fonts) を読まない。書体は Tailwind の既定の system の font を使う。外部の stylesheet は描画を止め、画面とメールを開いた事実を第三者に送る",
  },
  {
    name: "stage-name-only-in-stages-table",
    within: ["infra/**"],
    allowedIn: ["infra/stages.ts"],
    matchers: [{ kind: "literal", pattern: /^(staging|production)$/ }],
    message:
      "infra の定義は stage の名前で分岐しない。stage の差は infra/stages.ts の表の値で表し、定義は STAGES[stage] の値だけを読む (ADR-0022)",
  },
  {
    name: "web-build-config-path-from-own-dir",
    within: ["web/*.config.*", "web/non-production/*.config.*"],
    matchers: [
      {
        kind: "custom",
        visitors: (report, _path, context) => ({
          Literal: (node) => {
            const text = stringOf(node);
            const parent = context.sourceCode.getAncestors(node).at(-1);
            if (
              text !== undefined &&
              /^(\.{1,2}\/|[\w-]+\/)|\*|^[\w.-]+\.(html|ts|js|css)$/.test(text) &&
              (parent?.type === "ArrayExpression" || parent?.type === "Property")
            ) {
              report(node);
            }
          },
        }),
      },
    ],
    message:
      "web の build 設定の path (content・include・files・config) は、import.meta.url から求めた dir を起点に path.join で書く。build は root と web/ のどちらの CWD からも走り、相対の文字列は CWD で別の file を指す",
  },
  {
    name: "no-react-outside-web",
    within: ["src/**", "db/**", "management/**", "e2e/**", "testing/**"],
    includesTestFiles: true,
    matchers: [
      {
        kind: "importTarget",
        target: /^(react|react-dom|@react-email\/[^/]+)(\/|$)/,
        includesTypeImports: true,
      },
    ],
    message:
      "React と react-email を import しない。メールは src/email/layout.ts の部品のデータで書き (ADR-0024)、画面は Foldkit で書く (ADR-0023)。React は起動時の CPU と JS の大きさを増やす",
  },
  {
    name: "no-process-cwd-in-e2e",
    within: ["e2e/**", "playwright.config.ts"],
    matchers: [{ kind: "member", paths: ["process.cwd"], callOnly: true }],
    message:
      "e2e の path は process.cwd() から組まない。実行する dir に依らない path で書く (起動する process の cwd は repo の root と限らない)",
  },
  {
    name: "form-only-in-form-view",
    within: ["web/src/**"],
    allowedIn: ["web/src/shared/foldkit/ui/form-view.ts", "web/src/shared/ui/form-view.ts"],
    matchers: [{ kind: "member", paths: ["h.form"] }],
    message:
      "form は shared/ui/form-view.ts (Foldkit の画面は shared/foldkit/ui/form-view.ts) の formView で書く。novalidate で browser の検証を止め、送信の処理が誤りを示して最初の誤りの欄へ focus を移し、必須の印の説明を form の先頭に出す。effect/ui の h.form.on(...) も呼び出しと同じく止める",
  },
  {
    name: "refresh-pending-count-only-in-current-company",
    within: ["web/src/**"],
    allowedIn: ["web/src/account/current-company.ts", "web/src/account/foldkit/current-company.ts"],
    matchers: [{ kind: "member", paths: [".pendingRefreshCount"] }],
    message:
      "現在の事業所の読み直し中かどうかは account/current-company.ts (旧い形は account/foldkit/current-company.ts) の isRefreshing と isBusy で決める (切替・読み直しとページの操作の排他は、この 1 本の判定を application の update と view が共有する)",
  },
  {
    name: "current-company-transition-only-through-stepped",
    within: ["web/src/**"],
    allowedIn: ["web/src/account/current-company.ts"],
    matchers: [currentCompanyTransitionOutsideStepped],
    message:
      "account/current-company.ts の変換 (switchTo・refresh・update) は、named import で読み (namespace と re-export を使わない)、stepped の第 1 引数に直に渡す。結果の company だけを読むと、切り替えと読み直しの Command と、application へ渡す結果 (通知・ログインの要求・読み直し・所属の変化) が落ちる",
  },
  {
    name: "page-request-only-in-page-request",
    within: ["web/src/**"],
    allowedIn: ["web/src/shared/page-request.ts"],
    matchers: [
      { kind: "member", paths: [".requestNumber"] },
      {
        kind: "custom",
        visitors: (report) => ({
          Property: (node) => {
            if ((node.key?.name ?? node.key?.value) === "requestNumber") {
              report(node);
            }
          },
          MemberExpression: (node) => {
            if (node.computed === true && node.property?.value === "requestNumber") {
              report(node);
            }
          },
        }),
      },
    ],
    message:
      "要求の番号は shared/page-request.ts の PageRequestFields・firstPageRequest・withNextPageRequest・pageRequestOf・isCurrentPageRequest で扱う。来訪番号と組にして照合し、page を作り直した後に前の page の応答を受けない",
  },
  {
    name: "mfa-failure-messages-import-only-in-mfa",
    within: ["web/src/**"],
    allowedIn: ["web/src/mfa/**"],
    matchers: [{ kind: "valueImport", source: /(^|\/)mfa-failure-messages$/ }],
    message:
      "MFA の失敗の文言の表 (mfa/mfa-failure-messages.ts) を使うのは MFA の画面 (web/src/mfa/**) だけ。同じ失敗に同じ文言を出すために共有している",
  },
  {
    name: "mfa-disable-attempt-budget-only-in-disable",
    within: ["src/**"],
    allowedIn: ["src/mfa/totp/disable-mfa.ts"],
    matchers: [{ kind: "valueImport", source: /(^|\/)disable-attempt-budget$/ }],
    message:
      "MFA の無効化の試行枠 (mfa/disable-attempt-budget.ts) を使うのは MFA の無効化 (mfa/totp/disable-mfa.ts) だけ。ほかの確認と枠を共有すると、ほかの確認の誤りで無効化がロックされる",
  },
  {
    name: "mfa-disable-budget-only-via-disable-attempt-budget",
    within: ["src/**"],
    allowedIn: ["src/mfa/disable-attempt-budget.ts"],
    matchers: [{ kind: "member", paths: ["ATTEMPT_BUDGETS.mfaDisablePerUser"] }],
    message:
      "MFA の無効化の試行枠 (ATTEMPT_BUDGETS.mfaDisablePerUser) は mfa/disable-attempt-budget.ts を通して使う。直接数えると、MFA の無効化の外の確認が無効化の枠を使える",
  },
  {
    name: "sdk-import-only-peer-dependencies",
    within: ["packages/auth-client/src/**"],
    matchers: [
      {
        kind: "custom",
        visitors: (report, _path, context) =>
          importVisitors(
            (source) =>
              source.startsWith(".") ||
              sdkPeerDependencies(context.filename).includes(packageNameOf(source))
                ? undefined
                : source,
            "valueAndType",
            report,
          ),
      },
    ],
    message:
      "SDK が import できる外部 package は packages/auth-client/package.json の peerDependencies だけ (型の import も .d.ts に出る)。consumer の framework (Next.js・React・Node) と transport に依存させない (ADR-0028)",
  },
  {
    name: "consumer-api-imports-only-effect",
    within: ["packages/auth-client/src/consumer-api.ts"],
    matchers: [importOrTypeImport(/^(?!effect(\/|$))/)],
    message:
      "consumer の API 契約 (consumer-api.ts) が import できるのは effect だけ (型の import も .d.ts に出る)。consumer app が ./consumer-api を読む時に、SDK のほかの file を引き込ませない (ADR-0035)",
  },
  {
    name: "sdk-effect-only-in-consumer-api",
    within: ["packages/auth-client/src/**"],
    allowedIn: [
      "packages/auth-client/src/consumer-api.ts",
      "packages/auth-client/src/__tests__/**",
    ],
    matchers: [importOrTypeImport(/^effect(\/|$)|^\.{1,2}\/(.*\/)?consumer-api(\.[jt]s)?$/)],
    message:
      "SDK で effect に依存するのは consumer の API 契約 (./consumer-api) だけ。ほかの file が effect か ./consumer-api を import すると、effect を入れていない consumer の . などの subpath が読めなくなる (README の「consumer の API 契約だけが effect に依存する」)",
  },
  {
    name: "consumer-api-openapi-only-in-checks",
    within: ["packages/auth-client/src/**"],
    allowedIn: ["packages/auth-client/src/__tests__/**"],
    matchers: [{ kind: "identifier", names: ["fromApi"] }],
    message:
      "consumer の API 契約から OpenAPI を出す code は packages/auth-client/checks/ に置く。SDK の src に置くと build と publish に入る。OpenAPI は api/ の写しで契約の差分を読むためだけに使う (ADR-0028 Decision 3)",
  },
  {
    name: "non-production-package-imports-sdk-only-as-types",
    within: ["packages/auth-client-non-production/src/**"],
    matchers: [
      {
        kind: "custom",
        visitors: (report) =>
          importVisitors(
            (source) => (source.startsWith(".") ? undefined : source),
            "valueOnly",
            report,
          ),
      },
    ],
    message:
      "本番以外の package は外部 package を値で import しない。peerDependencies の SDK のほかに依存を持たず、consumer の e2e が Node でそのまま読める。要る型は import type で取る (ADR-0028)",
  },
  {
    name: "no-effect-die-in-web",
    within: SCREEN_PATHS,
    matchers: [{ kind: "member", paths: ["Effect.die", "Effect.orDie"] }],
    message:
      "期待される失敗は型付きの失敗として返し、Effect.die・Effect.orDie で欠陥にしない。画面は失敗を Message に直して表示する (ADR-0023)",
  },
  {
    name: "no-hand-rolled-page-builders",
    within: SCREEN_PATHS,
    matchers: [
      { kind: "identifier", names: ["definePage", "defineElement", "startRoutingApplication"] },
    ],
    message:
      "page や application を作る独自の関数を書かない。page は Model・Message・init・update・view を直接 export し、起動は startApplication だけが行う (ADR-0023)",
  },
  {
    name: "no-hand-written-current-marker",
    within: ["web/src/**"],
    matchers: [
      { kind: "identifier", names: ["AriaCurrent"], callOnly: true },
      attributeWritten(({ name }) => name === "aria-current" || name === "data-active"),
      { kind: "literal", pattern: /data-status|status=active/ },
      {
        kind: "custom",
        visitors: (report) => ({
          CallExpression: (node) => {
            if (
              calleeNameOf(node.callee) === "DataAttribute" &&
              stringOf(node.arguments?.[0]) === "status"
            ) {
              report(node);
            }
          },
        }),
      },
    ],
    message:
      "表示中の link の印 (aria-current・data-active・data-status) を手で付けない。Foldkit の部品か、effect/ui の kit の NavigationLinks の link が付ける (ADR-0023)",
  },
  {
    name: "mfa-failure-text-only-in-mfa-failure-messages",
    within: ["web/src/**"],
    allowedIn: ["web/src/mfa/mfa-failure-messages.ts"],
    matchers: [
      {
        kind: "literal",
        pattern:
          /入力されたコードが正しくありません。|試行回数が上限に達したか|登録情報が更新されました。|はすでに有効です。/,
      },
    ],
    message:
      "MFA の失敗の文言は web/src/mfa/mfa-failure-messages.ts だけが持つ。同じ失敗に同じ文言を出すために 1 か所に置く",
  },
  {
    name: "redirect-allowlist-not-in-web",
    within: ["web/src/**"],
    matchers: [
      { kind: "identifier", names: ["validateRedirectUrl"] },
      { kind: "valueImport", source: /url-allowlist/ },
    ],
    message:
      "web は redirect の許可の検査を書かない。許可は server が検査する (ADR-0003)。画面は route の parser が読んだ値を使う",
  },
  {
    name: "no-fixme-in-e2e",
    within: ["e2e/**"],
    matchers: [{ kind: "member", paths: ["test.fixme"] }],
    message: "e2e の spec に test.fixme を書かない。直すか消す",
  },
  {
    name: "no-build-env-in-runtime-selection",
    within: ["web/src/main.ts", "web/src/app/runtime-for-path.ts"],
    matchers: [{ kind: "member", paths: ["import.meta.env"] }],
    message:
      "どの application を起動するかは URL の path だけで決める。build の mode や環境の値を読まない (ADR-0021)",
  },
  {
    name: "no-web-only-dependency-in-server",
    within: SERVER_RUNTIME_ROOTS,
    includesTestFiles: true,
    matchers: [packageImport(WEB_ONLY_DEPENDENCIES)],
    message:
      "web 専用 devDependency のため server runtime に存在しない。server で必要になったら dependencies へ戻す (docs/adr/0014-docker-runner-dev-stage-separation.md)",
  },
  {
    name: "no-zod-import",
    within: ["src/**", "db/**", "e2e/**", "management/**", "testing/**", "web/**"],
    includesTestFiles: true,
    matchers: [packageImport(["zod"])],
    message:
      "zod はこの repo の直接の依存ではない (better-auth が持ち込む)。入力の検査は effect の Schema で書く (docs/adr/0017-effect-v4-full-adoption.md)",
  },
  {
    name: "no-effect-subpath-in-server",
    within: SERVER_RUNTIME_ROOTS,
    allowedIn: [...CONTRACT_FILES, ...HTTP_API_HANDLER_FILES, ...IMAGE_SMOKE_PROBE_FILES],
    matchers: [importOrTypeImport(/^effect\//)],
    message: EFFECT_FROM_ROOT_MESSAGE,
  },
  {
    name: "no-effect-subpath-in-server-tests",
    within: SERVER_RUNTIME_DIRS.map((dir) => `${dir}/**/__tests__/**`),
    allowedIn: ["src/__tests__/feature-gate.test.ts", ...CONTRACT_SAMPLE_FILES_FOR_TESTS],
    includesTestFiles: true,
    matchers: [importOrTypeImport(/^effect\//)],
    message: EFFECT_FROM_ROOT_MESSAGE,
  },
  {
    name: "effect-subpath-in-contract-samples-only-http-api",
    within: CONTRACT_SAMPLE_FILES_FOR_TESTS,
    includesTestFiles: true,
    matchers: [importOrTypeImport(/^effect\/(?!http-api$)/)],
    message: DECIDED_EFFECT_SUBPATHS_MESSAGE,
  },
  {
    name: "effect-subpath-in-contract-only-http-api",
    within: CONTRACT_FILES,
    matchers: [importOrTypeImport(/^effect\/(?!http-api$)/)],
    message: DECIDED_EFFECT_SUBPATHS_MESSAGE,
  },
  {
    name: "effect-subpath-in-http-api-handlers-only-http",
    within: HTTP_API_HANDLER_FILES,
    matchers: [importOrTypeImport(/^effect\/(?!(http-api|http)$)/)],
    message: DECIDED_EFFECT_SUBPATHS_MESSAGE,
  },
  {
    name: "effect-subpath-in-image-smoke-probes-only-http",
    within: IMAGE_SMOKE_PROBE_FILES,
    matchers: [importOrTypeImport(/^effect\/(?!(http-api|http)$)/)],
    message: DECIDED_EFFECT_SUBPATHS_MESSAGE,
  },
  {
    name: "raw-session-cookie-only-in-entry-redirects",
    within: ["src/**"],
    allowedIn: [
      "src/session-cookie.ts",
      "src/handlers/auth-entry-redirect.ts",
      "src/handlers/login-shortcut.ts",
    ],
    matchers: [
      {
        kind: "identifier",
        names: ["sessionCookieOf"],
      },
    ],
    message:
      "session cookie の生の値を読むのは、cookie の有無だけを見る入口 (auth-entry-redirect.ts・login-shortcut.ts) だけ。session ごとの鍵 (試行枠の主体など) は、認証が解決した session (CurrentSession) の id から作る (表記の違う同じ session を別の鍵にしない。#514・#585)",
  },
  {
    name: "session-cookie-name-only-in-session-cookie",
    within: ["src/**", "testing/**"],
    allowedIn: ["src/session-cookie.ts"],
    matchers: [{ kind: "literal", pattern: /better-auth\.session_token/ }],
    message:
      "session cookie の名前を書くのは src/session-cookie.ts だけ。読む時は sessionCookieOf を使う (cookie の名前は src/session-cookie.ts の 1 か所が持つ)",
  },
  {
    name: "get-session-cookie-only-in-auth",
    within: ["src/**", "testing/**"],
    allowedIn: ["src/auth.ts"],
    matchers: [namedImport("better-auth/cookies", ["getSessionCookie"])],
    message:
      "session cookie は src/session-cookie.ts の sessionCookieOf で読む (cookie の名前は src/session-cookie.ts の 1 か所が持つ)",
  },
  {
    name: "no-server-implementation-in-contract",
    within: CONTRACT_FILES,
    matchers: [namedImport("effect/http-api", ["HttpApiBuilder", "HttpApiTest"])],
    message:
      "契約の module は web と共有するため、server の実装 (HttpApiBuilder) を import しない。実装は src/handlers/*-http-api.ts に置く",
  },
  {
    name: "no-effect-in-e2e",
    within: ["e2e/**"],
    allowedIn: ["e2e/fixtures.ts"],
    includesTestFiles: true,
    matchers: [packageImport(["effect"])],
    message:
      "e2e は effect を直接 import しない。モックの path と失敗の応答は e2e/contract-mock.ts で契約から作る (docs/adr/0017-effect-v4-full-adoption.md)",
  },
  {
    name: "no-sonner-in-web",
    within: ["web/**"],
    includesTestFiles: true,
    matchers: [packageImport(["sonner"])],
    message:
      "通知は web/src/shared/foldkit/ui/toast-view.ts の Toast で出す。sonner は React の部品なので web では使わない (docs/adr/0023-web-foldkit.md)",
  },
  {
    name: "no-react-in-web",
    within: ["web/**"],
    includesTestFiles: true,
    matchers: [packageImport(["react", "react-dom"])],
    message: "web は React を使わない。画面は Foldkit で書く (docs/adr/0023-web-foldkit.md)",
  },
  {
    name: "no-foldkit-outside-foldkit-dirs",
    within: ["web/src/**"],
    allowedIn: ["web/src/**/foldkit/**", "web/src/app/start-application.ts"],
    allowedMatches: { "web/src/main.ts": ["./app/account/foldkit/entry"] },
    matchers: [FOLDKIT_IMPORT],
    message:
      "web/src の file (試験を除く) は Foldkit を import せず、effect/ui で書く。旧い形は元の dir の隣の foldkit/ の下に置き、元の path を effect/ui の形のために空ける。例外は、旧い形の application を起こす app/start-application.ts と、/account の旧い entry (./app/account/foldkit/entry) だけを読む main.ts で、書き直したら許す所から外す",
  },
  {
    name: "no-foldkit-in-auth-screens",
    within: [
      "web/src/app/auth/**",
      "web/src/auth/**",
      "web/src/invitation/pages/**",
      "web/src/mfa/pages/**",
      "web/src/company/pages/SignUpCompany.ts",
      "web/src/company/pages/foldkit/SignUpCompany.ts",
      "web/src/passkey/passkey-sign-in.ts",
      "web/src/passkey/foldkit/passkey-sign-in.ts",
    ],
    includesTestFiles: true,
    allowedIn: ["web/src/auth/pages/foldkit/AuthError.ts"],
    matchers: [FOLDKIT_IMPORT],
    message:
      "/auth の画面 (app/auth/・auth/・invitation/pages/・mfa/pages/・company/pages/SignUpCompany.ts・passkey/passkey-sign-in.ts。auth/ は試験も) は effect/ui で書き、Foldkit を import しない。foldkit/ の下にも旧い形を戻さない (company/pages/foldkit/ と passkey/foldkit/ には /account の旧い形が在るので、SignUpCompany.ts と passkey-sign-in.ts の名前で止める)。例外は、/account が T-005 まで使う auth/pages/foldkit/AuthError.ts だけ",
  },
  {
    name: "foldkit-story-scene-tests-in-foldkit-dirs",
    within: ["web/**/__tests__/**"],
    includesTestFiles: true,
    allowedIn: ["web/src/**/__tests__/foldkit/**"],
    matchers: [
      packageImport(["foldkit/story", "foldkit/scene", "foldkit/test"]),
      namedImport("foldkit", ["Story", "Scene"]),
    ],
    message:
      "Foldkit の Story・Scene (foldkit/story・foldkit/scene・foldkit/test・foldkit の Story と Scene) を import する試験は旧い形だけを試すので、元の dir の __tests__/foldkit/ の下に置き、旧い形と一緒に消せるようにする",
  },
  {
    name: "no-root-alias-in-web",
    within: ["web/**"],
    includesTestFiles: true,
    matchers: [importOrTypeImport(/^@\//)],
    message: "web の domain の内部は相対 import で書く",
  },
  {
    name: "effect-subpath-in-web-only-listed",
    within: ["web/**"],
    includesTestFiles: true,
    allowedMatches: {
      "web/src/shared/spa-http-client.ts": ["effect/http-api"],
      "web/src/account/__tests__/foldkit/Security.scene.test.ts": ["effect/testing"],
      "web/src/shared/__tests__/spa-response-limit.test.ts": ["effect/testing"],
      "web/src/app/__tests__/spa-command-failures.test.ts": ["effect/testing"],
      [EFFECT_UI_TEST_RUNNERS]: ["effect/testing"],
      "web/src/shared/__tests__/effect-ui-runners.test.ts": ["effect/testing"],
    },
    matchers: [effectSubpathOutside(WEB_EFFECT_SUBPATHS)],
    message: `web で使える effect の subpath は ${WEB_EFFECT_SUBPATHS_FOR_SCREENS.join("・")} だけ。${WEB_EFFECT_SUBPATHS_FOR_TESTS.join("・")} は web の試験 (__tests__ の下) だけ (docs/adr/0017-effect-v4-full-adoption.md、docs/adr/0023-web-foldkit.md)。例外は、SPA の API の契約から client を作る web/src/shared/spa-http-client.ts の effect/http-api と、仮想の時計で待ちを進める試験 (コピーの結果を隠す待ちの Security.scene.test.ts、SPA の API の要求の時間切れの spa-response-limit.test.ts と spa-command-failures.test.ts、Play に TestClock を渡し、時計を進める advanceClock を持つ effect-ui-runners.ts とその試験) の effect/testing だけ`,
  },
  {
    name: "route-only-in-route-files",
    within: ["web/**"],
    allowedIn: [
      "web/src/app/*/route.ts",
      "web/src/app/*/foldkit/route.ts",
      ROUTER_KEEPING_TYPED_URL,
    ],
    includesTestFiles: true,
    matchers: [
      packageImport(["foldkit/route"]),
      namedImport("foldkit", ROUTE_NAMES),
      namedImport("effect/ui", ROUTE_NAMES),
    ],
    message: `route は app/*/route.ts と app/*/foldkit/route.ts だけが定義する。foldkit/route・foldkit の Route・effect/ui の Route を import するのも、ここと、Router の option を作る ${ROUTER_KEEPING_TYPED_URL} だけ。${namedImportOnly("foldkit と effect/ui", ROUTE_NAMES)} (docs/adr/0023-web-foldkit.md)`,
  },
  {
    name: "browser-mount-only-in-entries",
    within: ["web/**"],
    allowedIn: APPLICATION_ENTRY_PATHS,
    includesTestFiles: true,
    matchers: [namedImport("effect/ui/html", BROWSER_MOUNT_NAMES)],
    message: `${BROWSER_MOUNT_NAMES.join("・")} は application の起動 (${APPLICATION_ENTRY_PATHS.join("・")}) だけが import する。${namedImportOnly("effect/ui/html", BROWSER_MOUNT_NAMES)}。試験は TestHost を使う`,
  },
  {
    name: "no-query-or-atom-in-web",
    within: ["web/**"],
    includesTestFiles: true,
    matchers: [namedImport("effect/ui", QUERY_OR_ATOM_NAMES)],
    message: `web の状態は Model に置き、取得は init か update で Command を run して、結果の message で Model に持つ。effect/ui の ${QUERY_OR_ATOM_NAMES.join("・")} は import しない。UiAtom は effect/reactivity と同じ Atom の仕組みなので、UiHttpApi・UiRpc は Query と Command 以外の通信を作るので止める。${namedImportOnly("effect/ui", QUERY_OR_ATOM_NAMES)} (docs/adr/0023-web-foldkit.md)`,
  },
  {
    name: "effect-ui-update-is-handler-record",
    within: ["web/**"],
    includesTestFiles: true,
    matchers: [effectUiUpdateIsHandlerRecord],
    message:
      "effect/ui の component の update は、message の tag ごとに handler を並べた object literal で書く (`update: { Tag: ($, message) => ... }`)。tag を足すと handler を書くまで型エラーになるので、1 つの関数・変数・Def.update(...) を渡さない",
  },
  {
    name: "no-error-in-effect-ui-command-service",
    within: ["web/**"],
    includesTestFiles: true,
    matchers: [noErrorInCommandService],
    message:
      "web の Command.Service は error を書かず、body の中で失敗を message に変えて success の message で返す。Foldkit の Command.define と同じ形で、失敗の変え忘れは toLayer の型エラーになるので、options に error を書かない",
  },
  {
    name: "effect-ui-handler-returns-step",
    within: ["web/**"],
    includesTestFiles: true,
    matchers: [effectUiHandlerReturnsStep],
    message:
      "effect/ui の update の handler は $.evolve(...)・$.set(...) などの $ の step を返し、何も変えない時は $.model を返す。object literal や UiStruct.evolve(...) で作った Model を返さない",
  },
  {
    name: "effect-ui-testing-only-in-web-tests",
    within: ["web/**"],
    matchers: [effectSubpathImport(isEffectUiTestingSource)],
    message: `${WEB_EFFECT_SUBPATHS_FOR_TESTS.join("・")} を import するのは web の試験 (__tests__ の下) だけ。本番の file は import しない`,
  },
  {
    name: "enabled-check-sees-every-way-to-disable",
    within: ["web/**/__tests__/**"],
    includesTestFiles: true,
    matchers: [enabledCheckSeeingOneWayToDisable],
    message:
      "押せることは .toHaveAttributes(ENABLED) (web/src/shared/__tests__/enabled.ts) で確かめる。toBeDisabled(false) は native の disabled だけを見るので、aria-disabled で止める shared/ui の buttonView の button には、止まっていても通る。aria-disabled だけを見る書き方は、native の disabled で止まる入力欄を見逃す",
  },
  {
    name: "effect-ui-test-runs-through-runners",
    within: ["web/**/__tests__/**"],
    allowedIn: [EFFECT_UI_TEST_RUNNERS],
    includesTestFiles: true,
    matchers: [
      inFilesImporting(isEffectUiTestingSource, (_context, report) => ({
        MemberExpression: (node) => {
          if (bypassesRunners(memberPathOf(node))) {
            report(node);
          }
        },
      })),
    ],
    message: `${WEB_EFFECT_SUBPATHS_FOR_TESTS.join("・")} を import する試験は、${EFFECT_UI_TEST_RUNNERS} の runScoped (Story・Scene) か runOnTestHost (Play) で走らせ、${CURSORS_WITHOUT_END_CHECK.join("・")}・Effect.run* を直接書かない。Scope を閉じる時の検査 (解決していない Command と、受け取っていない event や send で落とす) は、Story.make・Scene.make・HtmlScene.make を helper の Scope で走らせた時だけ効く`,
  },
  {
    name: "kit-form-parts-only-in-shared-ui",
    within: ["web/**"],
    allowedIn: ["web/src/shared/ui/**"],
    includesTestFiles: true,
    matchers: [namedImport("effect/ui/kit", KIT_FORM_PART_NAMES)],
    message: `effect/ui/kit の ${KIT_FORM_PART_NAMES.join("・")} は button・input・select・checkbox・switch の操作部品を描くので、h.button・h.input・h.select と同じく shared/ui/ の部品だけが import する。画面はその部品を使う。${namedImportOnly("effect/ui/kit", KIT_FORM_PART_NAMES)}`,
  },
  {
    name: "foldkit-dialog-only-in-dialog-view",
    within: ["web/**"],
    allowedIn: ["web/src/shared/foldkit/ui/dialog-view.ts"],
    includesTestFiles: true,
    matchers: [
      packageImport(["@foldkit/ui/dialog"]),
      namedImport("@foldkit/ui", FOLDKIT_DIALOG_NAMES),
    ],
    message: `Foldkit の dialog は web/src/shared/foldkit/ui/dialog-view.ts の dialogView と Dialog で書く (class を受け取らない house の dialog)。@foldkit/ui の ${FOLDKIT_DIALOG_NAMES.join("・")} を import するのもここだけ (docs/adr/0023-web-foldkit.md)`,
  },
  {
    name: "kit-dialog-only-in-dialog-view",
    within: ["web/**"],
    allowedIn: ["web/src/shared/ui/dialog-view.ts", "web/src/shared/__tests__/settled-dialog.ts"],
    includesTestFiles: true,
    matchers: [namedImport("effect/ui/kit", KIT_DIALOG_NAMES)],
    message: `dialog は web/src/shared/ui/dialog-view.ts の dialogView で書く (閉じる途中の表示と送信中の扱いを 1 か所に置く house の dialog)。effect/ui/kit の ${KIT_DIALOG_NAMES.join("・")} を import するのもここと、TestHost が出さない閉じ終わりの知らせを試験で出す web/src/shared/__tests__/settled-dialog.ts だけ。${namedImportOnly("effect/ui/kit", KIT_DIALOG_NAMES)}`,
  },
  {
    name: "submission-predicates-only-in-submission",
    within: ["web/**"],
    allowedIn: ["web/src/shared/submission.ts"],
    matchers: [submissionPredicateOutsideSubmission],
    message:
      "effect/ui の Submission で送信の状態を調べるのは web/src/shared/submission.ts の isSubmitting・withoutRejection・maybeRejectedMessage だけ。Submission.is・Submission.guards を直に呼ぶと、同じ判定が部品ごとに分かれる",
  },
  {
    name: "accept-invitation-url-only-in-accept-path",
    within: ["web/**"],
    matchers: [
      {
        kind: "member",
        paths: [".AcceptInvitation.href", ".AcceptInvitation.push", ".AcceptInvitation.replace"],
      },
    ],
    message:
      "招待の受諾の URL は src/invitation/accept-path.ts の acceptInvitationPath だけが作る。route (AuthRoute.AcceptInvitation) の href・push・replace で組み立てない (戻り先の組の許可を検査する入口を 1 つにする)",
  },
  {
    name: "browser-router-without-announcement",
    within: ["web/src/**"],
    matchers: [browserRouterThatAnnounces],
    message:
      "BrowserRouter.layer には announce: false を渡す。既定の読み上げは live region に inline の style 属性を書き、CSP の style-src-attr に違反する (#775)",
  },
  {
    name: "router-routes-only-keeping-typed-url",
    within: ["web/src/app/**"],
    allowedIn: [ROUTER_KEEPING_TYPED_URL],
    includesTestFiles: true,
    matchers: [ownRouterRoutes],
    message:
      "Router の option の routes を直に書かない。app/*/route.ts が routerKeepingTypedUrl(XRoute) で AUTH_ROUTER・ACCOUNT_ROUTER を作り、Router へは ...AUTH_ROUTER か ...ACCOUNT_ROUTER を spread する。XRoute を直に渡すと、末尾の / を持つ URL を開いた時に、/ と未知の search の key が URL から消える。/auth/ では server の authEntryRedirect も効かなくなる (#781)",
  },
  {
    name: "load-released-features-only-in-app-root",
    within: ["web/src/**"],
    allowedIn: [
      "web/src/app/*/main.ts",
      "web/src/app/*/foldkit/main.ts",
      "web/src/shared/released-features.ts",
      "web/src/shared/foldkit/released-features.ts",
    ],
    matchers: [{ kind: "identifier", names: ["LoadReleasedFeatures"] }],
    message:
      "公開中の機能を読む Command (LoadReleasedFeatures) を出すのは application の root (app/*/main.ts・app/*/foldkit/main.ts) だけ。root が起動の時に 1 回読み、使う page には viewInputs (Foldkit) か props (effect/ui) で渡す",
  },
  {
    name: "rel-only-in-external-link-view",
    within: ["web/src/**"],
    allowedIn: ["web/src/shared/ui/external-link-view.ts"],
    matchers: [attributeWritten(({ name }) => name === "rel")],
    message:
      'もう一方の application への anchor (rel="external") を作るのは shared/ui/external-link-view.ts の externalLinkView だけ。page は rel を書かず、externalLinkView を呼ぶ (BrowserRouter は rel に external を含まない同じ origin の anchor の click を横取りして、document を読み直さずに NotFound を描くため)',
  },
  {
    name: "page-child-keyed-by-props",
    within: ["web/src/app/auth/*.ts"],
    matchers: [pageChildNotKeyedByProps],
    message:
      "application が page の component (<名前>Page) を子に置く時は、app/keyed-by-props の keyedByProps(props) の spread 1 つと onEmit だけを渡し、onEmit に event の tag ごとの handler の object を書く。page の module を namespace で import しない。key を props の全体から作るので、URL の値が変わると page は init から作り直され、前の URL の遅い応答が届かない。onEmit を object で書くと、handler を 1 つ欠いた時に型エラーになる",
  },
  {
    name: "page-contract-filled-by-same-named-page",
    within: ["web/src/app/**"],
    matchers: [pageContractFilledByOtherName],
    message:
      "page の契約は同じ名前の page で埋める (SessionsPage.toLayer(Sessions))。契約の props と events が同じ形だと、別の page を渡しても型が通り、違う画面が出る",
  },
  {
    name: "own-account-deletion-raises-signal",
    within: ["web/src/**"],
    allowedIn: ["web/src/**/foldkit/**"],
    matchers: [ownAccountDeletedSilently],
    message: `本人のアカウントが消えうる要求 (${REQUESTS_DELETING_OWN_ACCOUNT.join("・")}) は、account/own-account-deleted-signal.ts の raisedAfter の引数の中で呼び、第 2 引数で本人のアカウントが消えたかを決める (ほかのメンバーを外す要求なら () => false)。包まないと、応答の前に page を離れた時に要求が中断され、退会が済んでも application がログイン画面へ移らない (docs/adr/0023-web-foldkit.md の Decision 2)`,
  },
  {
    name: "company-change-raises-signal",
    within: ["web/src/**"],
    allowedIn: ["web/src/**/foldkit/**"],
    matchers: [companyChangedSilently],
    message: `事業所を変える要求 (${COMPANY_CHANGING_REQUESTS.join("・")}) は、account/company-changed-signal.ts の CompanyChangedSignal の raisedIfPageLeft の引数の中で呼び、第 2 引数で事業所の状態が変わったかを決める (ほかのメンバーを外す要求なら () => false)。effect/ui は page を離れると Command を中断して結果を捨てるので、包まないと要求が途中で切れるか、成功しても application が事業所の状態を読み直さない。中断はこの関数が止めるので、Effect.uninterruptible は足さない (#795)`,
  },
  {
    name: "change-request-uninterruptible",
    within: ["web/src/**"],
    allowedIn: ["web/src/**/foldkit/**"],
    matchers: [changeRequestInterruptible],
    message: `認証手段か事業所を変える要求 (${CHANGE_REQUESTS.join("・")}) は、client.mfa.disable(...).pipe(Effect.uninterruptible, ...) のように、要求より後の Effect.uninterruptible で包む。effect/ui は page を離れると Command を中断するので、包まないと要求が途中で切れる (#790)。パスキーの登録は passkey/passkey-registration.ts の registerPasskey が中で包んでいる`,
  },
  {
    name: "company-operation-reads-page-operations",
    within: ["web/src/**"],
    allowedIn: ["web/src/**/foldkit/**"],
    matchers: [companyOperationOutsideExclusion],
    message: `事業所の画面の操作の要求 (${COMPANY_OPERATIONS.join("・")}) を送る Command は、それを出す component と同じ file に置く。component は reads に { provider: PageOperations, report: 送信中か } を書き、Command を make する update の handler ごとに $.reads.operations.isCompanyChanging を読んで、true の間は出さない (account/page-operations.ts。view で button を止めるだけでは足りない)。どちらを書き忘れても型は通り、事業所の切り替えと操作が同時に走る (GLOSSARY.md の「現在の事業所」)`,
  },
  {
    name: "page-render-handles-events",
    within: ["web/src/app/**"],
    matchers: [pageRenderedWithoutOnEmit],
    message:
      "application が page の契約を描く時は、render の options に onEmit を直に書く (SessionsPage.render(h, { ..., onEmit: ... }))。effect/ui は onEmit の書き忘れを型で止めず、page が出した知らせと session 切れが黙って捨てられる",
  },
  {
    name: "child-component-handles-events",
    within: ["web/src/**"],
    allowedIn: ["web/src/**/foldkit/**"],
    matchers: [childPlacedWithoutOnEmit],
    message: `effect/ui の子の component を置く時は、options に onEmit を直に書く (MfaDisabling(h, { props, onEmit: { ... } }))。effect/ui は onEmit の書き忘れを型で止めず、子が出した結果と session 切れが黙って捨てられる。event を出さない子は lint/oxlint-plugin.mts の CHILDREN_WITHOUT_EVENTS (${CHILDREN_WITHOUT_EVENTS.join("・")}) に足す`,
  },
  {
    name: "notice-only-in-app",
    within: ["web/src/**"],
    allowedIn: ["web/src/app/**", "web/src/shared/ui/toast-view.ts"],
    matchers: [
      namedImport(TOAST_VIEW_MODULE, ["NoticeToast", "noticeToastView", "ShowNotice"]),
      namedImport("effect/ui/kit", ["Toaster", "ToasterRelay", "ToastProvider"]),
    ],
    message:
      "通知を出すのは application (web/src/app/**) だけ。page は契約の events の Notified を $.emit(...) で出し、application の update が ShowNotice を返す (docs/adr/0023-web-foldkit.md の Decision 6)",
  },
  {
    name: "focus-only-through-focus-field",
    within: ["web/src/**", "web/non-production/**"],
    allowedIn: ["web/src/shared/focus-field.ts", "web/src/shared/ui/focus-target.ts"],
    matchers: [{ kind: "member", paths: ["HtmlCommand.Focus", "HtmlCommand.focus"] }],
    message:
      "入力欄へ focus を移すのは shared/focus-field.ts の focusField(id) だけ、dialog が閉じた後に見出しへ focus を移すのは shared/ui/focus-target.ts の focusTarget(id) だけ。update が $.run(...) で走らせる。HtmlCommand.Focus を Command.Service の body で走らせると、描画が終わる前に focus するので、送信中に disabled だった欄に focus が入らない",
  },
  {
    name: "route-href-brand-only-in-route-href",
    within: ["web/**"],
    allowedIn: ["web/src/shared/route-href.ts"],
    matchers: [routeHrefMintedOutsideRouteHref],
    message:
      "RouteHref の値を作るのは shared/route-href.ts の routeHref だけ。RouteHref は props の Schema の field に書くだけにし、RouteHref.make・Schema.decodeUnknownSync(RouteHref) などの呼び出しの引数・別名の変数で任意の文字列に印を付けない (印は route の href(...) で作った同じ application の path にだけ付く)",
  },
  {
    name: "hidden-trap-link-only-in-canary-tokens",
    within: ["web/**"],
    allowedIn: ["web/src/auth/canary-tokens.ts"],
    matchers: [namedImport(HIDDEN_TRAP_LINK_VIEW_MODULE, ["hiddenTrapLinkView"])],
    message:
      "shared/ui/hidden-trap-link-view.ts の hiddenTrapLinkView は任意の href を route を通さずに描くので、canary token の罠を描く auth/canary-tokens.ts だけが import する (ADR-0005)。page の link は routeLinkView か externalLinkView で書く",
  },
  {
    name: "route-href-only-in-app-main",
    within: ["web/**"],
    allowedIn: ["web/src/app/*/main.ts"],
    matchers: [namedImport(ROUTE_HREF_MODULE, ["routeHref"])],
    message:
      "routeHref を呼べるのは application の root (app/*/main.ts) だけ。page は app/*/route.ts を import できないので、自分の application の route への link の href は root が routeHref(AuthRoute.X, 引数) で作って props で渡し、page は shared/ui/route-link-view.ts の routeLinkView で描く",
  },
  {
    name: "href-only-from-route",
    within: ["web/src/**"],
    allowedIn: ["web/src/shared/ui/**"],
    matchers: [
      attributeWritten(({ name, value }) => name === "href" && !isRouteHrefCall(value)),
      namedImport(SHARED_BUTTON_VIEW_MODULE, ["buttonLinkView"]),
    ],
    message:
      "page が要素の href に渡せるのは route の href(...) の呼び出し (AuthRoute.SignIn.href(...) など) だけ。root が作って props で渡す自分の application の link は shared/ui/route-link-view.ts の routeLinkView に RouteHref で渡す。route で作れない href (もう一方の application・redirect_url・外の site) は shared/ui/external-link-view.ts の externalLinkView で書く。任意の href を受ける buttonLinkView も shared/ui/ の外から import しない",
  },
  {
    name: "effect-ui-mapped-row-keyed",
    within: SCREEN_PATHS,
    matchers: [unkeyedMappedRow],
    message:
      "effect/ui の view で、並べる row (li・div・tr・article・section) を map で作る時は、row に h.li.key(item.id) のように key を付ける。row を同じ file の関数や変数に任せる時は、その要素に付ける。key が無いと、並びが変わった時や row が減った時に、残る row を同じ位置で更新して、event の handler が別の row に付く",
  },
  {
    name: "no-array-index-key-in-effect-ui",
    within: SCREEN_PATHS,
    matchers: [inEffectUiFilesOnCall(indexKeysOf)],
    message:
      "effect/ui の view の key (.key(...)) に、map の callback の index を使わない (String(index)・テンプレート文字列でも同じ)。並びが変わると index が指す row が変わり、状態と event の handler が別の row に付く。Model の安定した id を使う",
  },
  {
    name: "no-module-level-mutable-state-in-effect-ui",
    within: SCREEN_PATHS,
    matchers: [
      inEffectUiFiles((_context, report) => ({
        VariableDeclaration: (node) => {
          if (isModuleLevelMutableDeclaration(node)) {
            report(node);
          }
        },
      })),
    ],
    message:
      "effect/ui を import する file の最上位に let・var を置かない。変わる値は component の Model に置く。runtime が持つ handle は Mount・Subscription・Command の中で作って閉じる",
  },
  {
    name: "no-noop-message-in-effect-ui",
    within: SCREEN_PATHS,
    matchers: [inEffectUiFilesOnCall(noopMessagesDeclaredBy)],
    message:
      "UiSchema.TaggedEnum に NoOp・Noop・NoOperation の message を宣言しない。message は起きた事実を過去形で書く (UpdatedQuery・SubmittedForm など)。何もしない結果は Command.asNoop か、結果を返さない Command で表す",
  },
  {
    name: "effect-ui-message-built-by-constructor",
    within: SCREEN_PATHS,
    matchers: [
      inEffectUiFiles((_context, report) => ({
        ObjectExpression: (node) => {
          if (isObjectWithLiteralTag(node)) {
            report(node);
          }
        },
      })),
    ],
    message:
      "effect/ui を import する file で、_tag を文字列で書いた object literal を作らない。message・event・Phase は UiSchema.TaggedEnum が返す constructor で作る (Message.Foo({ ... }))。object literal は constructor の検査を通らず、型を付けても cast しても tag の綴りを写すことになる",
  },
  {
    name: "no-hardcoded-route-in-router-navigate",
    within: SCREEN_PATHS,
    matchers: [inEffectUiFilesOnCall(navigationsToWrittenRoute)],
    message:
      "Router の navigate に、/ や http(s):// で始まる文字列を直に渡さない。application の route を作る時は route の値を push・replace に渡し (AuthNavigation.Error.push())、document を読み直す時は shared の LoadDocument か ReplaceDocument を使う",
  },
  {
    name: "no-constructor-default-in-route-search",
    within: SCREEN_PATHS,
    matchers: [inEffectUiFilesOnCall(constructorDefaultsInRouteSearch)],
    message:
      "Route.make の search に Schema.withConstructorDefault を書かない。constructor の既定値は Schema を組み立てる時にだけ働き、search を decode する時は働かないので、URL に無い値の既定にならない。URL の既定は Schema.withDecodingDefaultKey か Schema.OptionFromOptional で書く",
  },
  {
    name: "effect-ui-target-blank-with-protective-rel",
    within: SCREEN_PATHS,
    matchers: [inEffectUiFilesOnCall(targetBlankWithoutProtectiveRel)],
    message:
      'target="_blank" の anchor は、同じ chain の rel に noopener か noreferrer を持つ。持たないと、開いた先が window.opener で元の window に届き、referrer も渡る。rel は shared/ui/external-link-view.ts の externalLinkView だけが書けるので、新しい target 付きの anchor は、その view に足す',
  },
  {
    name: "no-raw-dom-event-attribute-in-effect-ui",
    within: SCREEN_PATHS,
    matchers: [inEffectUiFilesOnCall(rawEventAttributesWrittenBy)],
    message:
      'effect/ui の view で、onclick・oninput などの DOM の event の属性を .attr・.attrs で書かない。event は h.button.on("click", message) のように .on で message に変える。属性の文字列は update を通らず、型の検査も受けない',
  },
  {
    name: "no-prevent-default-in-stream-operator-in-effect-ui",
    within: SCREEN_PATHS,
    matchers: [inEffectUiFilesOnCall(preventDefaultInStreamOperator)],
    message:
      "Stream.map・mapEffect・filter・filterMap・tap などの callback の中で preventDefault() を呼ばない。callback はブラウザの event の dispatch の中では走らないので、既定の動作が先に起きていることがある。要素の event は .on(..., { preventDefault: true })、document と window の event は HtmlSubscription の onDocument・onWindow の preventDefault の option で止める",
  },
  {
    name: "acquire-release-constructs-in-acquire-body-in-effect-ui",
    within: SCREEN_PATHS,
    matchers: [inEffectUiFilesOnCall(eagerAcquireReleases)],
    message:
      "Effect.acquireRelease の acquire に、先に作った handle を返す Effect (Effect.succeed(handle)・Effect.sync(() => handle)) を渡さない。作ってから acquire するまでの間に interrupt されると handle が漏れる。Effect.sync(() => new Handle()) のように、acquire の中で作る",
  },
  {
    name: "effect-module-names-without-alias-in-effect-ui",
    within: SCREEN_PATHS,
    matchers: [
      inEffectUiFiles((_context, report) => ({
        ImportDeclaration: (node) => {
          for (const specifier of aliasedEffectModulesOf(node)) {
            report(specifier);
          }
        },
      })),
    ],
    message:
      "effect の module (Array・Option・Schema など) は、別名を付けずに import する (import { Array as Arr } としない)。別名は file ごとに綴りが変わり、読む人と agent が同じ module を別物と見る。同じ名前の global と重なる時は globalThis.Array のように global の方を書く",
  },
];

export const packagesBannedOnEvery = (paths: readonly string[]) => [
  ...new Set(
    ROWS.filter((row) => paths.every((path) => appliesTo(row, path))).flatMap((row) =>
      row.matchers.flatMap((matcher) =>
        matcher.kind === "custom" ? (matcher.packages ?? []) : [],
      ),
    ),
  ),
];

export const allowedGlobsMatchingNoFile = (files: readonly string[]) =>
  ROWS.flatMap((row) =>
    [...(row.allowedIn ?? []), ...Object.keys(row.allowedMatches ?? {})]
      .filter((glob) => !files.some((file) => globPattern(glob).test(file)))
      .map((glob) => `${row.name}: ${glob}`),
  );

const REPO_FILE_PATH_IN_TEXT =
  /(?<![\w./*@-])(?:[\w.*-]+\/)+[\w.*-]+\.(?:ts|mts|tsx|json|md)(?![\w/])/g;

export const messagePathsMatchingNoFile = (files: readonly string[]) =>
  ROWS.flatMap((row) =>
    [...row.message.matchAll(REPO_FILE_PATH_IN_TEXT)]
      .map(([path]) => path)
      .filter((path) => !files.some((file) => globPattern(`**/${path}`).test(file)))
      .map((path) => `${row.name}: ${path}`),
  );

export const RETIRING_ROWS = ROWS.flatMap((row) =>
  row.retireWhen === undefined ? [] : [{ name: row.name, retireWhen: row.retireWhen }],
);

export default {
  meta: { name: "taimei" },
  rules: Object.fromEntries(ROWS.map((row) => [row.name, ruleOf(row)])),
};
