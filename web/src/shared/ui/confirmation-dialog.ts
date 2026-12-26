import { Data, Option, Schema } from "effect";
import type { Command, Component, View } from "effect/ui";
import { UiSchema } from "effect/ui";
import type { Html } from "effect/ui/html";

import { Submission, submissionWhile } from "../submission";
import { buttonView } from "./button-view";
import { type DialogViewConfig, dialogFooterView, dialogView } from "./dialog-view";
import { commandsAfterClose, FocusAfterClose, returnFocusToOpener } from "./focus-after-close";

type Closed = Readonly<{ _tag: "Closed" }>;

type Confirming<Target, Draft> = Readonly<{ _tag: "Confirming"; target: Target; draft: Draft }>;

type Submitting<Target, Draft, Submitted> = Readonly<{
  _tag: "Submitting";
  target: Target;
  draft: Draft;
  submitted: Submitted;
}>;

type Closing<Target, Draft, Submitted> = Readonly<{
  _tag: "Closing";
  target: Target;
  draft: Draft;
  maybeSubmitted: Option.Option<Submitted>;
  focusAfterClose: FocusAfterClose;
}>;

export type Confirmation<Target, Draft, Submitted> =
  | Closed
  | Confirming<Target, Draft>
  | Submitting<Target, Draft, Submitted>
  | Closing<Target, Draft, Submitted>;

interface ConfirmationDefinition extends Data.TaggedEnum.WithGenerics<3> {
  readonly taggedEnum: Confirmation<this["A"], this["B"], this["C"]>;
}

const Phase = Data.taggedEnum<ConfirmationDefinition>();

type Decision<Draft, Submitted, Cmd> = Data.TaggedEnum<{
  Submit: {
    readonly draft: Draft;
    readonly submitted: Submitted;
    readonly commands: ReadonlyArray<Cmd>;
  };
  Revise: { readonly draft: Draft; readonly commands: ReadonlyArray<Cmd> };
}>;

interface DecisionDefinition extends Data.TaggedEnum.WithGenerics<3> {
  readonly taggedEnum: Decision<this["A"], this["B"], this["C"]>;
}

const Choice = Data.taggedEnum<DecisionDefinition>();

export const submit = <Draft, Submitted, Cmd = never>(
  decision: Readonly<{ draft: Draft; submitted: Submitted; commands: ReadonlyArray<Cmd> }>,
): Data.TaggedEnum.Value<Decision<Draft, Submitted, Cmd>, "Submit"> => Choice.Submit(decision);

export const revise = <Draft, Cmd = never>(
  decision: Readonly<{ draft: Draft; commands: ReadonlyArray<Cmd> }>,
): Data.TaggedEnum.Value<Decision<Draft, never, Cmd>, "Revise"> => Choice.Revise(decision);

type Context<Target, Draft, Submitted> = Readonly<{
  target: Target;
  draft: Draft;
  maybeSubmitted: Option.Option<Submitted>;
}>;

type ConfirmationStep<Model, Msg, Events, R, L, Target, Draft, Submitted> = Component.Step<
  Model,
  Msg,
  Events,
  R,
  L
> &
  Readonly<{ model: Readonly<{ confirmation: Confirmation<Target, Draft, Submitted> }> }>;

type OwnCommand<Msg> = Command.Command<Msg | Component.Noop, unknown>;

const written = <
  Model,
  Msg,
  Events,
  R,
  L,
  Target,
  Draft,
  Submitted,
  Cmd extends OwnCommand<Msg> = never,
>(
  step: ConfirmationStep<Model, Msg, Events, R, L, Target, Draft, Submitted>,
  confirmation: Confirmation<Target, Draft, Submitted>,
  effects: Readonly<{ commands?: ReadonlyArray<Cmd>; events?: ReadonlyArray<Events> }> = {},
): Component.Step<Model, Msg, Events, R | Command.Requirements<Cmd>, L> =>
  step
    .set({ ...step.model, confirmation })
    .run(...(effects.commands ?? []))
    .emit(...(effects.events ?? []));

const contextOf = <Target, Draft, Submitted>(
  confirmation: Confirmation<Target, Draft, Submitted>,
): Option.Option<Context<Target, Draft, Submitted>> =>
  Phase.$match(confirmation, {
    Closed: () => Option.none(),
    Confirming: ({ target, draft }) =>
      Option.some({ target, draft, maybeSubmitted: Option.none() }),
    Submitting: ({ target, draft, submitted }) =>
      Option.some({ target, draft, maybeSubmitted: Option.some(submitted) }),
    Closing: ({ target, draft, maybeSubmitted }) => Option.some({ target, draft, maybeSubmitted }),
  });

const isSubmitting = <Target, Draft, Submitted>(
  confirmation: Confirmation<Target, Draft, Submitted>,
): boolean =>
  Phase.$match(confirmation, {
    Closed: () => false,
    Confirming: () => false,
    Submitting: () => true,
    Closing: ({ maybeSubmitted }) => Option.isSome(maybeSubmitted),
  });

const isOpen = <Target, Draft, Submitted>(
  confirmation: Confirmation<Target, Draft, Submitted>,
): boolean =>
  Phase.$match(confirmation, {
    Closed: () => false,
    Confirming: () => true,
    Submitting: () => true,
    Closing: () => false,
  });

const whileConfirming = <Model, Msg, Events, R, L, Target, Draft, Submitted, Next>(
  step: ConfirmationStep<Model, Msg, Events, R, L, Target, Draft, Submitted>,
  next: (confirming: Readonly<{ target: Target; draft: Draft }>) => Next,
): Next | Component.Step<Model, Msg, Events, R, L> => {
  const { confirmation } = step.model;
  if (!Phase.$is("Confirming")(confirmation)) {
    return step;
  }
  const { target, draft } = confirmation;
  return next({ target, draft });
};

const whileSubmitting = <Model, Msg, Events, R, L, Target, Draft, Submitted, Next>(
  step: ConfirmationStep<Model, Msg, Events, R, L, Target, Draft, Submitted>,
  next: (submitting: Readonly<{ target: Target; draft: Draft; submitted: Submitted }>) => Next,
): Next | Component.Step<Model, Msg, Events, R, L> => {
  const { confirmation } = step.model;
  if (!Phase.$is("Submitting")(confirmation)) {
    return step;
  }
  const { target, draft, submitted } = confirmation;
  return next({ target, draft, submitted });
};

const closeSubmitting = <Model, Msg, Events, R, L, Target, Draft, Submitted>(
  step: ConfirmationStep<Model, Msg, Events, R, L, Target, Draft, Submitted>,
  events: ReadonlyArray<Events>,
  focusAfterClose: FocusAfterClose,
) =>
  whileSubmitting(step, ({ target, draft, submitted }) => {
    const maybeSubmitted = Option.some(submitted);
    return written(step, Phase.Closing({ target, draft, maybeSubmitted, focusAfterClose }), {
      events,
    });
  });

type SignInRequest = Readonly<{ _tag: "RequiredSignIn" }>;

const isOtherThanSessionExpiry = <Failure extends string>(
  failure: Failure,
): failure is Exclude<Failure, "Unauthorized"> => failure !== "Unauthorized";

const closeMessages = {
  RequestedCloseConfirmation: {},
  SettledConfirmationClose: {},
} as const;

const CloseMessage = UiSchema.TaggedEnum(closeMessages);

type CloseMessage = typeof CloseMessage.Type;

const closeHandlers = {
  RequestedCloseConfirmation: <Model, Msg, Events, L, Target, Draft, Submitted>(
    step: ConfirmationStep<Model, Msg, Events, never, L, Target, Draft, Submitted>,
    _message: Data.TaggedEnum.Value<CloseMessage, "RequestedCloseConfirmation">,
  ) =>
    whileConfirming(step, ({ target, draft }) =>
      written(
        step,
        Phase.Closing({
          target,
          draft,
          maybeSubmitted: Option.none(),
          focusAfterClose: returnFocusToOpener,
        }),
      ),
    ),
  SettledConfirmationClose: <Model, Msg, Events, L, Target, Draft, Submitted>(
    step: ConfirmationStep<Model, Msg, Events, never, L, Target, Draft, Submitted>,
    _message: Data.TaggedEnum.Value<CloseMessage, "SettledConfirmationClose">,
  ) => {
    const { confirmation } = step.model;
    return Phase.$is("Closing")(confirmation)
      ? written(step, Phase.Closed(), {
          commands: commandsAfterClose(confirmation.focusAfterClose),
        })
      : step;
  },
};

const footerView = <M, Target, Draft, Submitted>(
  h: Html.H<M | CloseMessage>,
  confirmation: Confirmation<Target, Draft, Submitted>,
  action: View.Element<M | CloseMessage>,
  isCancelAlsoBlocked = false,
): View.Element<M | CloseMessage> =>
  dialogFooterView(h, [
    buttonView(h, {
      label: "キャンセル",
      type: "button",
      look: "outlineInline",
      submission: Submission.Idle(),
      isBlocked: isSubmitting(confirmation) || isCancelAlsoBlocked,
      onClick: CloseMessage.RequestedCloseConfirmation(),
    }),
    action,
  ]);

const init: Confirmation<never, never, never> = Phase.Closed();

export const ConfirmationDialog = {
  Model: <Target extends Schema.Top, Draft extends Schema.Top, Submitted extends Schema.Top>(
    schemas: Readonly<{ target: Target; draft: Draft; submitted: Submitted }>,
  ) =>
    UiSchema.TaggedEnum({
      Closed: {},
      Confirming: { target: schemas.target, draft: schemas.draft },
      Submitting: { target: schemas.target, draft: schemas.draft, submitted: schemas.submitted },
      Closing: {
        target: schemas.target,
        draft: schemas.draft,
        maybeSubmitted: Schema.Option(schemas.submitted),
        focusAfterClose: FocusAfterClose,
      },
    }),

  init,

  closeMessages,

  closeHandlers,

  open: <Model, Msg, Events, R, L, Target, Draft, Submitted, Cmd extends OwnCommand<Msg> = never>(
    step: ConfirmationStep<Model, Msg, Events, R, L, Target, Draft, Submitted>,
    opening: Readonly<{ target: Target; draft: Draft; commands?: ReadonlyArray<Cmd> }>,
  ) =>
    isOpen(step.model.confirmation)
      ? step
      : written(step, Phase.Confirming({ target: opening.target, draft: opening.draft }), {
          commands: opening.commands ?? [],
        }),

  confirm: <
    Model,
    Msg,
    Events,
    R,
    L,
    Target,
    Draft,
    Submitted,
    Decided extends Decision<Draft, Submitted, OwnCommand<Msg>>,
  >(
    step: ConfirmationStep<Model, Msg, Events, R, L, Target, Draft, Submitted>,
    decide: (confirming: Readonly<{ target: Target; draft: Draft }>) => Decided,
  ) =>
    whileConfirming(step, ({ target, draft }) => {
      const decision = decide({ target, draft });
      const commands: ReadonlyArray<Decided["commands"][number]> = decision.commands;
      return written(
        step,
        Choice.$match(decision, {
          Submit: ({ draft: decided, submitted }) =>
            Phase.Submitting({ target, draft: decided, submitted }),
          Revise: ({ draft: decided }) => Phase.Confirming({ target, draft: decided }),
        }),
        { commands },
      );
    }),

  reviseDraft: <Model, Msg, Events, R, L, Target, Draft, Submitted>(
    step: ConfirmationStep<Model, Msg, Events, R, L, Target, Draft, Submitted>,
    change: (draft: Draft) => Draft,
  ) =>
    whileConfirming(step, ({ target, draft }) =>
      written(step, Phase.Confirming({ target, draft: change(draft) })),
    ),

  whileSubmitting,

  closeThen: <Model, Msg, Events, R, L, Target, Draft, Submitted>(
    step: ConfirmationStep<Model, Msg, Events, R, L, Target, Draft, Submitted>,
    event: NoInfer<Exclude<Events, SignInRequest>>,
    focusAfterClose: FocusAfterClose,
  ) => closeSubmitting(step, [event], focusAfterClose),

  whenRefused: <Model, Msg, Events, R, L, Target, Draft, Submitted, Failure extends string, Next>(
    step: ConfirmationStep<Model, Msg, Events, R, L, Target, Draft, Submitted>,
    failure: Failure,
    {
      signIn,
      otherwise,
    }: Readonly<{
      signIn: NoInfer<Extract<Events, SignInRequest>>;
      otherwise: (failure: Exclude<Failure, "Unauthorized">) => Next;
    }>,
  ) =>
    whileSubmitting(step, () =>
      isOtherThanSessionExpiry(failure) ? otherwise(failure) : step.emit(signIn),
    ),

  closeQuietly: <Model, Msg, Events, R, L, Target, Draft, Submitted>(
    step: ConfirmationStep<Model, Msg, Events, R, L, Target, Draft, Submitted>,
  ) => closeSubmitting(step, [], returnFocusToOpener),

  returnToConfirming: <
    Model,
    Msg,
    Events,
    R,
    L,
    Target,
    Draft,
    Submitted,
    Cmd extends OwnCommand<Msg> = never,
  >(
    step: ConfirmationStep<Model, Msg, Events, R, L, Target, Draft, Submitted>,
    change: (draft: Draft) => Draft,
    commands?: ReadonlyArray<Cmd>,
  ) =>
    whileSubmitting(step, ({ target, draft }) =>
      written(step, Phase.Confirming({ target, draft: change(draft) }), {
        commands: commands ?? [],
      }),
    ),

  isSubmitting,

  isOpen,

  contextOf,

  footerView,

  view: <M, Target, Draft, Submitted>(
    h: Html.H<M | CloseMessage>,
    confirmation: Confirmation<Target, Draft, Submitted>,
    {
      description,
      body = [],
      confirm,
      ...config
    }: Readonly<{
      key: string;
      title: string;
      description: string | ((target: Target) => string);
      body?: DialogViewConfig<M | CloseMessage>["body"];
      confirm?: Readonly<{
        label: string;
        onClick: M;
        isBlocked: boolean;
        isCancelAlsoBlocked?: boolean;
      }>;
    }>,
  ): View.Node<M | CloseMessage> =>
    dialogView(h, {
      ...config,
      description:
        typeof description === "string"
          ? description
          : Option.match(contextOf(confirmation), {
              onNone: () => "",
              onSome: ({ target }) => description(target),
            }),
      body: [
        ...body,
        confirm &&
          footerView(
            h,
            confirmation,
            buttonView(h, {
              ...confirm,
              type: "button",
              look: "destructive",
              submission: submissionWhile(isSubmitting(confirmation)),
            }),
            confirm.isCancelAlsoBlocked,
          ),
      ],
      open: isOpen(confirmation),
      isClosingBlocked: isSubmitting(confirmation),
      onRequestClose: CloseMessage.RequestedCloseConfirmation(),
      onClosed: CloseMessage.SettledConfirmationClose(),
    }),
};
