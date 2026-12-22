import { Effect, Option, Schema } from "effect";
import { Command, Component, UiSchema, View } from "effect/ui";
import { Html } from "effect/ui/html";

import { MfaDisabling } from "../../mfa/mfa-disabling";
import { MfaEnrollment } from "../../mfa/mfa-enrollment";
import { MFA_TITLE_ID } from "../../mfa/mfa-title-id";
import { loadPasskeyList, PasskeyList, PasskeySettings } from "../../passkey/passkey-settings";
import { staleNoticeOf, unavailableText } from "../../shared/failure-message";
import {
  contractFailure,
  messageOnFailure,
  UndistinguishedFailure,
} from "../../shared/spa-contract-failure";
import { SpaHttpClient } from "../../shared/spa-http-client";
import { alertTextView } from "../../shared/ui/alert-text-view";
import { badgeVariants } from "../../shared/ui/class-names";
import { focusTarget } from "../../shared/ui/focus-target";
import { listLoadingStatusView } from "../../shared/ui/icon-view";
import { settingRowView } from "../../shared/ui/setting-row-view";
import { NoticeTone } from "../../shared/ui/toast-view";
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

const ReloadTexts = Schema.Struct({ doneText: Schema.String, actionText: Schema.String });
type ReloadTexts = typeof ReloadTexts.Type;

const LoadFailure = contractFailure(["Unauthorized"]);

export const SecurityMessage = UiSchema.TaggedEnum({
  SucceededLoadSecuritySettings: {
    mfa: MfaRegistration,
    passkeyList: PasskeyList,
    maybeTexts: Schema.Option(ReloadTexts),
  },
  FailedLoadSecuritySettings: { failure: LoadFailure, maybeTexts: Schema.Option(ReloadTexts) },
  ClosedAfterEnablingMfa: {},
  DisabledMfa: {},
  RegisteredPasskey: {},
  DeletedPasskey: {},
  NotifiedPasskey: { tone: NoticeTone, text: Schema.String },
  RequiredSignInSetting: {},
  RequiredReauthenticationSetting: {},
});
type SecurityMessage = typeof SecurityMessage.Type;

const STATUS_UNAVAILABLE = "多要素認証 (MFA) の設定状態を取得できませんでした。";

const AFTER_ENABLING: ReloadTexts = {
  doneText: "多要素認証 (MFA) を有効にしました。",
  actionText: "多要素認証 (MFA) を有効にしました",
};

const AFTER_DISABLING: ReloadTexts = {
  doneText: "多要素認証 (MFA) を無効にしました。",
  actionText: "多要素認証 (MFA) を無効にしました",
};

const AFTER_REGISTERING_PASSKEY: ReloadTexts = {
  doneText: "パスキーを登録しました。",
  actionText: "パスキーを登録しました",
};

const AFTER_DELETING_PASSKEY: ReloadTexts = {
  doneText: "パスキーを削除しました。",
  actionText: "パスキーを削除しました",
};

const LOW_RECOVERY_CODE_THRESHOLD = 3;

export class LoadSecuritySettings extends Command.Service<LoadSecuritySettings>()(
  "account/LoadSecuritySettings",
  {
    args: { maybeTexts: Schema.Option(ReloadTexts) },
    success: SecurityMessage,
    mode: "switch",
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* SpaHttpClient;
      return ({ maybeTexts }) =>
        Effect.all(
          { status: client.mfa.status(), passkeyList: loadPasskeyList(client.passkey) },
          { concurrency: "unbounded" },
        ).pipe(
          Effect.map(({ status, passkeyList }) =>
            SecurityMessage.SucceededLoadSecuritySettings({
              maybeTexts,
              passkeyList,
              mfa: status.enabled
                ? MfaRegistration.Enabled({
                    recoveryCodesRemaining: status.recovery_codes_remaining,
                  })
                : MfaRegistration.Disabled(),
            }),
          ),
          messageOnFailure({
            failure: LoadFailure,
            asUnexpected: [],
            toMessage: (failure) =>
              SecurityMessage.FailedLoadSecuritySettings({ failure, maybeTexts }),
          }),
        );
    }),
  );
}

const reloadAfter = (texts: ReloadTexts) =>
  LoadSecuritySettings.make({ maybeTexts: Option.some(texts) });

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
          RequiredSignIn: () => SecurityMessage.RequiredSignInSetting(),
        },
      }),
      MfaEnrollment(h, {
        props: { showsOpener: MfaRegistration.guards.Disabled(mfa) },
        onEmit: {
          ClosedAfterEnabling: () => SecurityMessage.ClosedAfterEnablingMfa(),
          RequiredSignIn: () => SecurityMessage.RequiredSignInSetting(),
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
      RequiredSignIn: () => SecurityMessage.RequiredSignInSetting(),
      RequiredReauthentication: () => SecurityMessage.RequiredReauthenticationSetting(),
    },
  });

export const SecurityNoDeps = Html.component({
  name: "Security",
  props: SecurityPage.props,
  model: Schema.Struct({ settings: SecuritySettings }),
  message: SecurityMessage,
  events: SecurityPage.events,
}).make({
  init: ($) =>
    $.set({ settings: SecuritySettings.Loading() }).run(
      LoadSecuritySettings.make({ maybeTexts: Option.none() }),
    ),
  update: {
    SucceededLoadSecuritySettings: ($, { mfa, passkeyList, maybeTexts }) =>
      $.evolve({ settings: () => SecuritySettings.Loaded({ mfa, passkeyList }) }).emit(
        ...Option.match(maybeTexts, {
          onNone: () => [],
          onSome: ({ doneText }) => [PageEvents.Notified({ tone: "Success", text: doneText })],
        }),
      ),
    FailedLoadSecuritySettings: ($, { failure, maybeTexts }) =>
      failure === "Unauthorized"
        ? $.emit(PageEvents.RequiredSignIn())
        : Option.match(maybeTexts, {
            onNone: () => $.evolve({ settings: () => SecuritySettings.Failed({ failure }) }),
            onSome: ({ actionText }) =>
              $.emit(
                PageEvents.Notified({ tone: "Error", text: staleNoticeOf(actionText, failure) }),
              ),
          }),
    ClosedAfterEnablingMfa: ($) => $.run(focusMfaTitle, reloadAfter(AFTER_ENABLING)),
    DisabledMfa: ($) => $.run(focusMfaTitle, reloadAfter(AFTER_DISABLING)),
    RegisteredPasskey: ($) => $.run(reloadAfter(AFTER_REGISTERING_PASSKEY)),
    DeletedPasskey: ($) => $.run(reloadAfter(AFTER_DELETING_PASSKEY)),
    NotifiedPasskey: ($, { tone, text }) => $.emit(PageEvents.Notified({ tone, text })),
    RequiredSignInSetting: ($) => $.emit(PageEvents.RequiredSignIn()),
    RequiredReauthenticationSetting: ($) => $.emit(PageEvents.RequiredReauthentication()),
  },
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
