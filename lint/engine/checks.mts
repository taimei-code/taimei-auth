import {
  type AstNode,
  type Check,
  isMethodCall,
  nodeOrUndefined,
  propertyKeyNameOf,
  type RuleContext,
  stringOf,
} from "./ast.mts";
import { refersToGlobal } from "./referent.mts";

export type FoundInCall = (call: AstNode, context: RuleContext) => readonly (AstNode | undefined)[];

export const onCall =
  (find: FoundInCall): Check =>
  (report, context) => ({
    CallExpression: (node) => {
      for (const found of find(node, context)) {
        if (found !== undefined) {
          report(found);
        }
      }
    },
  });

export type WrittenAttribute = {
  readonly name: string;
  readonly value: AstNode | undefined;
  readonly node: AstNode;
};

const attributesWrittenBy = (call: AstNode): readonly WrittenAttribute[] => {
  const [first, second] = call.arguments ?? [];
  if (isMethodCall(call, "attr")) {
    const name = stringOf(first)?.toLowerCase();
    return name === undefined ? [] : [{ name, value: second, node: call }];
  }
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

export const attributeWritten = (reports: (attribute: WrittenAttribute) => boolean): Check =>
  onCall((call) =>
    attributesWrittenBy(call)
      .filter(reports)
      .map((attribute) => attribute.node),
  );

export const currentDateCall: Check = (report, context) => {
  const callsGlobalDate = ({ callee }: AstNode) => refersToGlobal(context, callee, "Date");
  return {
    NewExpression: (node) => {
      if (node.arguments?.length === 0 && callsGlobalDate(node)) {
        report(node);
      }
    },
    CallExpression: (node) => {
      if (callsGlobalDate(node)) {
        report(node);
      }
    },
  };
};
