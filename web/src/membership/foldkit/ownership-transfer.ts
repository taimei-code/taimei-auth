import { Array, Effect, Option, Schema } from "effect";
import { Command, Submodel, Update } from "foldkit";
import type { Html, HtmlBuilder } from "foldkit/html";
import { defineMessageUnion } from "foldkit/message";
import { defineTaggedUnion } from "foldkit/schema";

import {
  forThisRequest,
  PageRequestFields,
  firstPageRequest,
  pageRequestOf,
  withNextPageRequest,
} from "../../shared/page-request";
import { transportOutcomeTexts, unavailableText } from "../../shared/failure-message";
import {
  contractFailure,
  messageOnFailure,
  UndistinguishedFailure,
} from "../../shared/spa-contract-failure";
import { SpaHttpClient } from "../../shared/spa-http-client";
import { submissionWhile } from "../../shared/foldkit/submission";
import { ACCOUNT_PAGE_TITLE_ID } from "../../shared/ui/account-page-title-id";
import { alertTextView } from "../../shared/foldkit/ui/alert-text-view";
import { buttonView } from "../../shared/foldkit/ui/button-view";
import {
  ConfirmationDialog,
  confirmationFoldsOf,
  submit,
} from "../../shared/foldkit/ui/confirmation-dialog";
import { moveFocusTo } from "../../shared/foldkit/ui/focus-after-close";
import { Dialog } from "../../shared/foldkit/ui/dialog-view";
import { loadingStatusView } from "../../shared/foldkit/ui/icon-view";
import { memberLabel } from "../member-label";

const Candidate = Schema.Struct({ userId: Schema.String, label: Schema.String });
type Candidate = typeof Candidate.Type;

const Target = Schema.Struct({
  companyId: Schema.String,
  companyName: Schema.String,
  selfUserId: Schema.String,
});
export type Target = typeof Target.Type;

const Candidates = defineTaggedUnion({
  Loading: {},
  Failed: { failure: UndistinguishedFailure },
  Loaded: { candidates: Schema.Array(Candidate) },
});
type Candidates = typeof Candidates.Type;

const Draft = Schema.Struct({
  candidates: Candidates,
  maybeTransferFailure: Schema.Option(UndistinguishedFailure),
});
type Draft = typeof Draft.Type;

const Submitted = Schema.Struct({ userId: Schema.String });

export const OutMessage = defineMessageUnion({
  TransferredOwnership: { memberLabel: Schema.String },
  RequiredSignIn: {},
});
export type OutMessage = typeof OutMessage.Type;

export const Model = Schema.Struct({
  confirmation: ConfirmationDialog.Model({
    target: Target,
    draft: Draft,
    submitted: Submitted,
    report: OutMessage,
  }),
  ...PageRequestFields,
});
export type Model = typeof Model.Type;

const RequestFailure = contractFailure(["Unauthorized"]);

export const Message = defineMessageUnion({
  GotDialogMessage: { message: Dialog.Message },
  SucceededLoadCandidates: { ...PageRequestFields, candidates: Schema.Array(Candidate) },
  FailedLoadCandidates: { ...PageRequestFields, failure: RequestFailure },
  ClickedTransfer: { candidate: Candidate },
  SucceededTransferOwnership: { ...PageRequestFields, memberLabel: Schema.String },
  FailedTransferOwnership: { ...PageRequestFields, failure: RequestFailure },
});
export type Message = typeof Message.Type;

const isTransferredOwnership = Schema.is(Message.SucceededTransferOwnership);

export const visitOfCompanyChange = (message: Message): Option.Option<number> =>
  isTransferredOwnership(message) ? Option.some(message.visit) : Option.none();

const TRANSFER_FAILURE_TEXTS = transportOutcomeTexts("オーナー委譲に失敗しました。");

const CANDIDATES_UNAVAILABLE = "メンバーの取得に失敗しました。";

export const LoadCandidates = Command.define("LoadCandidates", {
  args: { ...PageRequestFields, target: Target },
  messages: [Message.SucceededLoadCandidates, Message.FailedLoadCandidates],
  execute: ({ target, ...request }) =>
    Effect.gen(function* () {
      const client = yield* SpaHttpClient;
      const { members } = yield* client.membership.list({
        params: { companyId: target.companyId },
      });
      return Message.SucceededLoadCandidates({
        ...request,
        candidates: members
          .filter((member) => member.user_id !== target.selfUserId)
          .map((member) => ({ userId: member.user_id, label: memberLabel(member) })),
      });
    }).pipe(
      messageOnFailure({
        failure: RequestFailure,
        asUnexpected: ["Forbidden"],
        toMessage: (failure) => Message.FailedLoadCandidates({ ...request, failure }),
      }),
    ),
});

export const TransferOwnership = Command.define("TransferOwnership", {
  args: { ...PageRequestFields, companyId: Schema.String, candidate: Candidate },
  messages: [Message.SucceededTransferOwnership, Message.FailedTransferOwnership],
  execute: ({ companyId, candidate, ...request }) =>
    Effect.gen(function* () {
      const client = yield* SpaHttpClient;
      yield* client.membership.transferOwnership({
        params: { companyId },
        payload: { to_user_id: candidate.userId },
      });
      return Message.SucceededTransferOwnership({ ...request, memberLabel: candidate.label });
    }).pipe(
      messageOnFailure({
        failure: RequestFailure,
        asUnexpected: ["Forbidden", "NotFound", "InvalidArgument", "AlreadyOwner", "LastOwner"],
        toMessage: (failure) => Message.FailedTransferOwnership({ ...request, failure }),
      }),
    ),
});

const DIALOG_ID = "ownership-transfer-dialog";

const loadingDraft: Draft = {
  candidates: Candidates.Loading(),
  maybeTransferFailure: Option.none(),
};

export const init = (visit: number): Model => ({
  ...firstPageRequest(visit),
  confirmation: ConfirmationDialog.init({ id: DIALOG_ID }),
});

type UpdateReturn = Update.ReturnWithOutMessage<Model, Message, OutMessage, SpaHttpClient>;

const confirmationFolds = confirmationFoldsOf<Model>()<Message>(Message.GotDialogMessage);

export const { isSubmitting } = confirmationFolds;

export const open = (model: Model, target: Target): UpdateReturn => {
  const requested = withNextPageRequest(model);
  return confirmationFolds.open(model, {
    model: requested,
    target,
    draft: loadingDraft,
    commands: [LoadCandidates({ ...pageRequestOf(requested), target })],
  });
};

const startTransfer = (model: Model, candidate: Candidate): UpdateReturn =>
  confirmationFolds.confirm(model, ({ target, draft }) => {
    const requested = withNextPageRequest(model);
    return submit({
      model: requested,
      draft: { ...draft, maybeTransferFailure: Option.none() },
      submitted: { userId: candidate.userId },
      commands: [
        TransferOwnership({
          ...pageRequestOf(requested),
          companyId: target.companyId,
          candidate,
        }),
      ],
    });
  });

export const update = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    GotDialogMessage: ({ message: dialogMessage }) => confirmationFolds.fold(model, dialogMessage),
    SucceededLoadCandidates: (loaded) =>
      forThisRequest(model, loaded, () =>
        confirmationFolds.reviseDraft(model, (draft) => ({
          ...draft,
          candidates: Candidates.Loaded({ candidates: loaded.candidates }),
        })),
      ),
    FailedLoadCandidates: ({ failure, ...request }) =>
      forThisRequest(model, request, () =>
        failure === "Unauthorized"
          ? { model, outMessage: OutMessage.RequiredSignIn() }
          : confirmationFolds.reviseDraft(model, (draft) => ({
              ...draft,
              candidates: Candidates.Failed({ failure }),
            })),
      ),
    ClickedTransfer: ({ candidate }) => startTransfer(model, candidate),
    SucceededTransferOwnership: (transferred) =>
      forThisRequest(model, transferred, () =>
        confirmationFolds.closeThen(
          model,
          OutMessage.TransferredOwnership({ memberLabel: transferred.memberLabel }),
          moveFocusTo(ACCOUNT_PAGE_TITLE_ID),
        ),
      ),
    FailedTransferOwnership: ({ failure, ...request }) =>
      forThisRequest(model, request, () =>
        failure === "Unauthorized"
          ? { model, outMessage: OutMessage.RequiredSignIn() }
          : confirmationFolds.returnToConfirming(model, (draft) => ({
              ...draft,
              maybeTransferFailure: Option.some(failure),
            })),
      ),
  });

const candidateRowView = (
  model: Model,
  isBlocked: boolean,
  maybeSubmittedUserId: Option.Option<string>,
  candidate: Candidate,
  h: HtmlBuilder<Message>,
): Html =>
  h.keyed("div")(
    candidate.userId,
    [
      h.Class(
        "flex items-center justify-between rounded-md border border-border px-3 py-2 text-sm",
      ),
    ],
    [
      h.span([], [candidate.label]),
      buttonView(
        {
          label: "委譲",
          type: "button",
          look: "primarySmall",
          submission: submissionWhile(Option.contains(maybeSubmittedUserId, candidate.userId)),
          isBlocked: isSubmitting(model) || isBlocked,
          onClick: Message.ClickedTransfer({ candidate }),
        },
        h,
      ),
    ],
  );

const candidatesView = (
  model: Model,
  isBlocked: boolean,
  maybeSubmittedUserId: Option.Option<string>,
  candidates: Candidates,
  h: HtmlBuilder<Message>,
): Html =>
  Candidates.match(candidates, {
    Loading: () => loadingStatusView("読み込み中…", h),
    Failed: ({ failure }) => alertTextView(unavailableText(CANDIDATES_UNAVAILABLE, failure), h),
    Loaded: ({ candidates: loaded }) =>
      Array.match(loaded, {
        onEmpty: () =>
          h.p(
            [h.Class("py-4 text-sm text-muted-foreground")],
            ["委譲できるメンバーがいません。先にメンバーを招待してください。"],
          ),
        onNonEmpty: (rows) =>
          h.div(
            [h.Class("space-y-2")],
            rows.map((candidate) =>
              candidateRowView(model, isBlocked, maybeSubmittedUserId, candidate, h),
            ),
          ),
      }),
  });

type ViewInputs = Readonly<{ isBlocked: boolean }>;

export const view = Submodel.defineView<Model, Message, ViewInputs>((model, { isBlocked }, h) => {
  const maybeContext = confirmationFolds.contextOf(model);
  return confirmationFolds.view(
    model,
    {
      title: "オーナーを委譲",
      description: Option.match(maybeContext, {
        onNone: () => "",
        onSome: ({ target: { companyName } }) =>
          `「${companyName}」のオーナーを別のメンバーに委譲します。あなたは管理者になります。`,
      }),
      body: Option.match(maybeContext, {
        onNone: () => [],
        onSome: ({ draft, maybeSubmitted }) => [
          candidatesView(
            model,
            isBlocked,
            Option.map(maybeSubmitted, ({ userId }) => userId),
            draft.candidates,
            h,
          ),
          ...Option.match(draft.maybeTransferFailure, {
            onNone: () => [],
            onSome: (failure) => [alertTextView(TRANSFER_FAILURE_TEXTS[failure], h)],
          }),
        ],
      }),
    },
    h,
  );
});
