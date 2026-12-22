import { Effect, Layer, Redacted, Schema } from "effect";
import { Component } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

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

export const SECRET = "JBSWY3DPEHPK3PXP";

export const ENROLLMENT = {
  enrollmentId: "enrollment-1",
  totpUri: Redacted.make(`otpauth://totp/taimei:me?secret=${SECRET}`),
  recoveryCodes: Redacted.make(["aaaaa-11111", "bbbbb-22222"]),
};

export const ENROLLMENT_ANSWER = {
  enrollment_id: ENROLLMENT.enrollmentId,
  totp_uri: Redacted.value(ENROLLMENT.totpUri),
  recovery_codes: [...Redacted.value(ENROLLMENT.recoveryCodes)],
};

export const QR_STEP_TEXT =
  "認証アプリで QR コードを読み取ってください。読み取れない場合は、次の secret を手入力します。";

export const button = (name: string) => HtmlLocator.role("button", { name });

export const ENABLE = button("有効にする");
export const DISABLE = button("無効にする");
export const NEXT = button("次へ");
export const BACK = button("戻る");
export const CLOSE = button("閉じる");
export const CANCEL = button("キャンセル");
export const CODE_INPUT = HtmlLocator.label("確認コード");
export const TITLE = HtmlLocator.role("heading", { name: "多要素認証 (MFA) を有効にする" });
export const COPY_SECRET = button("secret をコピー");
export const COPIED = Locator.text("コピーしました");

const DIALOG = HtmlLocator.role("dialog");

export const SUBMIT_ENABLE = Locator.inside(DIALOG, ENABLE);
export const SUBMIT_DISABLE = Locator.inside(DIALOG, DISABLE);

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

export const submitCode = <Model, Msg, Events, Props>(
  play: HtmlPlay.HtmlPlay<Model, Msg, Events, Props>,
  code: string,
) =>
  Effect.gen(function* () {
    yield* play.click(NEXT);
    yield* play.type(CODE_INPUT, code);
    yield* play.click(SUBMIT_ENABLE);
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
