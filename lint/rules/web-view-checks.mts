import {
  type AstNode,
  type Check,
  nodeOrUndefined,
  propertiesOf,
  propertyKeyNameOf,
  type RuleContext,
  stringOf,
  isMethodCall,
} from "../engine/ast.mts";
import { destructuredMembersOf, hasPathEndingWith, referentOf } from "../engine/referent.mts";
import { importTargetOf, matchesModule, moduleIdOf } from "../engine/paths.mts";

export const RAW_HTML_PROPERTY = /^(innerHTML|outerHTML|srcdoc)$/i;

export const ROUTER_KEEPING_TYPED_URL = "web/src/app/router-keeping-typed-url.ts";

export const CHILDREN_WITHOUT_EVENTS = ["AccountDeletion", "CopyResult"];

export const isArrowIgnoringArgument = (node: AstNode | undefined) =>
  node?.type === "ArrowFunctionExpression" &&
  ((node.params ?? []).length === 0 ||
    ((node.params ?? []).length === 1 && (node.params?.[0]?.name ?? "").startsWith("_")));

export const isTagRead = (context: RuleContext, node: AstNode | undefined) =>
  referentOf(context, node)?.segments.at(-1) === "_tag";

export const isRouteHrefCall = (node: AstNode | undefined) =>
  node?.type === "CallExpression" && isMethodCall(node, "href");

const isRouteHrefSchema = (context: RuleContext, node: AstNode | undefined) =>
  hasPathEndingWith(context, node, "RouteHref");

export const routeHrefMintedOutsideRouteHref: Check = (report, context) => ({
  MemberExpression: (node) => {
    if (isRouteHrefSchema(context, node.object)) {
      report(node);
    }
  },
  CallExpression: (node) => {
    if ((node.arguments ?? []).some((argument) => isRouteHrefSchema(context, argument))) {
      report(node);
    }
  },
  VariableDeclarator: (node) => {
    const init = nodeOrUndefined(node.init);
    if (
      init !== undefined &&
      destructuredMembersOf(node.id, init).length === 0 &&
      isRouteHrefSchema(context, init)
    ) {
      report(node);
    }
  },
});

export const writesOnEmit = (call: AstNode) =>
  propertiesOf(call.arguments?.[1]).some((property) => propertyKeyNameOf(property) === "onEmit");

export const PAGE_MODULE = "web/src/*/pages/*";

export const KEYED_BY_PROPS_MODULE = "web/src/app/keyed-by-props";

const isPageModule = (target: string) => matchesModule(moduleIdOf(target), PAGE_MODULE);

const importTargetedBy = (context: RuleContext, node: AstNode | undefined) => {
  const imported = referentOf(context, node)?.importedFrom;
  return (
    imported && {
      name: imported.name,
      target: importTargetOf(context.filename, imported.source),
    }
  );
};

const isKeyedByPropsSpread = (context: RuleContext, node: AstNode | undefined) => {
  const spread = node?.type === "SpreadElement" ? nodeOrUndefined(node.argument) : undefined;
  const imported =
    spread?.type === "CallExpression" ? importTargetedBy(context, spread.callee) : undefined;
  return imported?.name === "keyedByProps" && imported.target === KEYED_BY_PROPS_MODULE;
};

const isKeyedPageChildOptions = (context: RuleContext, options: AstNode | undefined) => {
  const properties = propertiesOf(options);
  const [first, second] = properties;
  const [spread, onEmit] = first?.type === "SpreadElement" ? [first, second] : [second, first];
  return (
    properties.length === 2 &&
    isKeyedByPropsSpread(context, spread) &&
    onEmit !== undefined &&
    propertyKeyNameOf(onEmit) === "onEmit" &&
    nodeOrUndefined(onEmit.value)?.type === "ObjectExpression"
  );
};

export const pageChildNotKeyedByProps: Check = (report, context) => ({
  ImportDeclaration: (node) => {
    if (isPageModule(importTargetOf(context.filename, stringOf(node.source) ?? ""))) {
      (node.specifiers ?? [])
        .filter((specifier) => specifier.type === "ImportNamespaceSpecifier")
        .forEach((specifier) => report(specifier));
    }
  },
  CallExpression: (node) => {
    const [, options] = node.arguments ?? [];
    const page = importTargetedBy(context, node.callee);
    if (
      page?.name.endsWith("Page") === true &&
      isPageModule(page.target) &&
      !isKeyedPageChildOptions(context, options)
    ) {
      report(node);
    }
  },
});
