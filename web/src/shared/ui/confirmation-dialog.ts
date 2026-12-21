import { Data, Option, Schema } from "effect";
import type { Command, Component, View } from "effect/ui";
import { UiSchema } from "effect/ui";
import type { Html } from "effect/ui/html";

import { type DialogViewConfig, dialogView } from "./dialog-view";
import { commandsAfterClose, FocusAfterClose, returnFocusToOpener } from "./focus-after-close";
import type { focusTarget } from "./focus-target";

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
): Decision<Draft, Submitted, Cmd> => Choice.Submit(decision);

export const revise = <Draft, Submitted, Cmd = never>(
  decision: Readonly<{ draft: Draft; commands: ReadonlyArray<Cmd> }>,
): Decision<Draft, Submitted, Cmd> => Choice.Revise(decision);

type FocusCommand = ReturnType<typeof focusTarget>;

type Transition<Target, Draft, Submitted, Report = never, Cmd = never> = Readonly<{
  confirmation: Confirmation<Target, Draft, Submitted>;
  reports: ReadonlyArray<Report>;
  commands: ReadonlyArray<FocusCommand | Cmd>;
}>;

type Reported<Report, Event> = [Report] extends [never]
  ? readonly []
  : readonly [toEvent: (report: Report) => Event];

type Context<Target, Draft, Submitted> = Readonly<{
  target: Target;
  draft: Draft;
  maybeSubmitted: Option.Option<Submitted>;
}>;

const transitionTo = <Target, Draft, Submitted, Report = never, Cmd = never>(
  confirmation: Confirmation<Target, Draft, Submitted>,
  effects: Readonly<{
    reports?: ReadonlyArray<Report>;
    commands?: ReadonlyArray<FocusCommand | Cmd>;
  }> = {},
): Transition<Target, Draft, Submitted, Report, Cmd> => ({
  confirmation,
  reports: effects.reports ?? [],
  commands: effects.commands ?? [],
});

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

const cancel = <Target, Draft, Submitted>(
  confirmation: Confirmation<Target, Draft, Submitted>,
): Transition<Target, Draft, Submitted> =>
  transitionTo(
    Phase.$match(confirmation, {
      Closed: () => confirmation,
      Confirming: ({ target, draft }) =>
        closingFrom({ target, draft, maybeSubmitted: Option.none() }, returnFocusToOpener),
      Submitting: () => confirmation,
      Closing: () => confirmation,
    }),
  );

const closeSubmitting = <Target, Draft, Submitted, Report>(
  confirmation: Confirmation<Target, Draft, Submitted>,
  reports: ReadonlyArray<Report>,
  focusAfterClose: FocusAfterClose,
): Transition<Target, Draft, Submitted, Report> =>
  Phase.$match(confirmation, {
    Closed: () => transitionTo(confirmation),
    Confirming: () => transitionTo(confirmation),
    Submitting: ({ target, draft, submitted }) =>
      transitionTo<Target, Draft, Submitted, Report>(
        closingFrom({ target, draft, maybeSubmitted: Option.some(submitted) }, focusAfterClose),
        { reports },
      ),
    Closing: () => transitionTo(confirmation),
  });

const openedWith = <Target, Draft, Submitted, Cmd>(
  opening: Readonly<{ target: Target; draft: Draft; commands?: ReadonlyArray<Cmd> }>,
) =>
  transitionTo<Target, Draft, Submitted, never, Cmd>(
    Phase.Confirming({ target: opening.target, draft: opening.draft }),
    { commands: opening.commands ?? [] },
  );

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

  open: <Target, Draft, Submitted, Cmd = never>(
    confirmation: Confirmation<Target, Draft, Submitted>,
    opening: Readonly<{ target: Target; draft: Draft; commands?: ReadonlyArray<Cmd> }>,
  ): Transition<Target, Draft, Submitted, never, Cmd> =>
    Phase.$match(confirmation, {
      Closed: () => openedWith<Target, Draft, Submitted, Cmd>(opening),
      Confirming: () => transitionTo(confirmation),
      Submitting: () => transitionTo(confirmation),
      Closing: () => openedWith<Target, Draft, Submitted, Cmd>(opening),
    }),

  cancel,

  confirm: <Target, Draft, Submitted, Cmd = never>(
    confirmation: Confirmation<Target, Draft, Submitted>,
    decide: (
      confirming: Readonly<{ target: Target; draft: Draft }>,
    ) => Decision<Draft, Submitted, Cmd>,
  ): Transition<Target, Draft, Submitted, never, Cmd> =>
    Phase.$match(confirmation, {
      Closed: () => transitionTo(confirmation),
      Confirming: ({ target, draft }) =>
        Choice.$match(decide({ target, draft }), {
          Submit: (decision) =>
            transitionTo<Target, Draft, Submitted, never, Cmd>(
              Phase.Submitting({ target, draft: decision.draft, submitted: decision.submitted }),
              { commands: decision.commands },
            ),
          Revise: (decision) =>
            transitionTo<Target, Draft, Submitted, never, Cmd>(
              Phase.Confirming({ target, draft: decision.draft }),
              { commands: decision.commands },
            ),
        }),
      Submitting: () => transitionTo(confirmation),
      Closing: () => transitionTo(confirmation),
    }),

  reviseDraft: <Target, Draft, Submitted>(
    confirmation: Confirmation<Target, Draft, Submitted>,
    change: (draft: Draft) => Draft,
  ): Transition<Target, Draft, Submitted> =>
    transitionTo(
      Phase.$match(confirmation, {
        Closed: () => confirmation,
        Confirming: ({ target, draft }) => Phase.Confirming({ target, draft: change(draft) }),
        Submitting: () => confirmation,
        Closing: () => confirmation,
      }),
    ),

  whileSubmitting: <Target, Draft, Submitted, Result>(
    confirmation: Confirmation<Target, Draft, Submitted>,
    next: (submitting: Readonly<{ target: Target; draft: Draft; submitted: Submitted }>) => Result,
  ): Option.Option<Result> =>
    Phase.$match(confirmation, {
      Closed: () => Option.none(),
      Confirming: () => Option.none(),
      Submitting: ({ target, draft, submitted }) => Option.some(next({ target, draft, submitted })),
      Closing: () => Option.none(),
    }),

  closeThen: <Target, Draft, Submitted, Report>(
    confirmation: Confirmation<Target, Draft, Submitted>,
    report: Report,
    focusAfterClose: FocusAfterClose,
  ): Transition<Target, Draft, Submitted, Report> =>
    closeSubmitting(confirmation, [report], focusAfterClose),

  closeQuietly: <Target, Draft, Submitted>(
    confirmation: Confirmation<Target, Draft, Submitted>,
  ): Transition<Target, Draft, Submitted> =>
    closeSubmitting<Target, Draft, Submitted, never>(confirmation, [], returnFocusToOpener),

  returnToConfirming: <Target, Draft, Submitted, Cmd = never>(
    confirmation: Confirmation<Target, Draft, Submitted>,
    change: (draft: Draft) => Draft,
    commands?: ReadonlyArray<Cmd>,
  ): Transition<Target, Draft, Submitted, never, Cmd> =>
    Phase.$match(confirmation, {
      Closed: () => transitionTo(confirmation),
      Confirming: () => transitionTo(confirmation),
      Submitting: ({ target, draft }) =>
        transitionTo<Target, Draft, Submitted, never, Cmd>(
          Phase.Confirming({ target, draft: change(draft) }),
          { commands: commands ?? [] },
        ),
      Closing: () => transitionTo(confirmation),
    }),

  settle: <Target, Draft, Submitted>(
    confirmation: Confirmation<Target, Draft, Submitted>,
  ): Transition<Target, Draft, Submitted> =>
    Phase.$match(confirmation, {
      Closed: () => transitionTo(confirmation),
      Confirming: () => transitionTo(confirmation),
      Submitting: () => transitionTo(confirmation),
      Closing: ({ focusAfterClose }) =>
        transitionTo<Target, Draft, Submitted>(Phase.Closed(), {
          commands: commandsAfterClose(focusAfterClose),
        }),
    }),

  isSubmitting,

  isOpen,

  contextOf,

  view: <M, Target, Draft, Submitted>(
    h: Html.H<M>,
    confirmation: Confirmation<Target, Draft, Submitted>,
    config: Omit<DialogViewConfig<M>, "open" | "isClosingBlocked">,
  ): View.Node<M> =>
    dialogView(h, {
      ...config,
      open: isOpen(confirmation),
      isClosingBlocked: isSubmitting(confirmation),
    }),

  stepped: <
    Model,
    Msg,
    Events,
    R,
    L,
    Target,
    Draft,
    Submitted,
    Report,
    Cmd extends Command.Command<Msg | Component.Noop, unknown>,
  >(
    transition: Transition<Target, Draft, Submitted, Report, Cmd>,
    set: (
      confirmation: Confirmation<Target, Draft, Submitted>,
    ) => Component.Step<Model, Msg, Events, R, L>,
    ...toEvent: Reported<Report, Events>
  ) =>
    set(transition.confirmation)
      .run(...transition.commands)
      .emit(
        ...transition.reports.flatMap((report) =>
          toEvent.map((toEventOfReport) => toEventOfReport(report)),
        ),
      ),
};
