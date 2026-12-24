import { Data, Option, Schema } from "effect";
import type { Command, Component, View } from "effect/ui";
import { UiSchema } from "effect/ui";
import type { Html } from "effect/ui/html";

import { type DialogViewConfig, dialogView } from "./dialog-view";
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

const closingFrom = <Target, Draft, Submitted>(
  context: Context<Target, Draft, Submitted>,
  focusAfterClose: FocusAfterClose,
): Confirmation<Target, Draft, Submitted> => Phase.Closing({ ...context, focusAfterClose });

const closeSubmitting = <Model, Msg, Events, R, L, Target, Draft, Submitted>(
  step: ConfirmationStep<Model, Msg, Events, R, L, Target, Draft, Submitted>,
  events: ReadonlyArray<Events>,
  focusAfterClose: FocusAfterClose,
) =>
  Phase.$match(step.model.confirmation, {
    Closed: () => step,
    Confirming: () => step,
    Submitting: ({ target, draft, submitted }) =>
      written(
        step,
        closingFrom({ target, draft, maybeSubmitted: Option.some(submitted) }, focusAfterClose),
        { events },
      ),
    Closing: () => step,
  });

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
    Phase.$match(step.model.confirmation, {
      Closed: () => step,
      Confirming: ({ target, draft }) =>
        written(
          step,
          closingFrom({ target, draft, maybeSubmitted: Option.none() }, returnFocusToOpener),
        ),
      Submitting: () => step,
      Closing: () => step,
    }),
  SettledConfirmationClose: <Model, Msg, Events, L, Target, Draft, Submitted>(
    step: ConfirmationStep<Model, Msg, Events, never, L, Target, Draft, Submitted>,
    _message: Data.TaggedEnum.Value<CloseMessage, "SettledConfirmationClose">,
  ) =>
    Phase.$match(step.model.confirmation, {
      Closed: () => step,
      Confirming: () => step,
      Submitting: () => step,
      Closing: ({ focusAfterClose }) =>
        written(step, Phase.Closed(), { commands: commandsAfterClose(focusAfterClose) }),
    }),
};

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
  ) => {
    const opened = () =>
      written(step, Phase.Confirming({ target: opening.target, draft: opening.draft }), {
        commands: opening.commands ?? [],
      });
    return Phase.$match(step.model.confirmation, {
      Closed: opened,
      Confirming: () => step,
      Submitting: () => step,
      Closing: opened,
    });
  },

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
    Phase.$match(step.model.confirmation, {
      Closed: () => step,
      Confirming: ({ target, draft }) => {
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
      },
      Submitting: () => step,
      Closing: () => step,
    }),

  reviseDraft: <Model, Msg, Events, R, L, Target, Draft, Submitted>(
    step: ConfirmationStep<Model, Msg, Events, R, L, Target, Draft, Submitted>,
    change: (draft: Draft) => Draft,
  ) =>
    Phase.$match(step.model.confirmation, {
      Closed: () => step,
      Confirming: ({ target, draft }) =>
        written(step, Phase.Confirming({ target, draft: change(draft) })),
      Submitting: () => step,
      Closing: () => step,
    }),

  whileSubmitting: <Model, Msg, Events, R, L, Target, Draft, Submitted, Next>(
    step: ConfirmationStep<Model, Msg, Events, R, L, Target, Draft, Submitted>,
    next: (submitting: Readonly<{ target: Target; draft: Draft; submitted: Submitted }>) => Next,
  ): Next | Component.Step<Model, Msg, Events, R, L> => {
    const { confirmation } = step.model;
    if (!Phase.$is("Submitting")(confirmation)) {
      return step;
    }
    const { target, draft, submitted } = confirmation;
    return next({ target, draft, submitted });
  },

  closeThen: <Model, Msg, Events, R, L, Target, Draft, Submitted>(
    step: ConfirmationStep<Model, Msg, Events, R, L, Target, Draft, Submitted>,
    event: NoInfer<Events>,
    focusAfterClose: FocusAfterClose,
  ) => closeSubmitting(step, [event], focusAfterClose),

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
    Phase.$match(step.model.confirmation, {
      Closed: () => step,
      Confirming: () => step,
      Submitting: ({ target, draft }) =>
        written(step, Phase.Confirming({ target, draft: change(draft) }), {
          commands: commands ?? [],
        }),
      Closing: () => step,
    }),

  isSubmitting,

  isOpen,

  contextOf,

  view: <M, Target, Draft, Submitted>(
    h: Html.H<M | CloseMessage>,
    confirmation: Confirmation<Target, Draft, Submitted>,
    config: Omit<
      DialogViewConfig<M | CloseMessage>,
      "open" | "isClosingBlocked" | "onRequestClose" | "onClosed"
    >,
  ): View.Node<M | CloseMessage> =>
    dialogView(h, {
      ...config,
      open: isOpen(confirmation),
      isClosingBlocked: isSubmitting(confirmation),
      onRequestClose: CloseMessage.RequestedCloseConfirmation(),
      onClosed: CloseMessage.SettledConfirmationClose(),
    }),
};
