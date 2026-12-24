import { describe, expect, test } from "bun:test";
import { NOTHING_RELEASED } from "@core/feature-flag-contract";
import { InvitableEmail } from "@core/invitation/invitation-contract";
import { spaEndpointTable } from "@core/spa-contract-table";
import { Effect, Fiber, Layer, Option } from "effect";

import { DeleteAccount } from "../../account/account-deletion";
import { CompanyChangedSignal } from "../../account/company-changed-signal";
import {
  LoadCompanyState,
  RefreshCompanyState,
  SwitchCompany,
} from "../../account/current-company";
import { OwnAccountDeletedSignal } from "../../account/own-account-deleted-signal";
import { LoadSecuritySettings } from "../../account/pages/Security";
import { AddCompany } from "../../company/add-company";
import { DeleteCompany } from "../../company/company-deletion";
import { LeaveCompany } from "../../company/pages/Companies";
import { UpdateCompany } from "../../company/pages/CompanySettings";
import { CreateCompany, LoadMemberships } from "../../company/pages/SignUpCompany";
import {
  CreateInvitation,
  LoadInvitations,
  Reload as InvitationsReload,
  RevokeInvitation,
} from "../../invitation/member-invitations";
import { LoadCandidates, TransferOwnership } from "../../membership/ownership-transfer";
import {
  ChangeRole,
  LoadMembers,
  MembersReload,
  RemoveMember,
} from "../../membership/pages/Members";
import { DisableMfa } from "../../mfa/mfa-disabling";
import { ActivateMfa, EnrollMfa } from "../../mfa/mfa-enrollment";
import { LoadChallengeState, VerifyCode } from "../../mfa/pages/MfaChallenge";
import { DeletePasskey, loadPasskeyList, RegisterPasskey } from "../../passkey/passkey-settings";
import { signInWithPasskey } from "../../passkey/passkey-sign-in";
import { advanceClock, runOnTestHost } from "../../shared/__tests__/effect-ui-runners";
import { replyingSpaHttpClient } from "../../shared/__tests__/replying-spa-http-client";
import { LoadReleasedFeatures } from "../../shared/released-features";
import {
  SPA_RESPONSE_LIMIT,
  SpaHttpClient,
  type UnannouncedSpaRequests,
} from "../../shared/spa-http-client";

const wire = replyingSpaHttpClient();

const DECLARED_FAILURE_STATUSES = new Map(
  spaEndpointTable().flatMap((endpoint) => [...endpoint.failures]),
);

const declaredFailureStatusOf = (tag: string) => {
  const status = DECLARED_FAILURE_STATUSES.get(tag);
  if (status === undefined) {
    throw new Error(`契約が宣言していない失敗: ${tag}`);
  }
  return status;
};

const LIST_NUMBER = 3;
const COMPANY_ID = "company-1";
const COMPANY_NAME = "テスト株式会社";
const SELF_USER_ID = "user-self";
const MEMBER = {
  userId: "user-1",
  label: "山田",
  email: "yamada@example.com",
  role: "MEMBER",
} as const;
const CANDIDATE = { userId: "user-2", label: "鈴木" };
const REFRESH = {
  refreshNumber: 1,
  texts: { maybeDoneText: Option.none(), actionText: "事業所を切り替えました" },
};

const SIGNALS = Layer.merge(OwnAccountDeletedSignal.layer, CompanyChangedSignal.layer);

type SignalService = Layer.Success<typeof SIGNALS>;

type SpaRequests = SpaHttpClient | UnannouncedSpaRequests;

type RunnableCommand = { readonly effect: Effect.Effect<unknown, never, SpaRequests> };

const runnable = <R>(
  command: { readonly effect: Effect.Effect<unknown, never, R> },
  layer: Layer.Layer<R, never, SpaRequests | SignalService>,
): RunnableCommand => ({
  effect: command.effect.pipe(Effect.provide(layer.pipe(Layer.provide(SIGNALS)))),
});

type CommandCase = Readonly<{
  command: () => RunnableCommand;
  failed: Readonly<Record<string, unknown>>;
  declared: Readonly<Record<string, string>>;
}>;

const COMMANDS: Readonly<Record<string, CommandCase>> = {
  メンバー一覧の取得: {
    command: () =>
      runnable(
        LoadMembers.make({ companyId: COMPANY_ID, reload: MembersReload.Opened() }),
        LoadMembers.layer,
      ),
    failed: { _tag: "FailedLoadMembers", reload: MembersReload.Opened() },
    declared: { Forbidden: "Unexpected", Unauthorized: "Unauthorized" },
  },
  役割の変更: {
    command: () =>
      runnable(
        ChangeRole.make({ companyId: COMPANY_ID, member: MEMBER, role: "ADMIN" }),
        ChangeRole.layer,
      ),
    failed: { _tag: "FailedChangeRole" },
    declared: {
      Forbidden: "Forbidden",
      NotFound: "NotFound",
      LastOwner: "LastOwner",
      Unauthorized: "Unauthorized",
    },
  },
  メンバーの削除: {
    command: () =>
      runnable(
        RemoveMember.make({ companyId: COMPANY_ID, userId: MEMBER.userId }),
        RemoveMember.layer,
      ),
    failed: { _tag: "FailedRemoveMember" },
    declared: {
      Forbidden: "Forbidden",
      NotFound: "NotFound",
      LastOwner: "LastOwner",
      Unauthorized: "Unauthorized",
    },
  },
  招待の一覧の取得: {
    command: () =>
      runnable(
        LoadInvitations.make({
          companyId: COMPANY_ID,
          listNumber: LIST_NUMBER,
          reload: InvitationsReload.Opened(),
        }),
        LoadInvitations.layer,
      ),
    failed: {
      _tag: "FailedLoadInvitations",
      listNumber: LIST_NUMBER,
      reload: InvitationsReload.Opened(),
    },
    declared: { Forbidden: "Unexpected", Unauthorized: "Unauthorized" },
  },
  招待の送信: {
    command: () =>
      runnable(
        CreateInvitation.make({
          companyId: COMPANY_ID,
          email: InvitableEmail.make("invitee@example.com"),
          role: "MEMBER",
          redirectSearch: {},
        }),
        CreateInvitation.layer,
      ),
    failed: { _tag: "FailedCreateInvitation" },
    declared: {
      Forbidden: "Forbidden",
      RateLimited: "RateLimited",
      Unauthorized: "Unauthorized",
    },
  },
  招待の取り消し: {
    command: () =>
      runnable(
        RevokeInvitation.make({ companyId: COMPANY_ID, invitationId: "invitation-1" }),
        RevokeInvitation.layer,
      ),
    failed: { _tag: "FailedRevokeInvitation" },
    declared: {
      Forbidden: "Forbidden",
      NotFoundOrNotPending: "NotFoundOrNotPending",
      Unauthorized: "Unauthorized",
    },
  },
  オーナー委譲の候補の取得: {
    command: () =>
      runnable(
        LoadCandidates.make({ companyId: COMPANY_ID, selfUserId: SELF_USER_ID }),
        LoadCandidates.layer,
      ),
    failed: { _tag: "FailedLoadCandidates" },
    declared: { Forbidden: "Unexpected", Unauthorized: "Unauthorized" },
  },
  オーナー委譲: {
    command: () =>
      runnable(
        TransferOwnership.make({ companyId: COMPANY_ID, candidate: CANDIDATE }),
        TransferOwnership.layer,
      ),
    failed: { _tag: "FailedTransferOwnership" },
    declared: {
      Forbidden: "Unexpected",
      NotFound: "Unexpected",
      InvalidArgument: "Unexpected",
      AlreadyOwner: "Unexpected",
      LastOwner: "Unexpected",
      Unauthorized: "Unauthorized",
    },
  },
  事業所からの退会: {
    command: () =>
      runnable(
        LeaveCompany.make({
          companyId: COMPANY_ID,
          companyName: COMPANY_NAME,
          selfUserId: SELF_USER_ID,
        }),
        LeaveCompany.layer,
      ),
    failed: { _tag: "FailedLeaveCompany", companyId: COMPANY_ID },
    declared: {
      Forbidden: "Unexpected",
      NotFound: "Unexpected",
      LastOwner: "LastOwner",
      Unauthorized: "Unauthorized",
    },
  },
  事業所の追加: {
    command: () =>
      runnable(AddCompany.make({ name: COMPANY_NAME, orgCode: "CORPORATE" }), AddCompany.layer),
    failed: { _tag: "FailedAddCompany" },
    declared: { Unauthorized: "Unauthorized" },
  },
  事業所の削除: {
    command: () =>
      runnable(
        DeleteCompany.make({ companyId: COMPANY_ID, companyName: COMPANY_NAME }),
        DeleteCompany.layer,
      ),
    failed: { _tag: "FailedDeleteCompany" },
    declared: {
      Forbidden: "Forbidden",
      LastOwner: "LastOwner",
      Unauthorized: "Unauthorized",
    },
  },
  事業所設定の保存: {
    command: () =>
      runnable(
        UpdateCompany.make({ companyId: COMPANY_ID, name: COMPANY_NAME, orgCode: "CORPORATE" }),
        UpdateCompany.layer,
      ),
    failed: { _tag: "FailedUpdateCompany" },
    declared: { Forbidden: "Forbidden", NotFound: "NotFound", Unauthorized: "Unauthorized" },
  },
  最初の事業所の作成: {
    command: () =>
      runnable(
        CreateCompany.make({ name: COMPANY_NAME, orgCode: "CORPORATE" }),
        CreateCompany.layer,
      ),
    failed: { _tag: "FailedCreateCompany" },
    declared: { AlreadyExists: "AlreadyExists", Unauthorized: "Unauthorized" },
  },
  所属の一覧の取得: {
    command: () => runnable(LoadMemberships.make(), LoadMemberships.layer),
    failed: { _tag: "FailedLoadMemberships" },
    declared: { Unauthorized: "Unauthorized" },
  },
  現在の事業所の切り替え: {
    command: () => runnable(SwitchCompany.make({ companyId: COMPANY_ID }), SwitchCompany.layer),
    failed: { _tag: "FailedSwitchCompany" },
    declared: { Forbidden: "Forbidden", Unauthorized: "Unauthorized" },
  },
  事業所の状態の取得: {
    command: () => runnable(LoadCompanyState.make(), LoadCompanyState.layer),
    failed: { _tag: "FailedLoadCompanyState" },
    declared: { Unauthorized: "Unauthorized" },
  },
  事業所の状態の再取得: {
    command: () => runnable(RefreshCompanyState.make(REFRESH), RefreshCompanyState.layer),
    failed: { _tag: "FailedRefreshCompanyState", refreshNumber: REFRESH.refreshNumber },
    declared: { Unauthorized: "Unauthorized" },
  },
  アカウントの削除: {
    command: () => runnable(DeleteAccount.make(), DeleteAccount.layer),
    failed: { _tag: "FailedDeleteAccount" },
    declared: { LastOwner: "LastOwner", NotFound: "NotFound", Unauthorized: "Unauthorized" },
  },
  セキュリティの設定の取得: {
    command: () =>
      runnable(
        LoadSecuritySettings.make({ maybeTexts: Option.none() }),
        LoadSecuritySettings.layer,
      ),
    failed: { _tag: "FailedLoadSecuritySettings" },
    declared: { Unauthorized: "Unauthorized" },
  },
  "MFA の登録": {
    command: () => runnable(EnrollMfa.make(), EnrollMfa.layer),
    failed: { _tag: "FailedEnrollMfa" },
    declared: {
      AlreadyEnabled: "AlreadyEnabled",
      EnrollmentChanged: "EnrollmentChanged",
      RateLimited: "RateLimited",
      Unauthorized: "Unauthorized",
      ReauthenticationRequired: "ReauthenticationRequired",
    },
  },
  "MFA の有効化": {
    command: () =>
      runnable(
        ActivateMfa.make({ code: "123456", enrollmentId: "enrollment-1" }),
        ActivateMfa.layer,
      ),
    failed: { _tag: "FailedActivateMfa" },
    declared: {
      InvalidCode: "InvalidCode",
      Locked: "Locked",
      EnrollmentChanged: "EnrollmentChanged",
      AlreadyEnabled: "AlreadyEnabled",
      MfaNotFound: "MfaNotFound",
      RateLimited: "RateLimited",
      Unauthorized: "Unauthorized",
      ReauthenticationRequired: "ReauthenticationRequired",
    },
  },
  "MFA の無効化": {
    command: () => runnable(DisableMfa.make({ code: "123456", kind: "totp" }), DisableMfa.layer),
    failed: { _tag: "FailedDisableMfa" },
    declared: {
      InvalidCode: "InvalidCode",
      Locked: "Locked",
      NotEnabled: "NotEnabled",
      RateLimited: "RateLimited",
      Unauthorized: "Unauthorized",
    },
  },
  "MFA チャレンジの状態の取得": {
    command: () => runnable(LoadChallengeState.make(), LoadChallengeState.layer),
    failed: { _tag: "FailedLoadChallengeState" },
    declared: { RateLimited: "Unexpected" },
  },
  "MFA チャレンジのコードの確認": {
    command: () => runnable(VerifyCode.make({ code: "123456", kind: "totp" }), VerifyCode.layer),
    failed: { _tag: "FailedVerifyCode" },
    declared: { ChallengeExpired: "ChallengeExpired", RateLimited: "RateLimited" },
  },
  パスキーの削除: {
    command: () => runnable(DeletePasskey.make({ passkeyId: "passkey-1" }), DeletePasskey.layer),
    failed: { _tag: "FailedDeletePasskey" },
    declared: { NotFound: "NotFound", RateLimited: "RateLimited", Unauthorized: "Unauthorized" },
  },
  "パスキーの登録の options の取得": {
    command: () => runnable(RegisterPasskey.make(), RegisterPasskey.layer),
    failed: { _tag: "FailedRegisterPasskey" },
    declared: {
      RateLimited: "RateLimited",
      PasskeyLimitReached: "PasskeyLimitReached",
      Unauthorized: "Unauthorized",
      ReauthenticationRequired: "ReauthenticationRequired",
    },
  },
  パスキーの一覧の取得: {
    command: () => ({
      effect: SpaHttpClient.use((client) => loadPasskeyList(client.passkey)).pipe(Effect.orDie),
    }),
    failed: { _tag: "Failed" },
    declared: {},
  },
  パスキーでのログイン: {
    command: () => ({
      effect: SpaHttpClient.use((client) => signInWithPasskey(client, "https://app.example.com/")),
    }),
    failed: { _tag: "Failed" },
    declared: { RateLimited: "Unexpected" },
  },
};

const run = ({ command }: CommandCase) =>
  Effect.runPromise(command().effect.pipe(Effect.provide(wire.layer)));

const runPastTheLimit = ({ effect }: RunnableCommand) =>
  runOnTestHost(
    Effect.forkChild(effect).pipe(
      Effect.tap(() => advanceClock(SPA_RESPONSE_LIMIT)),
      Effect.flatMap(Fiber.join),
      Effect.provide(wire.layer),
    ),
  );

describe.each(Object.entries(COMMANDS))("%s は", (_label, commandCase) => {
  const { failed, declared } = commandCase;

  for (const [tag, failure] of Object.entries(declared)) {
    test(`契約が宣言した ${tag} の失敗を、${failure} の失敗に写す`, async () => {
      wire.answerWith(declaredFailureStatusOf(tag), { _tag: tag });
      expect(await run(commandCase)).toMatchObject({ ...failed, failure });
    });
  }

  test("通信の失敗を、想定外の失敗に写す", async () => {
    wire.failToConnect();
    expect(await run(commandCase)).toMatchObject({ ...failed, failure: "Unexpected" });
  });

  test("契約の形でない応答を、想定外の失敗に写す", async () => {
    wire.answerWith(200, { unexpected: true });
    expect(await run(commandCase)).toMatchObject({ ...failed, failure: "Unexpected" });
  });

  test("上限の時間までに返らない応答を、時間切れの失敗に写す", async () => {
    wire.neverAnswer();
    expect(await runPastTheLimit(commandCase.command())).toMatchObject({
      ...failed,
      failure: "TimedOut",
    });
  });
});

test("公開している機能の取得は、応答が上限の時間までに返らないと、何も公開していないとして返す", async () => {
  wire.neverAnswer();
  expect(
    await runPastTheLimit(runnable(LoadReleasedFeatures.make(), LoadReleasedFeatures.layer)),
  ).toEqual(NOTHING_RELEASED);
});
