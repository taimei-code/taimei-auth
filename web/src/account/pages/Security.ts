import { Array, Effect, Match, Result, Schema, Stream } from "effect";
import { Command, Component, Subscription, UiSchema, View } from "effect/ui";
import { Html } from "effect/ui/html";

import { MfaDisabling } from "../../mfa/mfa-disabling";
import { MfaEnrollment } from "../../mfa/mfa-enrollment";
import { loadPasskeyList, PasskeyList, PasskeySettings } from "../../passkey/passkey-settings";
import { staleNoticeOf, textsWhenDone, unavailableText } from "../../shared/failure-message";
import { LeftPageSignal } from "../../shared/left-page-signal";
import { SecurityChangesInFlight } from "../../shared/security-changes-in-flight";
import { messageOnFailure, UndistinguishedFailure } from "../../shared/spa-contract-failure";
import { SpaHttpClient } from "../../shared/spa-http-client";
import { alertTextView } from "../../shared/ui/alert-text-view";
import { badgeVariants } from "../../shared/ui/class-names";
import { focusTarget } from "../../shared/ui/focus-target";
import { listLoadingStatusView } from "../../shared/ui/icon-view";
import { settingRowView } from "../../shared/ui/setting-row-view";
import { NoticeTone } from "../../shared/notice-tone";
import { accountPageHeaderView } from "../account-page-header-view";
import { PageEvents, SecurityPage } from "../page-contracts";

const MfaRegistration = UiSchema.TaggedEnum({
  Disabled: {},
  Enabled: { recoveryCodesRemaining: Schema.Int },
});
type MfaRegistration = typeof MfaRegistration.Type;

const SecuritySettings = UiSchema.TaggedEnum({
  Loading: {},
  Failed: { failure: UndistinguishedFailure },
  Loaded: { mfa: MfaRegistration, passkeyList: PasskeyList },
});

const SecurityMessage = UiSchema.TaggedEnum({
  SucceededLoadSecuritySettings: {
    mfa: MfaRegistration,
    passkeyList: PasskeyList,
  },
  FailedLoadSecuritySettings: { failure: UndistinguishedFailure },
  ClosedAfterEnablingMfa: {},
  DisabledMfa: {},
  RegisteredPasskey: {},
  FailedRegistrationAfterLeavingPage: {},
  DeletedPasskey: {},
  NotifiedPasskey: { tone: NoticeTone, text: Schema.String },
  RequiredReauthenticationSetting: {},
});
type SecurityMessage = typeof SecurityMessage.Type;

const STATUS_UNAVAILABLE = "多要素認証 (MFA) の設定状態を取得できませんでした。";

const AFTER_ENABLING = "多要素認証 (MFA) を有効にしました";

const AFTER_DISABLING = "多要素認証 (MFA) を無効にしました";

const AFTER_REGISTERING_PASSKEY = "パスキーを登録しました";

const AFTER_DELETING_PASSKEY = "パスキーを削除しました";

const LOW_RECOVERY_CODE_THRESHOLD = 3;

const HOW_TO_GET_NEW_RECOVERY_CODES =
  "控えていない時は、いったん無効にして登録し直すと、新しいコードが表示されます。";

class LoadSecuritySettings extends Command.Service<LoadSecuritySettings>()(
  "account/LoadSecuritySettings",
  {
    success: SecurityMessage,
    mode: "switch",
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* SpaHttpClient;
      const inFlight = yield* SecurityChangesInFlight;
      return () =>
        Effect.andThen(inFlight.settled, () =>
          Effect.all(
            { status: client.mfa.status(), passkeyList: loadPasskeyList(client.passkey) },
            { concurrency: "unbounded" },
          ),
        ).pipe(
          Effect.map(({ status, passkeyList }) =>
            SecurityMessage.SucceededLoadSecuritySettings({
              passkeyList,
              mfa: status.enabled
                ? MfaRegistration.Enabled({
                    recoveryCodesRemaining: status.recoveryCodesRemaining,
                  })
                : MfaRegistration.Disabled(),
            }),
          ),
          messageOnFailure({
            failure: UndistinguishedFailure,
            toMessage: (failure) => SecurityMessage.FailedLoadSecuritySettings({ failure }),
          }),
        );
    }),
  );
}

const registrationEndedAfterLeavingPage = Stream.unwrap(
  LeftPageSignal.useSync(({ raised }) =>
    Stream.filterMap(raised, (outcome) =>
      Match.value(outcome).pipe(
        Match.when("PasskeyRegistered", () => Result.succeed(SecurityMessage.RegisteredPasskey())),
        Match.when("PasskeyRegistrationFailed", () =>
          Result.succeed(SecurityMessage.FailedRegistrationAfterLeavingPage()),
        ),
        Match.orElse(Result.fail),
      ),
    ),
  ),
);

const SecurityModel = Schema.Struct({
  settings: SecuritySettings,
  unannouncedActions: Schema.Array(Schema.String),
});

type SecurityStep = Component.Step<typeof SecurityModel.Type, SecurityMessage, PageEvents>;

const reloadAfter = ($: SecurityStep, actionText: string) =>
  $.evolve({ unannouncedActions: Array.append(actionText) }).run(LoadSecuritySettings.make());

const announcing = ($: SecurityStep, noticeOf: (actionText: string) => PageEvents) =>
  $.evolve({ unannouncedActions: () => [] }).emit(...$.model.unannouncedActions.map(noticeOf));

const doneNotice = (actionText: string) => {
  const { tone, doneText } = textsWhenDone(actionText);
  return PageEvents.Notified({ tone, text: doneText });
};

const MFA_TITLE_ID = "mfa-title";

const focusMfaTitle = focusTarget(MFA_TITLE_ID);

const describeRecoveryCodeShortage = (remaining: number): string =>
  remaining === 0
    ? "リカバリーコードを使い切りました。認証アプリを使えなくなるとログインできなくなります (再発行の導線はありません)。"
    : "リカバリーコードの残りが少なくなっています。使い切ると、認証アプリを失った時にログインできなくなります (再発行の導線はありません)。";

const badgeView = <M>(
  h: Html.H<M>,
  label: string,
  variant: "default" | "secondary",
): View.Element<M> => View.build(h.span.class(`${badgeVariants({ variant })} shrink-0`), [label]);

const recoveryCodesRemainingView = <M>(
  h: Html.H<M>,
  remaining: number,
): View.Children<M, never> => [
  View.build(h.p.class("mt-2 text-sm text-muted-foreground"), [
    `リカバリーコードの残り: ${remaining} 個`,
  ]),
  View.build(h.p.class("mt-1 text-sm text-muted-foreground"), [HOW_TO_GET_NEW_RECOVERY_CODES]),
  remaining <= LOW_RECOVERY_CODE_THRESHOLD &&
    View.build(h.p.class("mt-1 text-sm text-destructive"), [
      describeRecoveryCodeShortage(remaining),
    ]),
];

const mfaRowView = (h: Html.H<SecurityMessage>, mfa: MfaRegistration) =>
  settingRowView(h, {
    titleId: MFA_TITLE_ID,
    title: "多要素認証 (MFA)",
    description: "認証アプリ (TOTP) を登録すると、ログイン時に確認コードの入力を求めます",
    details: MfaRegistration.match(mfa, {
      Disabled: () => [],
      Enabled: ({ recoveryCodesRemaining }) =>
        recoveryCodesRemainingView(h, recoveryCodesRemaining),
    }),
    actions: [
      MfaRegistration.match(mfa, {
        Disabled: () => badgeView(h, "無効", "secondary"),
        Enabled: () => badgeView(h, "有効", "default"),
      }),
      MfaDisabling(h, {
        props: { showsOpener: MfaRegistration.guards.Enabled(mfa) },
        onEmit: {
          Disabled: () => SecurityMessage.DisabledMfa(),
        },
      }),
      MfaEnrollment(h, {
        props: { showsOpener: MfaRegistration.guards.Disabled(mfa) },
        onEmit: {
          ClosedAfterEnabling: () => SecurityMessage.ClosedAfterEnablingMfa(),
          RequiredReauthentication: () => SecurityMessage.RequiredReauthenticationSetting(),
        },
      }),
    ],
  });

const passkeySettingsView = (h: Html.H<SecurityMessage>, list: PasskeyList) =>
  PasskeySettings(h, {
    props: { list },
    onEmit: {
      Registered: () => SecurityMessage.RegisteredPasskey(),
      Deleted: () => SecurityMessage.DeletedPasskey(),
      Notified: ({ tone, text }) => SecurityMessage.NotifiedPasskey({ tone, text }),
      RequiredReauthentication: () => SecurityMessage.RequiredReauthenticationSetting(),
    },
  });

const SecurityNoDeps = Html.component({
  name: "Security",
  props: SecurityPage.props,
  model: SecurityModel,
  message: SecurityMessage,
  events: SecurityPage.events,
}).make({
  init: ($) =>
    $.set({ settings: SecuritySettings.Loading(), unannouncedActions: [] }).run(
      LoadSecuritySettings.make(),
    ),
  update: {
    SucceededLoadSecuritySettings: ($, { mfa, passkeyList }) =>
      announcing(
        $.evolve({ settings: () => SecuritySettings.Loaded({ mfa, passkeyList }) }),
        doneNotice,
      ),
    FailedLoadSecuritySettings: ($, { failure }) =>
      announcing(
        $.evolve({
          settings: (settings) =>
            SecuritySettings.guards.Loaded(settings)
              ? settings
              : SecuritySettings.Failed({ failure }),
        }),
        (actionText) =>
          PageEvents.Notified({ tone: "Error", text: staleNoticeOf(actionText, failure) }),
      ),
    ClosedAfterEnablingMfa: ($) => reloadAfter($, AFTER_ENABLING).run(focusMfaTitle),
    DisabledMfa: ($) => reloadAfter($, AFTER_DISABLING).run(focusMfaTitle),
    RegisteredPasskey: ($) => reloadAfter($, AFTER_REGISTERING_PASSKEY),
    FailedRegistrationAfterLeavingPage: ($) => $.run(LoadSecuritySettings.make()),
    DeletedPasskey: ($) => reloadAfter($, AFTER_DELETING_PASSKEY),
    NotifiedPasskey: ($, { tone, text }) => $.emit(PageEvents.Notified({ tone, text })),
    RequiredReauthenticationSetting: ($) => $.emit(PageEvents.RequiredReauthentication()),
  },
  subscriptions: () => [
    Subscription.make("registrationEndedAfterLeavingPage", registrationEndedAfterLeavingPage),
  ],
  view: (h, { settings }) =>
    View.build(h.div, [
      accountPageHeaderView(h, "セキュリティ", "認証方法とセキュリティ設定"),
      SecuritySettings.match(settings, {
        Loading: () => listLoadingStatusView(h, "読み込み中…"),
        Failed: ({ failure }) => alertTextView(h, unavailableText(STATUS_UNAVAILABLE, failure)),
        Loaded: ({ mfa, passkeyList }) =>
          View.build(h.ul.attr("role", "list").class("divide-y"), [
            mfaRowView(h, mfa),
            passkeySettingsView(h, passkeyList),
          ]),
      }),
    ]),
});

export const Security = SecurityNoDeps.pipe(Component.provide(LoadSecuritySettings.layer));
