import { Dialog as FoldkitDialog } from "@foldkit/ui";
import { identity, Option, pipe, Predicate, Schema } from "effect";
import { Update } from "foldkit";
import type { Html, HtmlBuilder } from "foldkit/html";
import { X } from "lucide";

import { dialogClassNames } from "./class-names";
import {
  FocusAfterClose,
  focusingAfterCommandNamed,
  returnFocusToOpener,
} from "./focus-after-close";
import { iconView } from "../foldkit/ui/icon-view";

type DialogInitConfig = Omit<FoldkitDialog.InitConfig, "isAnimated">;

export const Dialog = {
  Model: FoldkitDialog.Model,
  Message: FoldkitDialog.Message,
  init: (config: DialogInitConfig) => FoldkitDialog.init({ ...config, isAnimated: true }),
  ShowDialog: FoldkitDialog.ShowDialog,
  CloseDialog: FoldkitDialog.CloseDialog,
  AcquireResources: FoldkitDialog.AcquireResources,
  ReleaseDialogResources: FoldkitDialog.ReleaseDialogResources,
  update: FoldkitDialog.update,
  open: FoldkitDialog.open,
  close: FoldkitDialog.close,
};
export type DialogModel = FoldkitDialog.Model;
export type DialogMessage = FoldkitDialog.Message;

export type ReportingDialogModel<OutMessage> = DialogModel &
  Readonly<{
    maybeOutMessageAfterClose: Option.Option<OutMessage>;
    focusAfterClose: FocusAfterClose;
  }>;

export const ReportingDialog = {
  Model: <OutMessage extends Schema.Top>(outMessage: OutMessage) =>
    Schema.Struct({
      ...FoldkitDialog.Model.fields,
      maybeOutMessageAfterClose: Schema.Option(outMessage),
      focusAfterClose: FocusAfterClose,
    }),
  init: (config: DialogInitConfig): ReportingDialogModel<never> => ({
    ...Dialog.init(config),
    maybeOutMessageAfterClose: Option.none(),
    focusAfterClose: returnFocusToOpener,
  }),
};

export const focusingAfterCloseDialog = <Message, Requirements>(
  focusAfterClose: FocusAfterClose,
  commands: Update.Commands<Message, Requirements>,
): Update.Commands<Message, Requirements> =>
  focusingAfterCommandNamed(FoldkitDialog.CloseDialog.name, focusAfterClose, commands);

export type DialogContent = Readonly<{
  title: string;
  description: string;
  body: ReadonlyArray<Html>;
  isClosingBlocked: boolean;
}>;

export const dialogView = <Message>(
  model: DialogModel,
  toParentMessage: (message: DialogMessage) => Message,
  content: DialogContent,
  h: HtmlBuilder<Message>,
): Html =>
  h.submodel({
    slotId: model.id,
    model,
    view: FoldkitDialog.view,
    viewInputs: {
      hasDescription: true,
      toView: ({ dialog, backdrop, panel, title, description, closeButton, isVisible }) =>
        h.dialog(
          [...dialog],
          isVisible
            ? [
                h.div([...backdrop, h.Class(dialogClassNames.overlay)]),
                h.div(
                  [
                    ...panel,
                    ...(model.isOpen ? [] : [h.Inert(true)]),
                    h.Class(dialogClassNames.content),
                  ],
                  [
                    h.div(
                      [h.Class(dialogClassNames.header)],
                      [
                        h.h2([...title, h.Class(dialogClassNames.title)], [content.title]),
                        h.p(
                          [...description, h.Class(dialogClassNames.description)],
                          [content.description],
                        ),
                      ],
                    ),
                    ...content.body,
                    h.button(
                      [
                        ...closeButton,
                        h.Disabled(content.isClosingBlocked),
                        h.Class(dialogClassNames.close),
                      ],
                      [iconView(X, h), h.span([h.Class("sr-only")], ["閉じる"])],
                    ),
                  ],
                ),
              ]
            : [],
        ),
    },
    toParentMessage,
  });

export const dialogFooterView = <Message>(
  children: ReadonlyArray<Html>,
  h: HtmlBuilder<Message>,
): Html => h.div([h.Class(dialogClassNames.footer)], children);

export const isDialogVisible = (dialog: DialogModel): boolean =>
  dialog.isOpen ||
  dialog.animation.transitionState === "LeaveStart" ||
  dialog.animation.transitionState === "LeaveAnimating";

const isDialogModel = Schema.is(FoldkitDialog.Model);

const visibleDialogsIn = (discarded: unknown): ReadonlyArray<DialogModel> => {
  if (!Predicate.isObjectOrArray(discarded)) {
    return [];
  }
  if (isDialogModel(discarded)) {
    return isDialogVisible(discarded) ? [discarded] : [];
  }
  return Object.values(discarded).flatMap(visibleDialogsIn);
};

export const releaseDialogsIn = (discarded: unknown) =>
  visibleDialogsIn(discarded).map(({ id }) => FoldkitDialog.ReleaseDialogResources({ id }));

const isReportingDialogModel = Schema.is(ReportingDialog.Model(Schema.Unknown));

const isClosingWithReport = Schema.is(
  Schema.Struct({
    phase: Schema.TaggedStruct("Closing", { maybeReport: Schema.Option(Schema.Unknown) }),
  }),
);

const holdsReport = (node: object): boolean =>
  (isReportingDialogModel(node) &&
    isDialogVisible(node) &&
    Option.isSome(node.maybeOutMessageAfterClose)) ||
  (isClosingWithReport(node) && Option.isSome(node.phase.maybeReport));

export const hasHeldReportIn = (discarded: unknown): boolean =>
  Predicate.isObjectOrArray(discarded) &&
  (holdsReport(discarded) || Object.values(discarded).some(hasHeldReportIn));

type ModelWithDialog = Readonly<{ dialog: DialogModel }>;

type ModelWithReportingDialog<OutMessage> = Readonly<{
  dialog: ReportingDialogModel<OutMessage>;
}>;

type DialogFoldsConfig<Model, Message> = Readonly<{
  toParentMessage: (message: DialogMessage) => Message;
  whenClosed?: (model: Model) => Model;
  isClosingBlocked: (model: Model) => boolean;
}>;

type HeldReport<Model, OutMessage> = Readonly<{
  read: (model: Model) => Option.Option<OutMessage>;
  readFocusAfterClose: (model: Model) => FocusAfterClose;
  write: (
    model: Model,
    maybeOutMessage: Option.Option<OutMessage>,
    focusAfterClose: FocusAfterClose,
  ) => Model;
}>;

export const isRequestedClose = Schema.is(FoldkitDialog.Message.RequestedClose);

const isClosing = (dialog: DialogModel): boolean => !dialog.isOpen && isDialogVisible(dialog);

const dialogFoldsHolding = <Model extends ModelWithDialog, Message, OutMessage>(
  config: DialogFoldsConfig<Model, Message>,
  held: HeldReport<Model, OutMessage>,
) => {
  type DialogReturn = Update.ReturnWithOutMessage<Model, Message, OutMessage>;
  const child = {
    read: (model: Model) => Option.some(model.dialog),
    write: (model: Model, nextDialog: DialogModel): Model => ({
      ...model,
      dialog: { ...model.dialog, ...nextDialog },
    }),
    toParentMessage: config.toParentMessage,
    foldOutMessage: FoldkitDialog.OutMessage.match<Update.Step<Model, Message>>({
      Opened: () => (model) => ({ model }),
      Closed: () => (model) => ({ model }),
    }),
  };
  const foldDialog = Update.foldChild({ ...child, update: FoldkitDialog.update });
  const open = Update.foldChildStep({ ...child, update: FoldkitDialog.open });
  const close = Update.foldChildStep({ ...child, update: FoldkitDialog.close });
  const settledAfterClose = (model: Model): Model =>
    held.write((config.whenClosed ?? identity)(model), Option.none(), returnFocusToOpener);
  const settleOnceHidden =
    (wasClosing: boolean): Update.Step<Model, Message> =>
    (stepModel) => ({
      model:
        !isDialogVisible(stepModel.dialog) && (wasClosing || Option.isSome(held.read(stepModel)))
          ? settledAfterClose(stepModel)
          : stepModel,
    });
  const reportOnceHidden = (
    dialogStepped: Update.Return<Model, Message>,
    maybeOutMessage: Option.Option<OutMessage>,
    focusAfterClose: FocusAfterClose,
  ): DialogReturn => {
    const isReporting =
      !isDialogVisible(dialogStepped.model.dialog) && Option.isSome(maybeOutMessage);
    return pipe(
      isReporting && dialogStepped.commands !== undefined
        ? {
            ...dialogStepped,
            commands: focusingAfterCloseDialog(focusAfterClose, dialogStepped.commands),
          }
        : dialogStepped,
      Update.withOutMessage(isReporting ? maybeOutMessage.value : undefined),
    );
  };
  const holding = (model: Model, outMessage: OutMessage, focusAfterClose: FocusAfterClose): Model =>
    held.write(model, Option.some(outMessage), focusAfterClose);
  return {
    fold: (model: Model, message: DialogMessage): DialogReturn =>
      config.isClosingBlocked(model) && isRequestedClose(message)
        ? { model }
        : reportOnceHidden(
            Update.combine(model, [foldDialog(message), settleOnceHidden(isClosing(model.dialog))]),
            held.read(model),
            held.readFocusAfterClose(model),
          ),
    open: (model: Model): DialogReturn =>
      isClosing(model.dialog)
        ? pipe(
            open(settledAfterClose(model)),
            Update.withOutMessage(Option.getOrUndefined(held.read(model))),
          )
        : open(model),
    close,
    reportAfterClose: (
      model: Model,
      outMessage: OutMessage,
      focusAfterClose: FocusAfterClose,
    ): DialogReturn =>
      reportOnceHidden(
        settleOnceHidden(false)(holding(model, outMessage, focusAfterClose)),
        Option.some(outMessage),
        focusAfterClose,
      ),
  };
};

export const reportingDialogFoldsOf =
  <OutMessage>() =>
  <Model extends ModelWithReportingDialog<OutMessage>, Message>(
    config: DialogFoldsConfig<Model, Message>,
  ) =>
    dialogFoldsHolding<Model, Message, OutMessage>(config, {
      read: (model) => model.dialog.maybeOutMessageAfterClose,
      readFocusAfterClose: (model) => model.dialog.focusAfterClose,
      write: (model, maybeOutMessageAfterClose, focusAfterClose) => ({
        ...model,
        dialog: { ...model.dialog, maybeOutMessageAfterClose, focusAfterClose },
      }),
    });
