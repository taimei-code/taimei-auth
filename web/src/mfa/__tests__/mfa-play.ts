import { Effect, Layer, Redacted, Schema } from "effect";
import { Component } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlPlay } from "effect/ui/html/testing";

import { ENABLE, ENROLLMENT } from "../../shared/__tests__/mfa-screen";
import type { SpaHttpClient } from "../../shared/spa-http-client";
import { MfaDisabling, MfaDisablingEvents } from "../mfa-disabling";
import {
  ActivateMfa,
  DrawQrCode,
  EnrollMfa,
  MfaEnrollment,
  MfaEnrollmentEvents,
  MfaEnrollmentMessage,
  MfaEnrollmentNoDeps,
} from "../mfa-enrollment";

const silentCommands = Layer.mergeAll(
  EnrollMfa.toLayer(() => Effect.never),
  ActivateMfa.toLayer(() => Effect.never),
  DrawQrCode.toLayer(() => Effect.never),
);

export const openSilentEnrollment = HtmlPlay.make(
  MfaEnrollmentNoDeps.pipe(Component.provide(silentCommands)),
  { showsOpener: true },
);

export type EnrollmentPlay = Effect.Success<typeof openSilentEnrollment>;

export const succeededEnroll = (totpUri: Redacted.Redacted<string> = ENROLLMENT.totpUri) =>
  MfaEnrollmentMessage.SucceededEnrollMfa({ enrollment: { ...ENROLLMENT, totpUri } });

export const startingPlay = Effect.gen(function* () {
  const play = yield* openSilentEnrollment;
  yield* play.click(ENABLE);
  return play;
});

export const scanningPlay = (totpUri?: Redacted.Redacted<string>) =>
  Effect.gen(function* () {
    const play = yield* startingPlay;
    play.root.send(succeededEnroll(totpUri));
    return play;
  });

const Props = Schema.Struct({ opening: Schema.String, showsOpener: Schema.Boolean });

const FIRST_OPENING = { opening: "1", showsOpener: true };

const controlsOf = (play: {
  readonly root: { readonly setProps: (props: typeof Props.Type) => void };
}) => {
  let props = FIRST_OPENING;
  const change = (next: typeof Props.Type) => {
    props = next;
    play.root.setProps(props);
  };
  return {
    reopen: () => change({ ...props, opening: `${props.opening}+` }),
    hideOpener: () => change({ ...props, showsOpener: false }),
  };
};

export const openEnrollmentHost = (api: Layer.Layer<SpaHttpClient>) => {
  const Host = Html.component({
    name: "MfaEnrollmentHost",
    props: Props,
    model: Schema.Null,
    message: MfaEnrollmentEvents,
    events: MfaEnrollmentEvents,
  })
    .make({
      init: () => null,
      update: {
        ClosedAfterEnabling: ($, event) => $.emit(event),
        RequiredSignIn: ($, event) => $.emit(event),
        RequiredReauthentication: ($, event) => $.emit(event),
      },
      view: (h) =>
        MfaEnrollment(h, {
          key: h.props.opening,
          props: { showsOpener: h.props.showsOpener },
          onEmit: {
            ClosedAfterEnabling: (event) => event,
            RequiredSignIn: (event) => event,
            RequiredReauthentication: (event) => event,
          },
        }),
    })
    .pipe(Component.provide(api));
  return Effect.map(HtmlPlay.make(Host, FIRST_OPENING), (play) => ({ play, ...controlsOf(play) }));
};

export const openDisablingHost = (api: Layer.Layer<SpaHttpClient>) => {
  const Host = Html.component({
    name: "MfaDisablingHost",
    props: Props,
    model: Schema.Null,
    message: MfaDisablingEvents,
    events: MfaDisablingEvents,
  })
    .make({
      init: () => null,
      update: {
        Disabled: ($, event) => $.emit(event),
        RequiredSignIn: ($, event) => $.emit(event),
      },
      view: (h) =>
        MfaDisabling(h, {
          key: h.props.opening,
          props: { showsOpener: h.props.showsOpener },
          onEmit: { Disabled: (event) => event, RequiredSignIn: (event) => event },
        }),
    })
    .pipe(Component.provide(api));
  return Effect.map(HtmlPlay.make(Host, FIRST_OPENING), (play) => ({ play, ...controlsOf(play) }));
};
