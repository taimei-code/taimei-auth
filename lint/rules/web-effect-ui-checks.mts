import {
  type AstNode,
  childNodesOf,
  isFunctionNode,
  isMethodCall,
  isNestedFunction,
  isPropertyName,
  nodeOrUndefined,
  nodesWithin,
  propertiesOf,
  propertyKeyNameOf,
  propertyNamed,
  type RuleContext,
  spelledPathOf,
  stringOf,
  TRANSPARENT_NODES,
  withoutAssertion,
} from "../engine/ast.mts";
import type { EffectUiMember } from "../engine/imports.mts";
import {
  bindingOf,
  endsWithPath,
  hasPathEndingWith,
  importedNameOf,
  pathsOf,
  refersToGlobal,
} from "../engine/referent.mts";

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

export const TIMER_GLOBALS = new Set(["setTimeout", "setInterval", "requestAnimationFrame"]);

export const CLOCK_AND_RANDOM_CALLS = [
  "Date.now",
  "performance.now",
  "Math.random",
  "crypto.randomUUID",
  "crypto.getRandomValues",
];

export const isEffectRunPath = (memberPath: string) => memberPath.startsWith("Effect.run");

const EFFECT_OBJECT_FORM_CONSTRUCTORS = new Set(["Effect.try", "Effect.tryPromise"]);

const DEFERRING_EFFECT_FUNCTION = /^Effect\.(?!\w*Eager$)\w+$/;

const CURRIED_EFFECT_FUNCTIONS = new Set(["Effect.fn", "Effect.fnUntraced"]);

const isEffectCallee = (callee: AstNode | undefined): boolean =>
  DEFERRING_EFFECT_FUNCTION.test(spelledPathOf(callee)) ||
  (callee?.type === "CallExpression" && CURRIED_EFFECT_FUNCTIONS.has(spelledPathOf(callee.callee)));

const isCommandBodyCallee = (callee: AstNode | undefined) =>
  spelledPathOf(callee) === ("Command.make" satisfies EffectUiMember<"effect/ui", "Command">) ||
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
    EFFECT_OBJECT_FORM_CONSTRUCTORS.has(spelledPathOf(callee)),
  );

export const isDeferredByRuntime = (node: AstNode) =>
  isFunctionNode(node) &&
  (isDirectArgument(node, isEffectCallee) ||
    isDirectArgument(node, isCommandBodyCallee) ||
    isObjectFormEffectProperty(node));

export const isGlobalReference = (context: RuleContext, node: AstNode) =>
  isPropertyName(node)
    ? node.parent?.type === "MemberExpression" &&
      refersToGlobal(context, node.parent, node.name ?? "")
    : bindingOf(context, node) === undefined;

export const isBrowserGlobal = (context: RuleContext, node: AstNode) =>
  BROWSER_GLOBALS.has(node.name ?? "") && isGlobalReference(context, node);

export const isOwnerOfBrowserGlobal = (context: RuleContext, node: AstNode): boolean => {
  const { parent } = node;
  if (parent !== undefined && TRANSPARENT_NODES.has(parent.type)) {
    return isOwnerOfBrowserGlobal(context, parent);
  }
  return (
    parent?.type === "MemberExpression" &&
    parent.object === node &&
    parent.property?.type === "Identifier" &&
    isBrowserGlobal(context, parent.property)
  );
};

export const componentUpdateOf = (call: AstNode): AstNode | undefined => {
  const options = withoutAssertion(call.arguments?.[0]);
  const isComponentDefiner =
    call.callee?.type === "MemberExpression" &&
    call.callee.computed !== true &&
    ["make", "logic"].includes(call.callee.property?.name ?? "");
  return isComponentDefiner &&
    ["init", "view"].some((name) => propertyNamed(options, name) !== undefined)
    ? withoutAssertion(nodeOrUndefined(propertyNamed(options, "update")?.value))
    : undefined;
};

export const updateHandlersOf = (update: AstNode | undefined): AstNode[] =>
  propertiesOf(update).flatMap((property) => {
    const handler =
      property.type === "Property" ? withoutAssertion(nodeOrUndefined(property.value)) : undefined;
    return handler !== undefined && isFunctionNode(handler) ? [handler] : [];
  });

const expandedReturnsOf = (expression: AstNode | null | undefined): AstNode[] => {
  const node = withoutAssertion(expression ?? undefined);
  if (node === undefined) {
    return [];
  }
  if (node.type === "ConditionalExpression") {
    return [node.consequent, node.alternate].flatMap(expandedReturnsOf);
  }
  if (node.type === "LogicalExpression") {
    return [node.left, node.right].flatMap(expandedReturnsOf);
  }
  return node.type === "SequenceExpression"
    ? expandedReturnsOf((node.expressions ?? []).at(-1))
    : [node];
};

const returnStatementsIn = (node: AstNode): AstNode[] =>
  node.type === "ReturnStatement"
    ? [node]
    : childNodesOf(node)
        .filter((child) => !isNestedFunction(child))
        .flatMap(returnStatementsIn);

export const returnedExpressionsOf = (fn: AstNode): AstNode[] => {
  const body = nodeOrUndefined(fn.body);
  if (body?.type === "BlockStatement") {
    return returnStatementsIn(body).flatMap((statement) => expandedReturnsOf(statement.argument));
  }
  return expandedReturnsOf(body);
};

export const isModelBuiltOutsideStep = (context: RuleContext, expression: AstNode) =>
  expression.type === "ObjectExpression" ||
  (expression.type === "CallExpression" &&
    hasPathEndingWith(
      context,
      expression.callee,
      "UiStruct.evolve" satisfies EffectUiMember<"effect/ui", "UiStruct">,
    ));

export const commandServiceOptionsOf = (
  context: RuleContext,
  call: AstNode,
): AstNode | undefined =>
  call.callee?.type === "CallExpression" &&
  hasPathEndingWith(
    context,
    call.callee.callee,
    "Command.Service" satisfies EffectUiMember<"effect/ui", "Command">,
  )
    ? withoutAssertion(call.arguments?.[1])
    : undefined;

export const isFalse = (node: AstNode | undefined) =>
  node?.type === "Literal" && node.value === false;

export const bypassesRunners = (memberPath: string) =>
  isEffectRunPath(memberPath) || endsWithPath(memberPath, "HtmlScene.start");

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

export const listMapArgumentsOf = (call: AstNode): readonly AstNode[] =>
  isMethodCall(call, "map") && !SINGLE_VALUE_MAP_NAMESPACES.has(call.callee?.object?.name ?? "")
    ? (call.arguments ?? [])
    : [];

const chainSegmentsOf = (node: AstNode | undefined): readonly string[] => {
  switch (node?.type) {
    case "Identifier":
      return [node.name ?? ""];
    case "CallExpression":
      return chainSegmentsOf(node.callee);
    case "MemberExpression":
      return node.computed === true
        ? []
        : [...chainSegmentsOf(node.object), ...chainSegmentsOf(node.property)];
    default:
      return [];
  }
};

const ROW_ELEMENT_TAGS = new Set(["article", "div", "li", "section", "tr"]);

const elementBuiltBy = (context: RuleContext, expression: AstNode): AstNode =>
  expression.type === "CallExpression" && pathsOf(context, expression.callee).includes("View.build")
    ? (expression.arguments?.[0] ?? expression)
    : expression;

export const isUnkeyedRowElement = (context: RuleContext, expression: AstNode) => {
  const [root, tag, ...rest] = chainSegmentsOf(elementBuiltBy(context, expression));
  return root === "h" && ROW_ELEMENT_TAGS.has(tag ?? "") && !rest.includes("key");
};

const valueReferredBy = (context: RuleContext, node: AstNode | undefined): AstNode | undefined => {
  if (node?.type !== "Identifier") {
    return node;
  }
  const definition = bindingOf(context, node)?.definition;
  if (definition?.type === "Variable") {
    return nodeOrUndefined(definition.node.init);
  }
  return definition?.type === "FunctionName" ? definition.node : undefined;
};

export const elementsDrawnBy = (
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

export const indexKeysOf = (call: AstNode): readonly AstNode[] => {
  const callback = listMapArgumentsOf(call).find(isFunctionNode);
  const index = callback?.params?.[1];
  return callback === undefined || index?.type !== "Identifier"
    ? []
    : keyArgumentsIn(callback).filter((key) => mentionsIdentifier(key, index.name ?? ""));
};

const NOOP_MESSAGE_NAMES = new Set(["NoOp", "Noop", "NoOperation"]);

export const noopMessagesDeclaredBy = (call: AstNode, context: RuleContext): readonly AstNode[] =>
  hasPathEndingWith(context, call.callee, "UiSchema.TaggedEnum")
    ? propertiesOf(withoutAssertion(call.arguments?.[0])).filter((property) =>
        NOOP_MESSAGE_NAMES.has(propertyKeyNameOf(property) ?? ""),
      )
    : [];

const ROUTE_LITERAL_START = /^(\/|https?:\/\/)/;

const headOf = (node: AstNode | undefined): string | undefined => {
  if (node?.type === "BinaryExpression" && node.operator === "+") {
    return headOf(nodeOrUndefined(node.left));
  }
  return node?.type === "TemplateLiteral"
    ? stringOf({ type: "TemplateLiteral", quasis: (node.quasis ?? []).slice(0, 1) })
    : stringOf(node);
};

export const navigationsToWrittenRoute = (call: AstNode): readonly AstNode[] =>
  isMethodCall(call, "navigate") && ROUTE_LITERAL_START.test(headOf(call.arguments?.[0]) ?? "")
    ? [call]
    : [];

export const constructorDefaultsInRouteSearch = (
  call: AstNode,
  context: RuleContext,
): readonly AstNode[] => {
  const search = hasPathEndingWith(
    context,
    call.callee,
    "Route.make" satisfies EffectUiMember<"effect/ui", "Route">,
  )
    ? nodeOrUndefined(propertyNamed(withoutAssertion(call.arguments?.[1]), "search")?.value)
    : undefined;
  return search === undefined
    ? []
    : nodesWithin(
        search,
        (candidate) =>
          candidate.type === "CallExpression" &&
          hasPathEndingWith(context, candidate.callee, "Schema.withConstructorDefault"),
      );
};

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

export const preventDefaultInStreamOperator = (
  context: RuleContext,
  call: AstNode,
): readonly AstNode[] =>
  pathsOf(context, call.callee).some((path) => STREAM_OPERATOR_PATHS.has(path))
    ? (call.arguments ?? [])
        .map((argument) => valueReferredBy(context, argument))
        .filter((value) => value !== undefined)
        .filter(isNestedFunction)
        .flatMap(preventDefaultCallsIn)
    : [];

const isEffectCall = (context: RuleContext, call: AstNode, name: string) =>
  call.type === "CallExpression" && hasPathEndingWith(context, call.callee, `Effect.${name}`);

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

export const eagerAcquireReleases = (call: AstNode, context: RuleContext): readonly AstNode[] => {
  const acquire = withoutAssertion(call.arguments?.[0]);
  return isEffectCall(context, call, "acquireRelease") &&
    acquire !== undefined &&
    (isEffectCall(context, acquire, "succeed") ||
      (isEffectCall(context, acquire, "sync") && isThunkOfIdentifier(acquire)))
    ? [call]
    : [];
};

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

export const aliasedEffectModulesOf = (declaration: AstNode): readonly AstNode[] =>
  stringOf(declaration.source) === "effect" && declaration.importKind !== "type"
    ? (declaration.specifiers ?? []).filter(isAliasedEffectModule)
    : [];
