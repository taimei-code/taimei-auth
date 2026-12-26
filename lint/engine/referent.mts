import {
  type AstNode,
  keyNameOf,
  memberNameOf,
  nodeOrUndefined,
  type RuleContext,
  type Scope,
  type ScopeDefinition,
  type ScopeVariable,
  spelledPathOf,
  stringOf,
  TRANSPARENT_NODES,
} from "./ast.mts";

export const importedNameOf = (specifier: AstNode): string | undefined => {
  if (specifier.type === "ImportDefaultSpecifier") return "default";
  const imported = specifier.type === "ExportSpecifier" ? specifier.local : specifier.imported;
  return imported?.name ?? stringOf(imported);
};

const isValueDefinition = ({ type }: ScopeDefinition) => type !== "Type";

const variableNamed = (scope: Scope | null, name: string): ScopeVariable | undefined => {
  if (scope === null) {
    return undefined;
  }
  const variable = scope.set.get(name);
  return variable !== undefined &&
    (variable.defs.length === 0 || variable.defs.some(isValueDefinition))
    ? variable
    : variableNamed(scope.upper, name);
};

type Referent = {
  readonly isGlobal: boolean;
  readonly segments: readonly string[];
  readonly importedFrom?: { readonly source: string; readonly name: string };
};

const localReferent = (segments: readonly string[]): Referent => ({ isGlobal: false, segments });

const VALUE_OF_UNKNOWN_ORIGIN = localReferent([""]);

const memberOf = (base: Referent, keys: readonly string[]): Referent =>
  keys.length === 0 ? base : { isGlobal: base.isGlobal, segments: [...base.segments, ...keys] };

const GLOBAL_OBJECTS = new Set(["globalThis", "window", "self"]);

const EFFECT_SOURCE = /^effect(?:\/([A-Z]\w*))?$/;

const referentOfModule = (source: string, localName: string | undefined): Referent => {
  const effect = EFFECT_SOURCE.exec(source);
  const name = effect === null ? localName : effect[1];
  return localReferent(name === undefined ? [] : [name]);
};

const referentOfImport = (definition: ScopeDefinition): Referent | undefined => {
  const source = stringOf(definition.parent?.source);
  if (definition.parent?.type !== "ImportDeclaration" || source === undefined) {
    return undefined;
  }
  const localName = definition.name.name ?? "";
  if (definition.node.type !== "ImportSpecifier") {
    return definition.node.type === "ImportDefaultSpecifier"
      ? localReferent([localName])
      : referentOfModule(source, localName);
  }
  const name = importedNameOf(definition.node) ?? localName;
  return {
    ...memberOf(referentOfModule(source, undefined), [name]),
    importedFrom: { source, name },
  };
};

const patternPropertiesOf = (pattern: AstNode | undefined): readonly AstNode[] =>
  pattern?.type === "ObjectPattern" ? (pattern.properties ?? []) : [];

const keysThrough = (property: AstNode, binding: AstNode): readonly string[] | undefined => {
  const below = keysTo(nodeOrUndefined(property.value), binding);
  const key = keyNameOf(property);
  return below === undefined || key === undefined ? undefined : [key, ...below];
};

const keysTo = (pattern: AstNode | undefined, binding: AstNode): readonly string[] | undefined => {
  if (pattern === binding) {
    return [];
  }
  if (pattern?.type === "AssignmentPattern") {
    return keysTo(pattern.left, binding);
  }
  return patternPropertiesOf(pattern)
    .map((property) => keysThrough(property, binding))
    .find((keys) => keys !== undefined);
};

type Binding = { readonly variable: ScopeVariable; readonly definition: ScopeDefinition };

export const bindingOf = (context: RuleContext, identifier: AstNode): Binding | undefined => {
  const variable = variableNamed(context.sourceCode.getScope(identifier), identifier.name ?? "");
  const definition = variable?.defs.find(isValueDefinition);
  return variable === undefined ||
    definition === undefined ||
    definition.type === "ImplicitGlobalVariable"
    ? undefined
    : { variable, definition };
};

const isRebound = ({ defs, references }: ScopeVariable) =>
  defs.filter(isValueDefinition).length > 1 ||
  references.some((reference) => reference.isWrite() && !reference.init);

const isRenamed = (keys: readonly string[], localName: string | undefined) =>
  keys.length > 0 && keys.at(-1) !== localName;

const patternsOf = ({ type, node }: ScopeDefinition): readonly (AstNode | undefined)[] => {
  if (type === "Variable") {
    return [node.id];
  }
  return type === "CatchClause" ? [nodeOrUndefined(node.param)] : (node.params ?? []);
};

const referentOfVariable = (
  context: RuleContext,
  { variable, definition }: Binding,
  visited: ReadonlySet<AstNode>,
): Referent | undefined => {
  const keys = patternsOf(definition)
    .map((pattern) => keysTo(pattern, definition.name))
    .find((found) => found !== undefined);
  if (keys === undefined || isRebound(variable) || visited.has(definition.name)) {
    return undefined;
  }
  const origin = referentOf(context, definition.node.init, new Set([...visited, definition.name]));
  const base =
    origin ?? (isRenamed(keys, definition.name.name) ? VALUE_OF_UNKNOWN_ORIGIN : undefined);
  return base === undefined ? undefined : memberOf(base, keys);
};

const referentOfIdentifier = (
  context: RuleContext,
  node: AstNode,
  visited: ReadonlySet<AstNode>,
): Referent => {
  const name = node.name ?? "";
  const binding = bindingOf(context, node);
  if (binding === undefined) {
    return { isGlobal: true, segments: GLOBAL_OBJECTS.has(name) ? [] : [name] };
  }
  const referent =
    binding.definition.type === "ImportBinding"
      ? referentOfImport(binding.definition)
      : referentOfVariable(context, binding, visited);
  return referent ?? localReferent([name]);
};

export const referentOf = (
  context: RuleContext,
  node: AstNode | null | undefined,
  visited: ReadonlySet<AstNode> = new Set(),
): Referent | undefined => {
  if (node === null || node === undefined) {
    return undefined;
  }
  if (TRANSPARENT_NODES.has(node.type)) {
    return referentOf(context, node.expression, visited);
  }
  if (node.type === "Identifier") {
    return referentOfIdentifier(context, node, visited);
  }
  if (node.type === "MetaProperty") {
    return localReferent([spelledPathOf(node)]);
  }
  if (node.type === "MemberExpression") {
    const name = memberNameOf(node);
    return name === undefined
      ? undefined
      : memberOf(referentOf(context, node.object, visited) ?? VALUE_OF_UNKNOWN_ORIGIN, [name]);
  }
  const imported =
    node.type === "AwaitExpression" && node.argument?.type === "ImportExpression"
      ? stringOf(node.argument.source)
      : undefined;
  return imported === undefined ? undefined : referentOfModule(imported, undefined);
};

export const pathsOf = (context: RuleContext, node: AstNode | undefined): readonly string[] => [
  spelledPathOf(node),
  referentOf(context, node)?.segments.join(".") ?? "",
];

export const endsWithPath = (fullPath: string, path: string) =>
  path.startsWith(".")
    ? fullPath.endsWith(path)
    : fullPath === path || fullPath.endsWith(`.${path}`);

export const hasPathEndingWith = (context: RuleContext, node: AstNode | undefined, path: string) =>
  pathsOf(context, node).some((each) => endsWithPath(each, path));

export const refersToGlobal = (context: RuleContext, node: AstNode | undefined, path: string) => {
  const referent = referentOf(context, node);
  return referent?.isGlobal === true && referent.segments.join(".") === path;
};

export const destructuredMembersOf = (pattern: AstNode | undefined, object: AstNode): AstNode[] => {
  if (pattern?.type === "AssignmentPattern") {
    return destructuredMembersOf(pattern.left, object);
  }
  return patternPropertiesOf(pattern).flatMap((property) => {
    const key = property.type === "Property" ? keyNameOf(property) : undefined;
    if (key === undefined) {
      return [];
    }
    const { range, start, end, loc } = property;
    const member: AstNode = {
      type: "MemberExpression",
      object,
      property: { type: "Identifier", name: key },
      computed: false,
      parent: property,
      extracted: true,
      range,
      start,
      end,
      loc,
    };
    return [member, ...destructuredMembersOf(nodeOrUndefined(property.value), member)];
  });
};
