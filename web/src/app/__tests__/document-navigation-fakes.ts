import { Effect, Layer } from "effect";

import {
  LeaveAfterAccountDeleted,
  LeaveToCompanySignup,
  LeaveToReauthentication,
  LeaveToSignIn,
  ReplaceDocument,
} from "../document-navigation";

export type DocumentLeft =
  | Readonly<{ _tag: "ReplaceDocument"; href: string }>
  | Readonly<{
      _tag:
        | "LeaveToSignIn"
        | "LeaveToCompanySignup"
        | "LeaveToReauthentication"
        | "LeaveAfterAccountDeleted";
    }>;

export const recordingDocumentNavigation = (record: (left: DocumentLeft) => void) => {
  const recorded = (left: DocumentLeft) => Effect.sync(() => record(left));
  return Layer.mergeAll(
    ReplaceDocument.toLayer(({ href }) => recorded({ _tag: "ReplaceDocument", href })),
    LeaveToSignIn.toLayer(() => recorded({ _tag: "LeaveToSignIn" })),
    LeaveToCompanySignup.toLayer(() => recorded({ _tag: "LeaveToCompanySignup" })),
    LeaveToReauthentication.toLayer(() => recorded({ _tag: "LeaveToReauthentication" })),
    LeaveAfterAccountDeleted.toLayer(() => recorded({ _tag: "LeaveAfterAccountDeleted" })),
  );
};
