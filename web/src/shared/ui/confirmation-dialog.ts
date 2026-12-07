import { Match, Option, pipe, Schema } from "effect";
import { Command, Update } from "foldkit";
import type { Html, HtmlBuilder } from "foldkit/html";
import { defineTaggedUnion } from "foldkit/schema";

import {
  Dialog,
  type DialogContent,
  type DialogMessage,
  type DialogModel,
  dialogView,
  focusingAfterCloseDialog,
  isDialogVisible,
  isRequestedClose,
} from "./dialog-view";
import { FocusAfterClose, returnFocusToOpener } from "./focus-after-close";

export const Nothing = Schema.Struct({});
export const nothing: typeof Nothing.Type = {};

type Closed = Readonly<{ _tag: "Closed" }>;

type Confirming<Target, Draft> = Readonly<{ _tag: "Confirming"; target: Target; draft: Draft }>;

type Submitting<Target, Draft, Submitted> = Readonly<{
  _tag: "Submitting";
  target: Target;
  draft: Draft;
  submitted: Submitted;
}>;

type Closing<Target, Draft, Submitted, Report> = Readonly<{
  _tag: "Closing";
  target: Target;
  draft: Draft;
  maybeSubmitted: Option.Option<Submitted>;
  maybeReport: Option.Option<Report>;
  focusAfterClose: FocusAfterClose;
}>;

export type Confirmation<Target, Draft, Submitted, Report> = Readonly<{
  dialog: DialogModel;
  phase:
    | Closed
    | Confirming<Target, Draft>
    | Submitting<Target, Draft, Submitted>
    | Closing<Target, Draft, Submitted, Report>;
}>;

type PhaseSchemas<
  Target extends Schema.Top,
  Draft extends Schema.Top,
  Submitted extends Schema.Top,
  Report extends Schema.Top,
> = Readonly<{ target: Target; draft: Draft; submitted: Submitted; report: Report }>;

const closedConfirmation = (
  config: Readonly<{ id: string }>,
): Confirmation<never, never, never, never> => ({
  dialog: Dialog.init(config),
  phase: { _tag: "Closed" },
});

export const ConfirmationDialog = {
  Model: <
    Target extends Schema.Top,
    Draft extends Schema.Top,
    Submitted extends Schema.Top,
    Report extends Schema.Top,
  >(
    schemas: PhaseSchemas<Target, Draft, Submitted, Report>,
  ) =>
    Schema.Struct({
      dialog: Dialog.Model,
      phase: defineTaggedUnion({
        Closed: {},
        Confirming: { target: schemas.target, draft: schemas.draft },
        Submitting: { target: schemas.target, draft: schemas.draft, submitted: schemas.submitted },
        Closing: {
          target: schemas.target,
          draft: schemas.draft,
          maybeSubmitted: Schema.Option(schemas.submitted),
          maybeReport: Schema.Option(schemas.report),
          focusAfterClose: FocusAfterClose,
        },
      }),
    }),
  init: closedConfirmation,
};

type Context<Target, Draft, Submitted> = Readonly<{
  target: Target;
  draft: Draft;
  maybeSubmitted: Option.Option<Submitted>;
}>;

const contextOf = <Target, Draft, Submitted, Report>(
  confirmation: Confirmation<Target, Draft, Submitted, Report>,
): Option.Option<Context<Target, Draft, Submitted>> =>
  Match.valueTags(confirmation.phase, {
    Closed: () => Option.none(),
    Confirming: ({ target, draft }) =>
      Option.some({ target, draft, maybeSubmitted: Option.none() }),
    Submitting: ({ target, draft, submitted }) =>
      Option.some({ target, draft, maybeSubmitted: Option.some(submitted) }),
    Closing: ({ target, draft, maybeSubmitted }) => Option.some({ target, draft, maybeSubmitted }),
  });

const isSubmitting = <Target, Draft, Submitted, Report>(
  confirmation: Confirmation<Target, Draft, Submitted, Report>,
): boolean =>
  Option.exists(contextOf(confirmation), ({ maybeSubmitted }) => Option.isSome(maybeSubmitted));

const isVisible = <Target, Draft, Submitted, Report>(
  confirmation: Confirmation<Target, Draft, Submitted, Report>,
): boolean => isDialogVisible(confirmation.dialog);

type DialogContentWithoutBlock = Omit<DialogContent, "isClosingBlocked">;

const confirmationDialogView = <Message, Target, Draft, Submitted, Report>(
  confirmation: Confirmation<Target, Draft, Submitted, Report>,
  toParentMessage: (message: DialogMessage) => Message,
  content: DialogContentWithoutBlock,
  h: HtmlBuilder<Message>,
): Html =>
  dialogView(
    confirmation.dialog,
    toParentMessage,
    { ...content, isClosingBlocked: isSubmitting(confirmation) },
    h,
  );

export type Decision<Model, Draft, Submitted, Message, Requirements = never> =
  | Readonly<{
      _tag: "Submit";
      model?: Model;
      draft: Draft;
      submitted: Submitted;
      commands: Update.Commands<Message, Requirements>;
    }>
  | Readonly<{
      _tag: "Revise";
      draft: Draft;
      commands: Update.Commands<Message, Requirements>;
    }>;

export const submit = <Model, Draft, Submitted, Message, Requirements = never>(
  decision: Omit<
    Extract<Decision<Model, Draft, Submitted, Message, Requirements>, { _tag: "Submit" }>,
    "_tag"
  >,
): Decision<Model, Draft, Submitted, Message, Requirements> => ({ _tag: "Submit", ...decision });

export const revise = <Model, Draft, Submitted, Message, Requirements = never>(
  decision: Omit<
    Extract<Decision<Model, Draft, Submitted, Message, Requirements>, { _tag: "Revise" }>,
    "_tag"
  >,
): Decision<Model, Draft, Submitted, Message, Requirements> => ({ _tag: "Revise", ...decision });

type Settled<Target, Draft, Submitted, Report> = Readonly<{
  confirmation: Confirmation<Target, Draft, Submitted, Report>;
  dialogCommands: Update.Commands<DialogMessage>;
  maybeReport: Option.Option<Report>;
}>;

const settledOnceHidden = <Target, Draft, Submitted, Report>(
  confirmation: Confirmation<Target, Draft, Submitted, Report>,
  commands: Update.Commands<DialogMessage>,
): Settled<Target, Draft, Submitted, Report> => {
  const { dialog } = confirmation;
  const hidden = !isDialogVisible(dialog);
  const unsettled: Settled<Target, Draft, Submitted, Report> = {
    confirmation,
    dialogCommands: commands,
    maybeReport: Option.none(),
  };
  const settledAs = (
    phase: Confirmation<Target, Draft, Submitted, Report>["phase"],
    maybeReport: Option.Option<Report> = Option.none(),
    dialogCommands: Update.Commands<DialogMessage> = commands,
  ): Settled<Target, Draft, Submitted, Report> => ({
    confirmation: { dialog, phase },
    dialogCommands,
    maybeReport,
  });
  return Match.valueTags(confirmation.phase, {
    Closed: () => unsettled,
    Confirming: ({ target, draft }) => {
      if (hidden) {
        return settledAs({ _tag: "Closed" });
      }
      return dialog.isOpen
        ? unsettled
        : settledAs({
            _tag: "Closing",
            target,
            draft,
            maybeSubmitted: Option.none(),
            maybeReport: Option.none(),
            focusAfterClose: returnFocusToOpener,
          });
    },
    Submitting: () => unsettled,
    Closing: ({ maybeReport, focusAfterClose }) =>
      hidden
        ? settledAs(
            { _tag: "Closed" },
            maybeReport,
            focusingAfterCloseDialog(focusAfterClose, commands),
          )
        : unsettled,
  });
};

const throughDialog = <Target, Draft, Submitted, Report>(
  confirmation: Confirmation<Target, Draft, Submitted, Report>,
  step: (dialog: DialogModel) => Update.ReturnWithOutMessage<DialogModel, DialogMessage, unknown>,
): Settled<Target, Draft, Submitted, Report> => {
  const stepped = step(confirmation.dialog);
  return settledOnceHidden({ ...confirmation, dialog: stepped.model }, stepped.commands ?? []);
};

type Opening<Target, Draft, Model, Message, Requirements> = Readonly<{
  target: Target;
  draft: Draft;
  model?: Model;
  commands?: Update.Commands<Message, Requirements>;
}>;

type PartsOf<Model> =
  Model extends Readonly<{
    confirmation: Confirmation<infer Target, infer Draft, infer Submitted, infer Report>;
  }>
    ? Readonly<{ target: Target; draft: Draft; submitted: Submitted; report: Report }>
    : never;

export const confirmationFoldsOf =
  <
    Model extends Readonly<{ confirmation: Confirmation<Target, Draft, Submitted, Report> }>,
    Target = PartsOf<Model>["target"],
    Draft = PartsOf<Model>["draft"],
    Submitted = PartsOf<Model>["submitted"],
    Report = PartsOf<Model>["report"],
  >() =>
  <Message>(toDialogMessage: (fields: Readonly<{ message: DialogMessage }>) => Message) => {
    const toParentMessage = (message: DialogMessage): Message => toDialogMessage({ message });
    type Phase = Confirmation<Target, Draft, Submitted, Report>["phase"];
    type Return<Requirements = never> = Update.ReturnWithOutMessage<
      Model,
      Message,
      Report,
      Requirements
    >;
    type Unchanged = Readonly<{ model: Model }>;

    const write = (
      model: Model,
      confirmation: Confirmation<Target, Draft, Submitted, Report>,
    ): Model => ({ ...model, confirmation });

    const lift = <Requirements = never>(
      model: Model,
      settled: Settled<Target, Draft, Submitted, Report>,
      commands: Update.Commands<Message, Requirements> = [],
    ): Return<Requirements> =>
      pipe(
        {
          model: write(model, settled.confirmation),
          commands: [...Command.mapMessages(settled.dialogCommands, toParentMessage), ...commands],
        },
        Update.withOutMessage(Option.getOrUndefined(settled.maybeReport)),
      );

    const liftPhase = <Requirements = never>(
      model: Model,
      phase: Phase,
      commands?: Update.Commands<Message, Requirements>,
      into: Model = model,
    ): Return<Requirements> =>
      lift(
        into,
        {
          confirmation: { ...model.confirmation, phase },
          dialogCommands: [],
          maybeReport: Option.none(),
        },
        commands,
      );

    const liftConfirming = <Requirements = never>(
      model: Model,
      target: Target,
      draft: Draft,
      commands?: Update.Commands<Message, Requirements>,
    ): Return<Requirements> =>
      lift(
        model,
        settledOnceHidden(
          { ...model.confirmation, phase: { _tag: "Confirming", target, draft } },
          [],
        ),
        commands,
      );

    const phaseTagged = <Tag extends Phase["_tag"]>(
      model: Model,
      tag: Tag,
    ): Option.Option<Phase & Readonly<{ _tag: Tag }>> =>
      Match.value(model.confirmation.phase).pipe(
        Match.tag(tag, (matched) => Option.some(matched)),
        Match.orElse(() => Option.none()),
      );

    const inPhase = <Tag extends Phase["_tag"], Result>(
      model: Model,
      tag: Tag,
      next: (phase: Phase & Readonly<{ _tag: Tag }>) => Result,
    ): Result | Unchanged =>
      Option.match(phaseTagged(model, tag), { onNone: () => ({ model }), onSome: next });

    const closeSubmitting = (
      model: Model,
      maybeReport: Option.Option<Report>,
      focusAfterClose: FocusAfterClose,
    ): Return =>
      inPhase(model, "Submitting", ({ target, draft, submitted }) =>
        lift(
          model,
          throughDialog(
            {
              ...model.confirmation,
              phase: {
                _tag: "Closing",
                target,
                draft,
                maybeSubmitted: Option.some(submitted),
                maybeReport,
                focusAfterClose,
              },
            },
            Dialog.close,
          ),
        ),
      );

    const openFrom = <Requirements>(
      model: Model,
      opening: Opening<Target, Draft, Model, Message, Requirements>,
      maybeReport: Option.Option<Report>,
    ): Return<Requirements> => {
      const opened = throughDialog(model.confirmation, Dialog.open);
      return lift(
        opening.model ?? model,
        {
          ...opened,
          confirmation: {
            dialog: opened.confirmation.dialog,
            phase: { _tag: "Confirming", target: opening.target, draft: opening.draft },
          },
          maybeReport,
        },
        opening.commands,
      );
    };

    const isSubmittingModel = (model: Model): boolean => isSubmitting(model.confirmation);

    return {
      open: <Requirements = never>(
        model: Model,
        opening: Opening<Target, Draft, Model, Message, Requirements>,
      ): Return<Requirements> =>
        Match.value(model.confirmation.phase).pipe(
          Match.tag("Closed", () => openFrom(model, opening, Option.none())),
          Match.tag("Closing", ({ maybeReport }) => openFrom(model, opening, maybeReport)),
          Match.orElse(() => ({ model })),
        ),

      cancel: (model: Model): Return =>
        inPhase(model, "Confirming", () =>
          lift(model, throughDialog(model.confirmation, Dialog.close)),
        ),

      confirm: <Requirements = never>(
        model: Model,
        decide: (
          confirming: Readonly<{ target: Target; draft: Draft }>,
        ) => Decision<Model, Draft, Submitted, Message, Requirements>,
      ): Return<Requirements> =>
        inPhase(model, "Confirming", ({ target, draft }) =>
          Match.valueTags(decide({ target, draft }), {
            Submit: (decision) =>
              liftPhase(
                model,
                {
                  _tag: "Submitting",
                  target,
                  draft: decision.draft,
                  submitted: decision.submitted,
                },
                decision.commands,
                decision.model,
              ),
            Revise: (decision) => liftConfirming(model, target, decision.draft, decision.commands),
          }),
        ),

      reviseDraft: (model: Model, change: (draft: Draft) => Draft): Return =>
        inPhase(model, "Confirming", ({ target, draft }) =>
          liftPhase(model, { _tag: "Confirming", target, draft: change(draft) }),
        ),

      whileSubmitting: <Result>(
        model: Model,
        next: (
          submitting: Readonly<{ target: Target; draft: Draft; submitted: Submitted }>,
        ) => Result,
      ): Result | Unchanged =>
        inPhase(model, "Submitting", ({ target, draft, submitted }) =>
          next({ target, draft, submitted }),
        ),

      closeThen: (model: Model, report: Report, focusAfterClose: FocusAfterClose): Return =>
        closeSubmitting(model, Option.some(report), focusAfterClose),

      closeQuietly: (model: Model): Return =>
        closeSubmitting(model, Option.none(), returnFocusToOpener),

      returnToConfirming: <Requirements = never>(
        model: Model,
        change: (draft: Draft) => Draft,
        commands?: Update.Commands<Message, Requirements>,
      ): Return<Requirements> =>
        inPhase(model, "Submitting", ({ target, draft }) =>
          liftConfirming(model, target, change(draft), commands),
        ),

      fold: (model: Model, message: DialogMessage): Return =>
        isSubmittingModel(model) && isRequestedClose(message)
          ? { model }
          : lift(
              model,
              throughDialog(model.confirmation, (dialog) => Dialog.update(dialog, message)),
            ),

      isSubmitting: isSubmittingModel,

      isVisible: (model: Model): boolean => isVisible(model.confirmation),

      contextOf: (model: Model) => contextOf(model.confirmation),

      view: (model: Model, content: DialogContentWithoutBlock, h: HtmlBuilder<Message>): Html =>
        confirmationDialogView(model.confirmation, toParentMessage, content, h),
    };
  };
