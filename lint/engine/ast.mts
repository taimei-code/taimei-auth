export type AstNode = {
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
  readonly param?: unknown;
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
  readonly expression?: AstNode;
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
  readonly range?: readonly [number, number];
  readonly start?: number;
  readonly end?: number;
  readonly loc?: object;
  readonly extracted?: true;
  readonly shorthand?: boolean;
};

export type Comment = { readonly type: "Line" | "Block" | "Shebang"; readonly value: string };

export type ScopeDefinition = {
  readonly type:
    | "CatchClause"
    | "ClassName"
    | "FunctionName"
    | "ImplicitGlobalVariable"
    | "ImportBinding"
    | "Parameter"
    | "Type"
    | "Variable";
  readonly name: AstNode;
  readonly node: AstNode;
  readonly parent: AstNode | null;
};

export type ScopeVariable = {
  readonly defs: readonly ScopeDefinition[];
  readonly references: readonly { readonly init: boolean; isWrite(): boolean }[];
};

export type Scope = {
  readonly set: ReadonlyMap<string, ScopeVariable>;
  readonly upper: Scope | null;
};

export type RuleContext = {
  readonly filename: string;
  readonly report: (descriptor: { readonly node: unknown; readonly message: string }) => void;
  readonly sourceCode: {
    readonly getAllComments: () => readonly Comment[];
    readonly getText: (node: AstNode) => string;
    readonly getAncestors: (node: AstNode) => readonly AstNode[];
    readonly getScope: (node: AstNode) => Scope;
  };
};

export type Visitors = Readonly<Record<string, (node: AstNode) => void>>;

export type Report = (node: unknown, matchedText?: string) => void;

export type Check = (report: Report, context: RuleContext) => Visitors;

export const mergeVisitors = (all: readonly Visitors[]): Visitors =>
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

export const memo = <Value,>(compute: (key: string) => Value): ((key: string) => Value) => {
  const cache = new Map<string, Value>();
  return (key) => {
    const value = cache.get(key) ?? compute(key);
    cache.set(key, value);
    return value;
  };
};

const cookedOf = (quasi: AstNode | undefined): string | undefined => {
  const value = quasi?.value;
  return typeof value === "object" &&
    value !== null &&
    "cooked" in value &&
    typeof value.cooked === "string"
    ? value.cooked
    : undefined;
};

export const stringOf = (node: AstNode | null | undefined): string | undefined => {
  if (node?.type === "Literal" && typeof node.value === "string") {
    return node.value;
  }
  return node?.type === "TemplateLiteral"
    ? (node.quasis ?? []).map((quasi) => cookedOf(quasi) ?? "").join("")
    : undefined;
};

const isAstNode = (value: unknown): value is AstNode =>
  typeof value === "object" && value !== null && "type" in value && typeof value.type === "string";

export const nodeOrUndefined = (value: unknown): AstNode | undefined =>
  isAstNode(value) ? value : undefined;

export const childNodesOf = (node: AstNode): AstNode[] =>
  Object.entries(node)
    .filter(([key]) => key !== "parent")
    .flatMap(([, value]: [string, unknown]): unknown[] => (Array.isArray(value) ? value : [value]))
    .filter(isAstNode);

export const nodesWithin = (node: AstNode, isMatch: (node: AstNode) => boolean): AstNode[] => [
  ...(isMatch(node) ? [node] : []),
  ...childNodesOf(node).flatMap((child) => nodesWithin(child, isMatch)),
];

const ASSERTION_NODES = new Set([
  "TSNonNullExpression",
  "TSAsExpression",
  "TSSatisfiesExpression",
  "TSTypeAssertion",
]);

export const TRANSPARENT_NODES = new Set([
  ...ASSERTION_NODES,
  "TSInstantiationExpression",
  "ChainExpression",
]);

export const withoutAssertion = (node: AstNode | undefined): AstNode | undefined =>
  node !== undefined && ASSERTION_NODES.has(node.type) ? withoutAssertion(node.expression) : node;

export const keyNameOf = (property: AstNode): string | undefined =>
  property.computed === true
    ? stringOf(property.key)
    : (property.key?.name ?? stringOf(property.key));

export const propertyKeyNameOf = (property: AstNode): string | undefined =>
  property.type === "Property" && property.computed !== true ? keyNameOf(property) : undefined;

export const propertiesOf = (node: AstNode | undefined): readonly AstNode[] =>
  node?.type === "ObjectExpression" ? (node.properties ?? []) : [];

export const propertyNamed = (object: AstNode | undefined, name: string): AstNode | undefined =>
  propertiesOf(object).find((property) => propertyKeyNameOf(property) === name);

export const memberNameOf = (member: AstNode): string | undefined =>
  member.computed === true ? stringOf(member.property) : member.property?.name;

export const spelledPathOf = (node: AstNode | undefined): string => {
  if (node?.type === "Identifier") {
    return node.name ?? "";
  }
  if (node?.type === "MetaProperty") {
    return `${node.meta?.name}.${node.property?.name}`;
  }
  const name = node?.type === "MemberExpression" ? memberNameOf(node) : undefined;
  return name === undefined ? "" : `${spelledPathOf(node?.object)}.${name}`;
};

export const calleeNameOf = (callee: AstNode | undefined): string | undefined =>
  callee?.type === "MemberExpression" && callee.computed !== true
    ? callee.property?.name
    : callee?.type === "Identifier"
      ? callee.name
      : undefined;

export const isMethodCall = (call: AstNode, method: string) =>
  call.callee?.type === "MemberExpression" && calleeNameOf(call.callee) === method;

export const isCallee = (node: AstNode) =>
  node.parent?.type === "CallExpression" && node.parent.callee === node;

export const isFunctionNode = (node: AstNode) =>
  node.type === "ArrowFunctionExpression" || node.type === "FunctionExpression";

export const isNestedFunction = (node: AstNode) =>
  isFunctionNode(node) || node.type === "FunctionDeclaration";

export const enclosing = (
  node: AstNode,
  accepts: (outer: AstNode) => boolean,
): AstNode | undefined => {
  const parent = nodeOrUndefined(node.parent);
  return parent === undefined || accepts(parent) ? parent : enclosing(parent, accepts);
};

export const isPropertyName = (node: AstNode) =>
  node.parent?.computed !== true &&
  (node.parent?.type === "MemberExpression" ? node.parent.property : node.parent?.key) === node;
