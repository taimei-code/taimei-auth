import {
  type AstNode,
  calleeNameOf,
  type Check,
  enclosing,
  propertyKeyNameOf,
  spelledPathOf,
  stringOf,
} from "../engine/ast.mts";
import { hasPathEndingWith } from "../engine/referent.mts";
import type { Effect } from "effect";
import type { announcedChanges } from "../../web/src/account/announced-changes.ts";
import type { SpaHttpClient, TransportFailure } from "../../web/src/shared/spa-http-client.ts";

export const ANNOUNCED_CHANGES = "web/src/account/announced-changes.ts";

export const MFA_CHANGES = "web/src/mfa/mfa-changes.ts";

export const PASSKEY_CHANGES = "web/src/passkey/passkey-changes.ts";

export const SPA_HTTP_CLIENT_MODULE = "web/src/shared/spa-http-client";

type Requests = Effect.Success<typeof announcedChanges> & SpaHttpClient["Service"];

type RequestName = {
  [Group in keyof Requests]: `${Group}.${keyof Requests[Group] & string}`;
}[keyof Requests];

export const COMPANY_OPERATIONS = [
  "company.add",
  "company.update",
  "company.delete",
  "membership.transferOwnership",
  "membership.removeOwn",
  "membership.removeOther",
  "membership.changeRole",
  "invitation.create",
  "invitation.revoke",
] as const satisfies readonly RequestName[];

export const caughtTagsOf = (call: AstNode): readonly (string | undefined)[] | undefined => {
  const name = calleeNameOf(call.callee);
  const [first] = call.arguments ?? [];
  if (name === "catchTags") {
    return first?.type === "ObjectExpression"
      ? (first.properties ?? []).map(propertyKeyNameOf)
      : [undefined];
  }
  if (name === "catchTag") {
    return (first?.type === "ArrayExpression" ? (first.elements ?? []) : [first]).map(stringOf);
  }
  return name === "catchReason" || name === "catchReasons" ? [stringOf(first)] : undefined;
};

const TRANSPORT_FAILURE_TAGS = {
  AuthClientFailed: true,
  HttpClientError: true,
  SchemaError: true,
} as const satisfies Record<TransportFailure["_tag"], true>;

export const isSettledElsewhere = (tag: string | undefined) =>
  tag === undefined || Object.hasOwn(TRANSPORT_FAILURE_TAGS, tag);

const enclosingUpdateHandler = (node: AstNode) =>
  enclosing(node, ({ params }) => params?.[0]?.name === "$");

const enclosingClassName = (node: AstNode) =>
  enclosing(node, ({ type }) => type === "ClassDeclaration")?.id?.name;

export const companyOperationOutsideExclusion: Check = (report, context) => {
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
      reportsOperating ||= calleeNameOf(node.callee) === "reportingOperations";
      if (
        COMPANY_OPERATIONS.some((endpoint) => hasPathEndingWith(context, node.callee, endpoint))
      ) {
        requests.push(node);
      }
      if (spelledPathOf(node.callee).endsWith(".make")) {
        issues.push(node);
      }
    },
    MemberExpression: (node) => {
      if (
        node.extracted !== true &&
        /^\$\.reads\.\w+\.isCompanyChanging$/.test(spelledPathOf(node))
      ) {
        handlersReadingCompanyChanging.add(enclosingUpdateHandler(node));
      }
    },
    "Program:exit": () => {
      for (const request of requests) {
        const command = enclosingClassName(request);
        const issuesOfCommand = issues.filter(
          ({ callee }) => command !== undefined && spelledPathOf(callee) === `${command}.make`,
        );
        if (!reportsOperating || issuesOfCommand.length === 0) {
          report(request);
        } else {
          issuesOfCommand.filter((issue) => !isGuarded(issue)).forEach((issue) => report(issue));
        }
      }
    },
  };
};
