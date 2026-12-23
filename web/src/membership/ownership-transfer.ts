import { Array, Effect, Layer, Option, Schema } from "effect";
import { Command, Component, UiSchema, View } from "effect/ui";
import { Html } from "effect/ui/html";

import { CompanyChangedSignal } from "../account/company-changed-signal";
import { PageOperations } from "../account/page-operations";
import { transportOutcomeTexts, unavailableText } from "../shared/failure-message";
import {
  contractFailure,
  messageOnFailure,
  UndistinguishedFailure,
} from "../shared/spa-contract-failure";
import { SpaHttpClient } from "../shared/spa-http-client";
import { Submission, submissionWhile } from "../shared/submission";
import { alertTextView, maybeAlertTextView } from "../shared/ui/alert-text-view";
import { buttonView } from "../shared/ui/button-view";
import { ConfirmationDialog, submit } from "../shared/ui/confirmation-dialog";
import { returnFocusToOpener } from "../shared/ui/focus-after-close";
import { focusOpener } from "../shared/ui/focus-target";
import { loadingStatusView } from "../shared/ui/icon-view";
import { memberLabel } from "./member-label";

const Candidate = Schema.Struct({ userId: Schema.String, label: Schema.String });
type Candidate = typeof Candidate.Type;

const Candidates = UiSchema.TaggedEnum({
  Loading: {},
  Failed: { failure: UndistinguishedFailure },
  Loaded: { candidates: Schema.Array(Candidate) },
});

const Draft = Schema.Struct({
  candidates: Candidates,
  maybeTransferFailure: Schema.Option(UndistinguishedFailure),
});
type Draft = typeof Draft.Type;

const Target = Schema.Struct({ companyId: Schema.String, companyName: Schema.String });

const Submitted = Schema.Struct({ userId: Schema.String });

const RequestFailure = contractFailure(["Unauthorized"]);

export const OwnershipTransferMessage = UiSchema.TaggedEnum({
  ShowedOpener: {},
  ClickedTransferOwnership: {},
  RequestedClose: {},
  SettledClose: {},
  SucceededLoadCandidates: { candidates: Schema.Array(Candidate) },
  FailedLoadCandidates: { failure: RequestFailure },
  ClickedTransfer: { candidate: Candidate },
  SucceededTransferOwnership: { memberLabel: Schema.String },
  FailedTransferOwnership: { failure: RequestFailure },
});
export type OwnershipTransferMessage = typeof OwnershipTransferMessage.Type;

export const OwnershipTransferEvents = UiSchema.TaggedEnum({
  TransferredOwnership: { memberLabel: Schema.String },
  RequiredSignIn: {},
});

export class LoadCandidates extends Command.Service<LoadCandidates>()("membership/LoadCandidates", {
  args: { companyId: Schema.String, selfUserId: Schema.String },
  success: OwnershipTransferMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* SpaHttpClient;
      return ({ companyId, selfUserId }) =>
        client.membership.list({ params: { companyId } }).pipe(
          Effect.map(({ members }) =>
            OwnershipTransferMessage.SucceededLoadCandidates({
              candidates: members
                .filter((member) => member.user_id !== selfUserId)
                .map((member) => ({ userId: member.user_id, label: memberLabel(member) })),
            }),
          ),
          messageOnFailure({
            failure: RequestFailure,
            asUnexpected: ["Forbidden"],
            toMessage: (failure) => OwnershipTransferMessage.FailedLoadCandidates({ failure }),
          }),
        );
    }),
  );
}

export class TransferOwnership extends Command.Service<TransferOwnership>()(
  "membership/TransferOwnership",
  {
    args: { companyId: Schema.String, candidate: Candidate },
    success: OwnershipTransferMessage,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* SpaHttpClient;
      const companyChanged = yield* CompanyChangedSignal;
      return ({ companyId, candidate }) =>
        companyChanged
          .raisedIfPageLeft(
            client.membership.transferOwnership({
              params: { companyId },
              payload: { to_user_id: candidate.userId },
            }),
            () => true,
          )
          .pipe(
            Effect.as(
              OwnershipTransferMessage.SucceededTransferOwnership({ memberLabel: candidate.label }),
            ),
            messageOnFailure({
              failure: RequestFailure,
              asUnexpected: [
                "Forbidden",
                "NotFound",
                "InvalidArgument",
                "AlreadyOwner",
                "LastOwner",
              ],
              toMessage: (failure) => OwnershipTransferMessage.FailedTransferOwnership({ failure }),
            }),
          );
    }),
  );
}

const TRANSFER_FAILURE_TEXTS = transportOutcomeTexts("オーナー委譲に失敗しました。");

const OPENER_NAME = "ownership-transfer-opener";

const CANDIDATES_UNAVAILABLE = "メンバーの取得に失敗しました。";

const loadingDraft: Draft = {
  candidates: Candidates.Loading(),
  maybeTransferFailure: Option.none(),
};

const OwnershipTransferModel = Schema.Struct({
  confirmation: ConfirmationDialog.Model({ target: Target, draft: Draft, submitted: Submitted }),
});
type OwnershipTransferModel = typeof OwnershipTransferModel.Type;

type RowState = Readonly<{ maybeSubmittedUserId: Option.Option<string>; isBlocked: boolean }>;

const candidateRowView = (
  h: Html.H<OwnershipTransferMessage>,
  candidate: Candidate,
  { maybeSubmittedUserId, isBlocked }: RowState,
): View.Element<OwnershipTransferMessage> =>
  View.build(
    h.div
      .key(candidate.userId)
      .class("flex items-center justify-between rounded-md border border-border px-3 py-2 text-sm"),
    [
      h.span.children(candidate.label),
      buttonView(h, {
        label: "委譲",
        type: "button",
        look: "primarySmall",
        submission: submissionWhile(Option.contains(maybeSubmittedUserId, candidate.userId)),
        isBlocked: Option.isSome(maybeSubmittedUserId) || isBlocked,
        onClick: OwnershipTransferMessage.ClickedTransfer({ candidate }),
      }),
    ],
  );

const candidatesView = (
  h: Html.H<OwnershipTransferMessage>,
  candidates: typeof Candidates.Type,
  state: RowState,
): View.Element<OwnershipTransferMessage> =>
  Candidates.match(candidates, {
    Loading: () => loadingStatusView(h, "読み込み中…"),
    Failed: ({ failure }) => alertTextView(h, unavailableText(CANDIDATES_UNAVAILABLE, failure)),
    Loaded: ({ candidates: loaded }) =>
      Array.match(loaded, {
        onEmpty: () =>
          View.build(h.p.class("py-4 text-sm text-muted-foreground"), [
            "委譲できるメンバーがいません。先にメンバーを招待してください。",
          ]),
        onNonEmpty: (rows) =>
          View.build(
            h.div.class("space-y-2"),
            rows.map((candidate) => candidateRowView(h, candidate, state)),
          ),
      }),
  });

export const OwnershipTransferNoDeps = Html.component({
  name: "OwnershipTransfer",
  props: Schema.Struct({
    companyId: Schema.String,
    companyName: Schema.String,
    selfUserId: Schema.String,
    showsOpener: Schema.Boolean,
  }),
  model: OwnershipTransferModel,
  message: OwnershipTransferMessage,
  events: OwnershipTransferEvents,
  reads: {
    operations: {
      provider: PageOperations,
      report: ({ confirmation }: OwnershipTransferModel) =>
        ConfirmationDialog.isSubmitting(confirmation),
    },
  },
}).make({
  init: () => ({ confirmation: ConfirmationDialog.init }),
  onPropsChange: ({ showsOpener }, previous) =>
    showsOpener && !previous.showsOpener ? OwnershipTransferMessage.ShowedOpener() : undefined,
  update: {
    ShowedOpener: ($) => $.run(focusOpener(OPENER_NAME)),
    ClickedTransferOwnership: ($) =>
      ConfirmationDialog.stepped(
        ConfirmationDialog.open($.model.confirmation, {
          target: { companyId: $.props.companyId, companyName: $.props.companyName },
          draft: loadingDraft,
          commands: [
            LoadCandidates.make({
              companyId: $.props.companyId,
              selfUserId: $.props.selfUserId,
            }),
          ],
        }),
        (confirmation) => $.evolve({ confirmation }),
      ),
    RequestedClose: ($) =>
      ConfirmationDialog.stepped(ConfirmationDialog.cancel($.model.confirmation), (confirmation) =>
        $.evolve({ confirmation }),
      ),
    SettledClose: ($) =>
      ConfirmationDialog.stepped(ConfirmationDialog.settle($.model.confirmation), (confirmation) =>
        $.evolve({ confirmation }),
      ),
    SucceededLoadCandidates: ($, { candidates }) =>
      ConfirmationDialog.stepped(
        ConfirmationDialog.reviseDraft($.model.confirmation, (draft) => ({
          ...draft,
          candidates: Candidates.Loaded({ candidates }),
        })),
        (confirmation) => $.evolve({ confirmation }),
      ),
    FailedLoadCandidates: ($, { failure }) =>
      failure === "Unauthorized"
        ? $.emit(OwnershipTransferEvents.RequiredSignIn())
        : ConfirmationDialog.stepped(
            ConfirmationDialog.reviseDraft($.model.confirmation, (draft) => ({
              ...draft,
              candidates: Candidates.Failed({ failure }),
            })),
            (confirmation) => $.evolve({ confirmation }),
          ),
    ClickedTransfer: ($, { candidate }) =>
      $.reads.operations.isCompanyChanging
        ? $.model
        : ConfirmationDialog.stepped(
            ConfirmationDialog.confirm($.model.confirmation, ({ target, draft }) =>
              submit({
                draft: { ...draft, maybeTransferFailure: Option.none() },
                submitted: { userId: candidate.userId },
                commands: [TransferOwnership.make({ companyId: target.companyId, candidate })],
              }),
            ),
            (confirmation) => $.evolve({ confirmation }),
          ),
    SucceededTransferOwnership: ($, { memberLabel: transferredTo }) =>
      ConfirmationDialog.stepped(
        ConfirmationDialog.closeThen(
          $.model.confirmation,
          OwnershipTransferEvents.TransferredOwnership({ memberLabel: transferredTo }),
          returnFocusToOpener,
        ),
        (confirmation) => $.evolve({ confirmation }),
        (event) => event,
      ),
    FailedTransferOwnership: ($, { failure }) =>
      Option.getOrElse(
        ConfirmationDialog.whileSubmitting($.model.confirmation, () =>
          failure === "Unauthorized"
            ? $.emit(OwnershipTransferEvents.RequiredSignIn())
            : ConfirmationDialog.stepped(
                ConfirmationDialog.returnToConfirming($.model.confirmation, (draft) => ({
                  ...draft,
                  maybeTransferFailure: Option.some(failure),
                })),
                (confirmation) => $.evolve({ confirmation }),
              ),
        ),
        () => $.model,
      ),
  },
  view: (h, { confirmation }) =>
    View.build(h.div.class("contents"), [
      h.props.showsOpener &&
        buttonView(h, {
          label: "オーナーを委譲",
          type: "button",
          look: "outlineSmall",
          submission: Submission.Idle(),
          isBlocked: false,
          openerName: OPENER_NAME,
          onClick: OwnershipTransferMessage.ClickedTransferOwnership(),
        }),
      ConfirmationDialog.view(h, confirmation, {
        key: "ownership-transfer",
        title: "オーナーを委譲",
        description: Option.match(ConfirmationDialog.contextOf(confirmation), {
          onNone: () => "",
          onSome: ({ target }) =>
            `「${target.companyName}」のオーナーを別のメンバーに委譲します。あなたは管理者になります。`,
        }),
        body: Option.match(ConfirmationDialog.contextOf(confirmation), {
          onNone: () => [],
          onSome: ({ draft, maybeSubmitted }) => [
            candidatesView(h, draft.candidates, {
              maybeSubmittedUserId: Option.map(maybeSubmitted, ({ userId }) => userId),
              isBlocked: h.reads.operations.isCompanyChanging,
            }),
            maybeAlertTextView(
              h,
              Option.map(draft.maybeTransferFailure, (failure) => TRANSFER_FAILURE_TEXTS[failure]),
            ),
          ],
        }),
        onRequestClose: OwnershipTransferMessage.RequestedClose(),
        onClosed: OwnershipTransferMessage.SettledClose(),
      }),
    ]),
});

export const OwnershipTransfer = OwnershipTransferNoDeps.pipe(
  Component.provide(Layer.mergeAll(LoadCandidates.layer, TransferOwnership.layer)),
);
