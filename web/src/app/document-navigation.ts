import { Effect, Layer, Schema } from "effect";
import { Command } from "effect/ui";

import {
  leaveSpaAfterAccountDeleted,
  leaveSpaTo,
  leaveSpaToCompanySignup,
  leaveSpaToReauthentication,
  leaveSpaToSignIn,
  loadDocument,
} from "../shared/leave-spa";

export class LoadDocument extends Command.Service<LoadDocument>()("app/LoadDocument", {
  args: { href: Schema.String },
}) {
  static readonly layer = this.toLayer(({ href }) => Effect.sync(() => loadDocument(href)));
}

export class ReplaceDocument extends Command.Service<ReplaceDocument>()("app/ReplaceDocument", {
  args: { href: Schema.String },
}) {
  static readonly layer = this.toLayer(({ href }) => Effect.sync(() => leaveSpaTo(href)));
}

export class LeaveToSignIn extends Command.Service<LeaveToSignIn>()("app/LeaveToSignIn", {}) {
  static readonly layer = this.toLayer(() => Effect.sync(leaveSpaToSignIn));
}

export class LeaveToReauthentication extends Command.Service<LeaveToReauthentication>()(
  "app/LeaveToReauthentication",
  {},
) {
  static readonly layer = this.toLayer(() => Effect.sync(leaveSpaToReauthentication));
}

export class LeaveAfterAccountDeleted extends Command.Service<LeaveAfterAccountDeleted>()(
  "app/LeaveAfterAccountDeleted",
  {},
) {
  static readonly layer = this.toLayer(() => Effect.sync(leaveSpaAfterAccountDeleted));
}

export class LeaveToCompanySignup extends Command.Service<LeaveToCompanySignup>()(
  "app/LeaveToCompanySignup",
  {},
) {
  static readonly layer = this.toLayer(() => Effect.sync(leaveSpaToCompanySignup));
}

export const DocumentNavigation = Layer.mergeAll(
  LoadDocument.layer,
  ReplaceDocument.layer,
  LeaveToSignIn.layer,
  LeaveToReauthentication.layer,
  LeaveAfterAccountDeleted.layer,
  LeaveToCompanySignup.layer,
);
