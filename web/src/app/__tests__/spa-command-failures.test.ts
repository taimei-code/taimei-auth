import { describe, expect, test } from "bun:test";
import { Effect, Fiber, Layer, Option } from "effect";
import { TestClock } from "effect/testing";

import { spaEndpointTable } from "@core/spa-contract-table";

import { CompanyChangedSignal } from "../../account/company-changed-signal";
import { OwnAccountDeletedSignal } from "../../account/own-account-deleted-signal";
import { DeleteAccount as EffectUiDeleteAccount } from "../../account/account-deletion";
import { DeleteAccount } from "../../account/foldkit/account-deletion";
import { LoadSecuritySettings } from "../../account/pages/foldkit/Security";
import { LoadSecuritySettings as EffectUiLoadSecuritySettings } from "../../account/pages/Security";
import {
  LoadCompanyState as EffectUiLoadCompanyState,
  RefreshCompanyState as EffectUiRefreshCompanyState,
  SwitchCompany as EffectUiSwitchCompany,
} from "../../account/current-company";
import { RefreshCompanyState, SwitchCompany } from "../../account/foldkit/current-company";
import { LoadCompanyState } from "../account/foldkit/main";
import { AddCompany as EffectUiAddCompany } from "../../company/add-company";
import { AddCompany } from "../../company/foldkit/add-company";
import { LeaveCompany as EffectUiLeaveCompany } from "../../company/pages/Companies";
import { DeleteCompany as EffectUiDeleteCompany } from "../../company/company-deletion";
import { DeleteCompany } from "../../company/foldkit/company-deletion";
import { UpdateCompany as EffectUiUpdateCompany } from "../../company/pages/CompanySettings";
import { UpdateCompany } from "../../company/pages/foldkit/CompanySettings";
import { LeaveCompany, Message as CompaniesMessage } from "../../company/pages/foldkit/Companies";
import { CreateCompany, LoadMemberships } from "../../company/pages/SignUpCompany";
import { DisableMfa } from "../../mfa/foldkit/mfa-disabling";
import { ActivateMfa, EnrollMfa } from "../../mfa/foldkit/mfa-enrollment";
import { DisableMfa as EffectUiDisableMfa } from "../../mfa/mfa-disabling";
import {
  ActivateMfa as EffectUiActivateMfa,
  EnrollMfa as EffectUiEnrollMfa,
} from "../../mfa/mfa-enrollment";
import {
  CreateInvitation,
  LoadInvitations,
  Message as InvitationsMessage,
  RevokeInvitation,
} from "../../invitation/foldkit/member-invitations";
import {
  CreateInvitation as EffectUiCreateInvitation,
  LoadInvitations as EffectUiLoadInvitations,
  Reload as InvitationsReload,
  RevokeInvitation as EffectUiRevokeInvitation,
} from "../../invitation/member-invitations";
import {
  LoadCandidates,
  Message as OwnershipTransferMessage,
  TransferOwnership,
} from "../../membership/foldkit/ownership-transfer";
import {
  LoadCandidates as EffectUiLoadCandidates,
  TransferOwnership as EffectUiTransferOwnership,
} from "../../membership/ownership-transfer";
import {
  ChangeRole,
  LoadMembers,
  Message as MembersMessage,
  RemoveMember,
} from "../../membership/pages/foldkit/Members";
import {
  ChangeRole as EffectUiChangeRole,
  LoadMembers as EffectUiLoadMembers,
  MembersReload,
  RemoveMember as EffectUiRemoveMember,
} from "../../membership/pages/Members";
import {
  LoadChallengeState,
  MfaChallengePageMessage,
  VerifyCode,
} from "../../mfa/pages/MfaChallenge";
import {
  DeletePasskey,
  loadPasskeyList,
  RegisterPasskey,
  Message as PasskeySettingsMessage,
} from "../../passkey/foldkit/passkey-settings";
import {
  DeletePasskey as EffectUiDeletePasskey,
  loadPasskeyList as effectUiLoadPasskeyList,
  RegisterPasskey as EffectUiRegisterPasskey,
} from "../../passkey/passkey-settings";
import { signInWithPasskey } from "../../passkey/passkey-sign-in";
import { replyingSpaHttpClient } from "../../shared/__tests__/replying-spa-http-client";
import { LoadReleasedFeatures } from "../../shared/foldkit/released-features";
import { SPA_RESPONSE_LIMIT, SpaHttpClient } from "../../shared/spa-http-client";

const wire = replyingSpaHttpClient();
const { answerWith, failToConnect } = wire;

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

const VISIT = 1;
const REQUEST_NUMBER = 2;
const LIST_NUMBER = 3;
const COMPANY_ID = "company-1";
const SELF_USER_ID = "user-self";
const MEMBER = {
  userId: "user-1",
  label: "山田",
  email: "yamada@example.com",
  role: "MEMBER",
} as const;
const OPENED = { _tag: "Opened" } as const;
const MEMBERSHIP = {
  companyId: COMPANY_ID,
  companyName: "テスト株式会社",
  orgCode: "CORPORATE",
  role: "MEMBER",
} as const;
const TARGET = { companyId: COMPANY_ID, companyName: "テスト株式会社", selfUserId: SELF_USER_ID };
const CANDIDATE = { userId: "user-2", label: "鈴木" };

const loadMembers = () => LoadMembers({ visit: VISIT, companyId: COMPANY_ID, reload: OPENED });
const changeRole = () =>
  ChangeRole({ visit: VISIT, companyId: COMPANY_ID, member: MEMBER, role: "ADMIN" });
const removeMember = () => RemoveMember({ visit: VISIT, companyId: COMPANY_ID, member: MEMBER });
const loadInvitations = () =>
  LoadInvitations({ visit: VISIT, listNumber: LIST_NUMBER, companyId: COMPANY_ID, reload: OPENED });
const revokeInvitation = () =>
  RevokeInvitation({ visit: VISIT, companyId: COMPANY_ID, invitationId: "invitation-1" });
const loadCandidates = () =>
  LoadCandidates({ visit: VISIT, requestNumber: REQUEST_NUMBER, target: TARGET });
const transferOwnership = () =>
  TransferOwnership({
    visit: VISIT,
    requestNumber: REQUEST_NUMBER,
    companyId: COMPANY_ID,
    candidate: CANDIDATE,
  });
const leaveCompany = () =>
  LeaveCompany({ visit: VISIT, membership: MEMBERSHIP, selfUserId: SELF_USER_ID });
const loadChallengeState = () => ({
  effect: LoadChallengeState.make().effect.pipe(Effect.provide(LoadChallengeState.layer)),
});
const verifyCode = () => ({
  effect: VerifyCode.make({ code: "123456", kind: "totp" }).effect.pipe(
    Effect.provide(VerifyCode.layer),
  ),
});
const deletePasskey = () =>
  DeletePasskey({ visit: VISIT, requestNumber: REQUEST_NUMBER, passkeyId: "passkey-1" });

type RunnableCommand = { readonly effect: Effect.Effect<unknown, never, SpaHttpClient> };

const REQUEST = { visit: VISIT, requestNumber: REQUEST_NUMBER };
const enrollMfa = () => EnrollMfa(REQUEST);
const activateMfa = () => ActivateMfa({ ...REQUEST, code: "123456", enrollmentId: "enrollment-1" });
const disableMfa = () => DisableMfa({ ...REQUEST, code: "123456", kind: "totp" });
const effectUiRunnable = <R>(
  command: { readonly effect: Effect.Effect<unknown, never, R> },
  layer: Layer.Layer<R, never, SpaHttpClient>,
): RunnableCommand => ({ effect: command.effect.pipe(Effect.provide(layer)) });
const effectUiEnrollMfa = () => effectUiRunnable(EffectUiEnrollMfa.make(), EffectUiEnrollMfa.layer);
const effectUiActivateMfa = () =>
  effectUiRunnable(
    EffectUiActivateMfa.make({ code: "123456", enrollmentId: "enrollment-1" }),
    EffectUiActivateMfa.layer,
  );
const effectUiDisableMfa = () =>
  effectUiRunnable(
    EffectUiDisableMfa.make({ code: "123456", kind: "totp" }),
    EffectUiDisableMfa.layer,
  );
const effectUiDeletePasskey = () =>
  effectUiRunnable(
    EffectUiDeletePasskey.make({ passkeyId: "passkey-1" }),
    EffectUiDeletePasskey.layer,
  );
const effectUiRegisterPasskey = () =>
  effectUiRunnable(EffectUiRegisterPasskey.make(), EffectUiRegisterPasskey.layer);
const deleteAccount = () => DeleteAccount({ visit: VISIT });
const effectUiLoadSecuritySettings = () =>
  effectUiRunnable(
    EffectUiLoadSecuritySettings.make({ maybeTexts: Option.none() }),
    EffectUiLoadSecuritySettings.layer,
  );

const effectUiLeaveCompany = () =>
  effectUiRunnable(
    EffectUiLeaveCompany.make({
      companyId: COMPANY_ID,
      companyName: MEMBERSHIP.companyName,
      selfUserId: SELF_USER_ID,
    }),
    EffectUiLeaveCompany.layer.pipe(Layer.provide(companyChangingSignals)),
  );
const effectUiDeleteAccount = (): RunnableCommand => ({
  effect: EffectUiDeleteAccount.make().effect.pipe(
    Effect.provide(EffectUiDeleteAccount.layer.pipe(Layer.provide(OwnAccountDeletedSignal.layer))),
  ),
});
const deleteCompany = () =>
  DeleteCompany({ visit: VISIT, companyId: COMPANY_ID, companyName: "テスト株式会社" });
const addCompany = () => AddCompany({ ...REQUEST, name: "テスト株式会社", orgCode: "CORPORATE" });
const companyChangingSignals = Layer.merge(
  OwnAccountDeletedSignal.layer,
  CompanyChangedSignal.layer,
);
const effectUiDeleteCompany = () =>
  effectUiRunnable(
    EffectUiDeleteCompany.make({ companyId: COMPANY_ID, companyName: MEMBERSHIP.companyName }),
    EffectUiDeleteCompany.layer.pipe(Layer.provide(companyChangingSignals)),
  );
const effectUiUpdateCompany = () =>
  effectUiRunnable(
    EffectUiUpdateCompany.make({
      companyId: COMPANY_ID,
      name: MEMBERSHIP.companyName,
      orgCode: "CORPORATE",
    }),
    EffectUiUpdateCompany.layer.pipe(Layer.provide(CompanyChangedSignal.layer)),
  );
const effectUiAddCompany = () =>
  effectUiRunnable(
    EffectUiAddCompany.make({ name: "テスト株式会社", orgCode: "CORPORATE" }),
    EffectUiAddCompany.layer.pipe(Layer.provide(CompanyChangedSignal.layer)),
  );
const effectUiLoadCandidates = () =>
  effectUiRunnable(
    EffectUiLoadCandidates.make({ companyId: COMPANY_ID, selfUserId: SELF_USER_ID }),
    EffectUiLoadCandidates.layer,
  );
const effectUiTransferOwnership = () =>
  effectUiRunnable(
    EffectUiTransferOwnership.make({ companyId: COMPANY_ID, candidate: CANDIDATE }),
    EffectUiTransferOwnership.layer.pipe(Layer.provide(CompanyChangedSignal.layer)),
  );
const effectUiLoadMembers = () =>
  effectUiRunnable(
    EffectUiLoadMembers.make({ companyId: COMPANY_ID, reload: MembersReload.Opened() }),
    EffectUiLoadMembers.layer,
  );
const effectUiChangeRole = () =>
  effectUiRunnable(
    EffectUiChangeRole.make({ companyId: COMPANY_ID, member: MEMBER, role: "ADMIN" }),
    EffectUiChangeRole.layer,
  );
const effectUiRemoveMember = () =>
  effectUiRunnable(
    EffectUiRemoveMember.make({ companyId: COMPANY_ID, userId: MEMBER.userId }),
    EffectUiRemoveMember.layer.pipe(Layer.provide(companyChangingSignals)),
  );
const effectUiLoadInvitations = () =>
  effectUiRunnable(
    EffectUiLoadInvitations.make({
      companyId: COMPANY_ID,
      listNumber: LIST_NUMBER,
      reload: InvitationsReload.Opened(),
    }),
    EffectUiLoadInvitations.layer,
  );
const effectUiCreateInvitation = () =>
  effectUiRunnable(
    EffectUiCreateInvitation.make({
      companyId: COMPANY_ID,
      email: "invitee@example.com",
      role: "MEMBER",
      redirectSearch: {},
    }),
    EffectUiCreateInvitation.layer,
  );
const effectUiRevokeInvitation = () =>
  effectUiRunnable(
    EffectUiRevokeInvitation.make({ companyId: COMPANY_ID, invitationId: "invitation-1" }),
    EffectUiRevokeInvitation.layer,
  );
const createCompany = (): RunnableCommand => ({
  effect: CreateCompany.make({ name: "テスト株式会社", orgCode: "CORPORATE" }).effect.pipe(
    Effect.provide(CreateCompany.layer),
  ),
});
const loadMemberships = (): RunnableCommand => ({
  effect: LoadMemberships.make().effect.pipe(Effect.provide(LoadMemberships.layer)),
});
const switchCompany = () => SwitchCompany({ companyId: COMPANY_ID });
const effectUiSwitchCompany = (): RunnableCommand => ({
  effect: EffectUiSwitchCompany.make({ companyId: COMPANY_ID }).effect.pipe(
    Effect.provide(EffectUiSwitchCompany.layer),
  ),
});
const effectUiLoadCompanyState = (): RunnableCommand => ({
  effect: EffectUiLoadCompanyState.make().effect.pipe(
    Effect.provide(EffectUiLoadCompanyState.layer),
  ),
});
const effectUiRefreshCompanyState = (): RunnableCommand => ({
  effect: EffectUiRefreshCompanyState.make({
    refreshNumber: 1,
    texts: { maybeDoneText: Option.none(), actionText: "事業所を切り替えました" },
  }).effect.pipe(Effect.provide(EffectUiRefreshCompanyState.layer)),
});

const MAPPINGS_OF_OTHER_COMMANDS: ReadonlyArray<
  readonly [string, () => RunnableCommand, Readonly<Record<string, string>>]
> = [
  [
    "MFA の登録",
    enrollMfa,
    {
      AlreadyEnabled: "AlreadyEnabled",
      EnrollmentChanged: "EnrollmentChanged",
      RateLimited: "RateLimited",
      Unauthorized: "Unauthorized",
    },
  ],
  [
    "MFA の有効化",
    activateMfa,
    {
      InvalidCode: "InvalidCode",
      Locked: "Locked",
      EnrollmentChanged: "EnrollmentChanged",
      AlreadyEnabled: "AlreadyEnabled",
      MfaNotFound: "MfaNotFound",
      RateLimited: "RateLimited",
      Unauthorized: "Unauthorized",
    },
  ],
  [
    "MFA の無効化",
    disableMfa,
    {
      InvalidCode: "InvalidCode",
      Locked: "Locked",
      NotEnabled: "NotEnabled",
      RateLimited: "RateLimited",
      Unauthorized: "Unauthorized",
    },
  ],
  [
    "effect/ui の MFA の登録",
    effectUiEnrollMfa,
    {
      AlreadyEnabled: "AlreadyEnabled",
      EnrollmentChanged: "EnrollmentChanged",
      RateLimited: "RateLimited",
      Unauthorized: "Unauthorized",
      ReauthenticationRequired: "ReauthenticationRequired",
    },
  ],
  [
    "effect/ui の MFA の有効化",
    effectUiActivateMfa,
    {
      InvalidCode: "InvalidCode",
      Locked: "Locked",
      EnrollmentChanged: "EnrollmentChanged",
      AlreadyEnabled: "AlreadyEnabled",
      MfaNotFound: "MfaNotFound",
      RateLimited: "RateLimited",
      Unauthorized: "Unauthorized",
      ReauthenticationRequired: "ReauthenticationRequired",
    },
  ],
  [
    "effect/ui の MFA の無効化",
    effectUiDisableMfa,
    {
      InvalidCode: "InvalidCode",
      Locked: "Locked",
      NotEnabled: "NotEnabled",
      RateLimited: "RateLimited",
      Unauthorized: "Unauthorized",
    },
  ],
  [
    "effect/ui のパスキーの削除",
    effectUiDeletePasskey,
    { NotFound: "NotFound", RateLimited: "RateLimited", Unauthorized: "Unauthorized" },
  ],
  [
    "effect/ui のパスキーの登録の options の取得",
    effectUiRegisterPasskey,
    {
      RateLimited: "RateLimited",
      PasskeyLimitReached: "PasskeyLimitReached",
      Unauthorized: "Unauthorized",
      ReauthenticationRequired: "ReauthenticationRequired",
    },
  ],
  [
    "effect/ui のセキュリティの設定の取得",
    effectUiLoadSecuritySettings,
    { Unauthorized: "Unauthorized" },
  ],
  [
    "アカウントの削除",
    deleteAccount,
    { LastOwner: "LastOwner", NotFound: "NotFound", Unauthorized: "Unauthorized" },
  ],
  [
    "effect/ui のアカウントの削除",
    effectUiDeleteAccount,
    { LastOwner: "LastOwner", NotFound: "NotFound", Unauthorized: "Unauthorized" },
  ],
  [
    "事業所の削除",
    deleteCompany,
    { Forbidden: "Forbidden", LastOwner: "LastOwner", Unauthorized: "Unauthorized" },
  ],
  [
    "effect/ui の事業所の削除",
    effectUiDeleteCompany,
    { Forbidden: "Forbidden", LastOwner: "LastOwner", Unauthorized: "Unauthorized" },
  ],
  [
    "effect/ui の事業所設定の保存",
    effectUiUpdateCompany,
    { Forbidden: "Forbidden", NotFound: "NotFound", Unauthorized: "Unauthorized" },
  ],
  [
    "effect/ui の事業所からの退会",
    effectUiLeaveCompany,
    {
      Forbidden: "Unexpected",
      NotFound: "Unexpected",
      LastOwner: "LastOwner",
      Unauthorized: "Unauthorized",
    },
  ],
  ["事業所の追加", addCompany, { Unauthorized: "Unauthorized" }],
  ["effect/ui の事業所の追加", effectUiAddCompany, { Unauthorized: "Unauthorized" }],
  [
    "effect/ui のオーナー委譲の候補の取得",
    effectUiLoadCandidates,
    { Forbidden: "Unexpected", Unauthorized: "Unauthorized" },
  ],
  [
    "effect/ui のオーナー委譲",
    effectUiTransferOwnership,
    {
      Forbidden: "Unexpected",
      NotFound: "Unexpected",
      InvalidArgument: "Unexpected",
      AlreadyOwner: "Unexpected",
      LastOwner: "Unexpected",
      Unauthorized: "Unauthorized",
    },
  ],
  [
    "effect/ui のメンバー一覧の取得",
    effectUiLoadMembers,
    { Forbidden: "Unexpected", Unauthorized: "Unauthorized" },
  ],
  [
    "effect/ui の役割の変更",
    effectUiChangeRole,
    {
      Forbidden: "Forbidden",
      NotFound: "NotFound",
      LastOwner: "LastOwner",
      Unauthorized: "Unauthorized",
    },
  ],
  [
    "effect/ui のメンバーの削除",
    effectUiRemoveMember,
    {
      Forbidden: "Forbidden",
      NotFound: "NotFound",
      LastOwner: "LastOwner",
      Unauthorized: "Unauthorized",
    },
  ],
  [
    "effect/ui の招待の一覧の取得",
    effectUiLoadInvitations,
    { Forbidden: "Unexpected", Unauthorized: "Unauthorized" },
  ],
  [
    "effect/ui の招待の送信",
    effectUiCreateInvitation,
    { Forbidden: "Forbidden", RateLimited: "RateLimited", Unauthorized: "Unauthorized" },
  ],
  [
    "effect/ui の招待の取り消し",
    effectUiRevokeInvitation,
    {
      Forbidden: "Forbidden",
      NotFoundOrNotPending: "NotFoundOrNotPending",
      Unauthorized: "Unauthorized",
    },
  ],
  [
    "最初の事業所の作成",
    createCompany,
    { AlreadyExists: "AlreadyExists", Unauthorized: "Unauthorized" },
  ],
  ["所属の一覧の取得", loadMemberships, { Unauthorized: "Unauthorized" }],
  [
    "現在の事業所の切り替え",
    switchCompany,
    { Forbidden: "Forbidden", Unauthorized: "Unauthorized" },
  ],
  [
    "effect/ui の現在の事業所の切り替え",
    effectUiSwitchCompany,
    { Forbidden: "Forbidden", Unauthorized: "Unauthorized" },
  ],
  [
    "effect/ui の事業所の状態の再取得",
    effectUiRefreshCompanyState,
    { Unauthorized: "Unauthorized" },
  ],
  ["effect/ui の事業所の状態の取得", effectUiLoadCompanyState, { Unauthorized: "Unauthorized" }],
];

const runWith = <A>(command: { readonly effect: Effect.Effect<A, never, SpaHttpClient> }) => ({
  declaredFailure: (tag: string) => {
    answerWith(declaredFailureStatusOf(tag), { _tag: tag });
    return Effect.runPromise(command.effect.pipe(Effect.provide(wire.layer)));
  },
  overTheWire: () => Effect.runPromise(command.effect.pipe(Effect.provide(wire.layer))),
});

describe("画面を持つ Command は、契約が宣言した失敗を、画面が見分ける失敗か想定外の失敗に写す", () => {
  test("メンバー一覧の取得が Unauthorized の失敗を受けると、ログインし直す失敗になる", async () => {
    expect(await runWith(loadMembers()).declaredFailure("Unauthorized")).toEqual(
      MembersMessage.FailedLoadMembers({
        visit: VISIT,
        failure: "Unauthorized",
        reload: OPENED,
      }),
    );
  });

  test("メンバー一覧の取得が Forbidden の失敗を受けると、想定外の失敗になる", async () => {
    expect(await runWith(loadMembers()).declaredFailure("Forbidden")).toEqual(
      MembersMessage.FailedLoadMembers({ visit: VISIT, failure: "Unexpected", reload: OPENED }),
    );
  });

  test("招待の一覧の取得が Forbidden の失敗を受けると、想定外の失敗になる", async () => {
    expect(await runWith(loadInvitations()).declaredFailure("Forbidden")).toEqual(
      InvitationsMessage.FailedLoadInvitations({
        visit: VISIT,
        listNumber: LIST_NUMBER,
        failure: "Unexpected",
        reload: OPENED,
      }),
    );
  });

  test("オーナー委譲の候補の取得が Forbidden の失敗を受けると、想定外の失敗になる", async () => {
    expect(await runWith(loadCandidates()).declaredFailure("Forbidden")).toEqual(
      OwnershipTransferMessage.FailedLoadCandidates({
        visit: VISIT,
        requestNumber: REQUEST_NUMBER,
        failure: "Unexpected",
      }),
    );
  });

  test("オーナー委譲の候補の取得が Unauthorized の失敗を受けると、ログインし直す失敗になる", async () => {
    expect(await runWith(loadCandidates()).declaredFailure("Unauthorized")).toEqual(
      OwnershipTransferMessage.FailedLoadCandidates({
        visit: VISIT,
        requestNumber: REQUEST_NUMBER,
        failure: "Unauthorized",
      }),
    );
  });

  for (const tag of ["Forbidden", "NotFound", "InvalidArgument", "AlreadyOwner", "LastOwner"]) {
    test(`オーナー委譲が ${tag} の失敗を受けると、想定外の失敗になる`, async () => {
      expect(await runWith(transferOwnership()).declaredFailure(tag)).toEqual(
        OwnershipTransferMessage.FailedTransferOwnership({
          visit: VISIT,
          requestNumber: REQUEST_NUMBER,
          failure: "Unexpected",
        }),
      );
    });
  }

  test("オーナー委譲が Unauthorized の失敗を受けると、ログインし直す失敗になる", async () => {
    expect(await runWith(transferOwnership()).declaredFailure("Unauthorized")).toEqual(
      OwnershipTransferMessage.FailedTransferOwnership({
        visit: VISIT,
        requestNumber: REQUEST_NUMBER,
        failure: "Unauthorized",
      }),
    );
  });

  for (const tag of ["Forbidden", "NotFound", "LastOwner", "Unauthorized"] as const) {
    test(`メンバーの役割の変更が ${tag} の失敗を受けると、同じ名前の失敗になる`, async () => {
      expect(await runWith(changeRole()).declaredFailure(tag)).toEqual(
        MembersMessage.FailedChangeRole({ visit: VISIT, failure: tag }),
      );
    });

    test(`メンバーの削除が ${tag} の失敗を受けると、同じ名前の失敗になる`, async () => {
      expect(await runWith(removeMember()).declaredFailure(tag)).toEqual(
        MembersMessage.FailedRemoveMember({ visit: VISIT, failure: tag }),
      );
    });
  }

  test("招待の取り消しが NotFoundOrNotPending の失敗を受けると、同じ名前の失敗になる", async () => {
    expect(await runWith(revokeInvitation()).declaredFailure("NotFoundOrNotPending")).toEqual(
      InvitationsMessage.FailedRevokeInvitation({ visit: VISIT, failure: "NotFoundOrNotPending" }),
    );
  });

  test("会社からの脱退が LastOwner の失敗を受けると、同じ名前の失敗になる", async () => {
    expect(await runWith(leaveCompany()).declaredFailure("LastOwner")).toEqual(
      CompaniesMessage.FailedLeaveCompany({
        visit: VISIT,
        companyId: COMPANY_ID,
        failure: "LastOwner",
      }),
    );
  });

  for (const tag of ["Forbidden", "NotFound"]) {
    test(`会社からの脱退が ${tag} の失敗を受けると、想定外の失敗になる`, async () => {
      expect(await runWith(leaveCompany()).declaredFailure(tag)).toEqual(
        CompaniesMessage.FailedLeaveCompany({
          visit: VISIT,
          companyId: COMPANY_ID,
          failure: "Unexpected",
        }),
      );
    });
  }

  test("パスキーの削除が NotFound の失敗を受けると、同じ名前の失敗になる", async () => {
    expect(await runWith(deletePasskey()).declaredFailure("NotFound")).toEqual(
      PasskeySettingsMessage.FailedDeletePasskey({
        visit: VISIT,
        requestNumber: REQUEST_NUMBER,
        failure: "NotFound",
      }),
    );
  });

  test("effect/ui のパスキーの削除で通信が失敗すると、想定外の失敗になる", async () => {
    failToConnect();
    expect(await runWith(effectUiDeletePasskey()).overTheWire()).toMatchObject({
      failure: "Unexpected",
    });
  });

  test("MFA の状態の取得は、回数の上限の失敗を受けても、失敗を区別せず 1 つの失敗になる", async () => {
    expect(await runWith(loadChallengeState()).declaredFailure("RateLimited")).toEqual(
      MfaChallengePageMessage.FailedLoadChallengeState({ failure: "Unexpected" }),
    );
  });
});

describe("画面を持つ Command は、通信の失敗と応答の形の違反を、想定外の失敗に写す", () => {
  test("メンバー一覧の取得で通信が失敗すると、想定外の失敗になる", async () => {
    failToConnect();
    expect(await runWith(loadMembers()).overTheWire()).toEqual(
      MembersMessage.FailedLoadMembers({ visit: VISIT, failure: "Unexpected", reload: OPENED }),
    );
  });

  test("メンバー一覧の取得の応答が契約の形でないと、想定外の失敗になる", async () => {
    answerWith(200, { unexpected: true });
    expect(await runWith(loadMembers()).overTheWire()).toEqual(
      MembersMessage.FailedLoadMembers({ visit: VISIT, failure: "Unexpected", reload: OPENED }),
    );
  });

  test("メンバーの役割の変更で通信が失敗すると、想定外の失敗になる", async () => {
    failToConnect();
    expect(await runWith(changeRole()).overTheWire()).toEqual(
      MembersMessage.FailedChangeRole({ visit: VISIT, failure: "Unexpected" }),
    );
  });

  test("メンバーの削除で通信が失敗すると、想定外の失敗になる", async () => {
    failToConnect();
    expect(await runWith(removeMember()).overTheWire()).toEqual(
      MembersMessage.FailedRemoveMember({ visit: VISIT, failure: "Unexpected" }),
    );
  });

  test("メンバーの削除の応答が契約の形でないと、想定外の失敗になる", async () => {
    answerWith(200, { unexpected: true });
    expect(await runWith(removeMember()).overTheWire()).toEqual(
      MembersMessage.FailedRemoveMember({ visit: VISIT, failure: "Unexpected" }),
    );
  });

  test("招待の一覧の取得で通信が失敗すると、想定外の失敗になる", async () => {
    failToConnect();
    expect(await runWith(loadInvitations()).overTheWire()).toEqual(
      InvitationsMessage.FailedLoadInvitations({
        visit: VISIT,
        listNumber: LIST_NUMBER,
        failure: "Unexpected",
        reload: OPENED,
      }),
    );
  });

  test("招待の取り消しで通信が失敗すると、想定外の失敗になる", async () => {
    failToConnect();
    expect(await runWith(revokeInvitation()).overTheWire()).toEqual(
      InvitationsMessage.FailedRevokeInvitation({ visit: VISIT, failure: "Unexpected" }),
    );
  });

  test("オーナー委譲の候補の取得で通信が失敗すると、想定外の失敗になる", async () => {
    failToConnect();
    expect(await runWith(loadCandidates()).overTheWire()).toEqual(
      OwnershipTransferMessage.FailedLoadCandidates({
        visit: VISIT,
        requestNumber: REQUEST_NUMBER,
        failure: "Unexpected",
      }),
    );
  });

  test("オーナー委譲で通信が失敗すると、想定外の失敗になる", async () => {
    failToConnect();
    expect(await runWith(transferOwnership()).overTheWire()).toEqual(
      OwnershipTransferMessage.FailedTransferOwnership({
        visit: VISIT,
        requestNumber: REQUEST_NUMBER,
        failure: "Unexpected",
      }),
    );
  });

  for (const [label, command] of [
    ["effect/ui の事業所の追加", effectUiAddCompany],
    ["effect/ui の事業所の削除", effectUiDeleteCompany],
    ["effect/ui の事業所設定の保存", effectUiUpdateCompany],
    ["effect/ui のオーナー委譲の候補の取得", effectUiLoadCandidates],
    ["effect/ui のオーナー委譲", effectUiTransferOwnership],
    ["effect/ui のメンバー一覧の取得", effectUiLoadMembers],
    ["effect/ui の役割の変更", effectUiChangeRole],
    ["effect/ui のメンバーの削除", effectUiRemoveMember],
    ["effect/ui の招待の一覧の取得", effectUiLoadInvitations],
    ["effect/ui の招待の送信", effectUiCreateInvitation],
    ["effect/ui の招待の取り消し", effectUiRevokeInvitation],
  ] as const) {
    test(`${label}で通信が失敗すると、想定外の失敗になる`, async () => {
      failToConnect();
      expect(await runWith(command()).overTheWire()).toMatchObject({ failure: "Unexpected" });
    });
  }

  test("会社からの脱退で通信が失敗すると、想定外の失敗になる", async () => {
    failToConnect();
    expect(await runWith(leaveCompany()).overTheWire()).toEqual(
      CompaniesMessage.FailedLeaveCompany({
        visit: VISIT,
        companyId: COMPANY_ID,
        failure: "Unexpected",
      }),
    );
  });

  test("パスキーの削除で通信が失敗すると、想定外の失敗になる", async () => {
    failToConnect();
    expect(await runWith(deletePasskey()).overTheWire()).toEqual(
      PasskeySettingsMessage.FailedDeletePasskey({
        visit: VISIT,
        requestNumber: REQUEST_NUMBER,
        failure: "Unexpected",
      }),
    );
  });

  test("MFA の状態の取得で通信が失敗すると、失敗を区別せず 1 つの失敗になる", async () => {
    failToConnect();
    expect(await runWith(loadChallengeState()).overTheWire()).toEqual(
      MfaChallengePageMessage.FailedLoadChallengeState({ failure: "Unexpected" }),
    );
  });

  test("MFA の状態の取得の応答が契約の形でないと、失敗を区別せず 1 つの失敗になる", async () => {
    answerWith(200, { unexpected: true });
    expect(await runWith(loadChallengeState()).overTheWire()).toEqual(
      MfaChallengePageMessage.FailedLoadChallengeState({ failure: "Unexpected" }),
    );
  });
});

describe("ほかの Command も、契約が宣言した失敗を、変える前と同じ失敗に写す", () => {
  for (const [label, command, outcomes] of MAPPINGS_OF_OTHER_COMMANDS) {
    for (const [declared, expected] of Object.entries(outcomes)) {
      test(`${label}が ${declared} の失敗を受けると、${expected} の失敗になる`, async () => {
        expect(await runWith(command()).declaredFailure(declared)).toMatchObject({
          failure: expected,
        });
      });
    }
  }
});

const TIMING_OUT_COMMANDS: ReadonlyArray<readonly [string, () => RunnableCommand]> = [
  ["メンバー一覧の取得", loadMembers],
  ["役割の変更", changeRole],
  ["メンバーの削除", removeMember],
  ["招待の一覧の取得", loadInvitations],
  ["招待の取り消し", revokeInvitation],
  [
    "招待の送信",
    () =>
      CreateInvitation({
        visit: VISIT,
        companyId: COMPANY_ID,
        email: "invitee@example.com",
        role: "MEMBER",
        redirectSearch: {},
      }),
  ],
  ["effect/ui のメンバー一覧の取得", effectUiLoadMembers],
  ["effect/ui の役割の変更", effectUiChangeRole],
  ["effect/ui のメンバーの削除", effectUiRemoveMember],
  ["effect/ui の招待の一覧の取得", effectUiLoadInvitations],
  ["effect/ui の招待の送信", effectUiCreateInvitation],
  ["effect/ui の招待の取り消し", effectUiRevokeInvitation],
  ["オーナー委譲の候補の取得", loadCandidates],
  ["オーナーの委譲", transferOwnership],
  ["事業所からの退会", leaveCompany],
  ["effect/ui の事業所からの退会", effectUiLeaveCompany],
  ["MFA チャレンジの状態の取得", loadChallengeState],
  ["MFA チャレンジのコードの確認", verifyCode],
  ["パスキーの削除", deletePasskey],
  ["パスキーの登録の options の取得", () => RegisterPasskey(REQUEST)],
  ["MFA の登録", enrollMfa],
  ["MFA の有効化", activateMfa],
  ["MFA の無効化", disableMfa],
  ["effect/ui の MFA の登録", effectUiEnrollMfa],
  ["effect/ui の MFA の有効化", effectUiActivateMfa],
  ["effect/ui の MFA の無効化", effectUiDisableMfa],
  ["effect/ui のパスキーの削除", effectUiDeletePasskey],
  ["effect/ui のパスキーの登録の options の取得", effectUiRegisterPasskey],
  [
    "effect/ui のパスキーの一覧の取得",
    () => ({
      effect: SpaHttpClient.use((client) => effectUiLoadPasskeyList(client.passkey)).pipe(
        Effect.orDie,
      ),
    }),
  ],
  ["アカウントの削除", deleteAccount],
  ["effect/ui のアカウントの削除", effectUiDeleteAccount],
  ["事業所の削除", deleteCompany],
  ["effect/ui の事業所の削除", effectUiDeleteCompany],
  ["effect/ui の事業所設定の保存", effectUiUpdateCompany],
  ["事業所の追加", addCompany],
  ["effect/ui の事業所の追加", effectUiAddCompany],
  ["effect/ui のオーナー委譲の候補の取得", effectUiLoadCandidates],
  ["effect/ui のオーナーの委譲", effectUiTransferOwnership],
  ["最初の事業所の作成", createCompany],
  ["所属の一覧の取得", loadMemberships],
  ["現在の事業所の切り替え", switchCompany],
  [
    "事業所設定の保存",
    () =>
      UpdateCompany({
        visit: VISIT,
        companyId: COMPANY_ID,
        name: "テスト株式会社",
        orgCode: "CORPORATE",
      }),
  ],
  [
    "セキュリティの設定の取得",
    () => LoadSecuritySettings({ visit: VISIT, refreshNumber: 0, maybeTexts: Option.none() }),
  ],
  ["effect/ui のセキュリティの設定の取得", effectUiLoadSecuritySettings],
  ["事業所の状態の取得", () => LoadCompanyState()],
  [
    "事業所の状態の再取得",
    () =>
      RefreshCompanyState({
        refreshNumber: 1,
        texts: { maybeDoneText: Option.none(), actionText: "事業所を切り替えました" },
      }),
  ],
  ["effect/ui の現在の事業所の切り替え", effectUiSwitchCompany],
  ["effect/ui の事業所の状態の再取得", effectUiRefreshCompanyState],
  ["effect/ui の事業所の状態の取得", effectUiLoadCompanyState],
  ["公開している機能の取得", () => LoadReleasedFeatures()],
  [
    "パスキーの一覧の取得",
    () => ({
      effect: Effect.gen(function* () {
        const client = yield* SpaHttpClient;
        return yield* loadPasskeyList(client.passkey);
      }).pipe(Effect.orDie),
    }),
  ],
  [
    "パスキーでのログイン",
    () => ({
      effect: Effect.gen(function* () {
        const client = yield* SpaHttpClient;
        return yield* signInWithPasskey(client, "https://app.example.com/");
      }),
    }),
  ],
];

const afterTheLimit = (command: RunnableCommand) =>
  Effect.runPromise(
    Effect.forkChild(command.effect).pipe(
      Effect.tap(() => TestClock.adjust(SPA_RESPONSE_LIMIT)),
      Effect.flatMap(Fiber.join),
      Effect.provide(Layer.merge(wire.layer, TestClock.layer())),
    ),
  );

describe("画面を持つ Command は、応答が上限の時間までに返らないと、時間切れの失敗に写す", () => {
  for (const [label, command] of TIMING_OUT_COMMANDS) {
    test(`${label}の要求に応答が返らないと、時間切れの失敗になる`, async () => {
      wire.neverAnswer();
      expect(await afterTheLimit(command())).toMatchObject({ failure: "TimedOut" });
    });
  }
});
