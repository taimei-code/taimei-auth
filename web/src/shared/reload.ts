import type { Command, Component } from "effect/ui";

type ReloadingStep<Model, Msg, Events, R, L, Reason> = Component.Step<Model, Msg, Events, R, L> &
  Readonly<{ model: Readonly<{ awaitingReload: ReadonlyArray<Reason> }> }>;

export const Reload = {
  after: <Model, Msg, Events, R, L, Reason, LoadR>(
    step: ReloadingStep<Model, Msg, Events, R, L, Reason>,
    reason: NoInfer<Reason>,
    load: Command.Issued<NoInfer<Msg> | Component.Noop, LoadR, never, "Effect">,
  ): Component.Step<Model, Msg, Events, R | LoadR, L> => {
    if (load.mode !== "switch") {
      throw new Error(`取り直しの Command (${load.name}) は mode を "switch" にする`);
    }
    return step
      .set({ ...step.model, awaitingReload: [...step.model.awaitingReload, reason] })
      .run(load);
  },

  settled: <Model, Msg, Events, R, L, Reason>(
    step: ReloadingStep<Model, Msg, Events, R, L, Reason>,
    settle: (
      step: Component.Step<Model, Msg, Events, R, L>,
      reason: Reason,
    ) => Component.Step<Model, Msg, Events, R, L>,
  ): Component.Step<Model, Msg, Events, R, L> =>
    step.model.awaitingReload.reduce(settle, step.set({ ...step.model, awaitingReload: [] })),
};
