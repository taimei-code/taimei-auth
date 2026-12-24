import { Effect, Option, Struct } from "effect";
import type { Locator, Play as UiPlay } from "effect/ui/testing";

import {
  COMPANY_NAME,
  CREATE,
  NAME_INPUT,
  OPEN_ADDITION,
} from "../../company/__tests__/add-company-play";
import {
  ADD_COMPANY,
  addedCompany,
  type CompaniesApi,
  companiesApi,
  DELETE_OF_A,
  deletedCompany,
  INVITATIONS_PATH_OF_A,
  INVITED,
  OWNED_COMPANY,
  MANAGED_COMPANY,
  leaveButtonOf,
  leavePathOf,
  leftCompany,
  MATE,
  MEMBERSHIPS,
  membershipsAnswer,
  refuseLeaveOfSoleOwner,
  TRANSFER_OF_A,
  transferred,
  UPDATE_OF_A,
  updatedCompany,
} from "../../company/__tests__/companies-play";
import {
  CONFIRM_DELETION,
  OPEN_DELETION,
  SAVE,
  settleDeletionDialog,
} from "../../company/__tests__/company-settings-play";
import { CompanyAdditionMessage } from "../../company/add-company";
import { CompanyDeletionMessage } from "../../company/company-deletion";
import { CompaniesMessage } from "../../company/pages/Companies";
import { CompanySettingsMessage } from "../../company/pages/CompanySettings";
import { EMAIL_INPUT, INVITE, REVOKE } from "../../invitation/__tests__/member-invitations-play";
import { MemberInvitationsMessage } from "../../invitation/member-invitations";
import {
  CONFIRM_REMOVAL,
  memberOf,
  REMOVE_MATE,
  removeButtonOf,
  roleSelectOf,
  settleRemovalDialog,
} from "../../membership/__tests__/members-play";
import { OwnershipTransferMessage } from "../../membership/ownership-transfer";
import { MembersMessage } from "../../membership/pages/Members";
import {
  OPEN_TRANSFER,
  removedMember,
  TRANSFER,
  whileSignedIn,
} from "../../shared/__tests__/ownership-transfer-screen";
import { runScoped } from "../../shared/__tests__/effect-ui-runners";
import { createdOnWire } from "../../shared/__tests__/invitations-answer";
import { arrived } from "../../shared/__tests__/held-spa-http-client";
import { AccountMessage } from "../account/main";
import { ACCOUNT_PAGES } from "../account/pages";
import { type AccountAppFakes, type AccountAppOpened, runAccountAppAt } from "./account-app-play";

const COMPANIES_PATH = "/account/companies";
export const SETTINGS_PATH = "/account/company-settings";
export const MEMBERS_PATH = "/account/members";

const INVITEE_EMAIL = "new@example.com";

const ROLE_OF_MATE = `POST /api/account/companies/${OWNED_COMPANY.companyId}/members/${MATE.userId}/role`;

export const switchToB = AccountMessage.SelectedCompany({ companyId: MANAGED_COMPANY.companyId });

export const runCompaniesApp = <A, E>(
  api: CompaniesApi,
  body: (opened: AccountAppOpened) => Effect.Effect<A, E>,
  { path = COMPANIES_PATH, ...fakes }: AccountAppFakes & Readonly<{ path?: string }> = {},
): Promise<A> =>
  runScoped(
    whileSignedIn(
      Effect.promise(() =>
        runAccountAppAt(
          path,
          (opened) =>
            Effect.gen(function* () {
              yield* Effect.addFinalizer(() => api.answerWaiting);
              yield* arrived;
              return yield* body(opened);
            }),
          { ...fakes, pages: ACCOUNT_PAGES, spaHttpClient: api.layer },
        ),
      ),
    ),
  );

export const refreshCountOf = (api: CompaniesApi) => api.countOf(MEMBERSHIPS) - 1;

type Play = AccountAppOpened["play"];

type Start = Readonly<{
  control: Locator.Locator;
  whileBlocked: Readonly<Record<string, string>>;
  press: (play: Play) => Effect.Effect<void, UiPlay.StepError>;
}>;

const clicking = (button: Locator.Locator): Start => ({
  control: button,
  whileBlocked: { "aria-disabled": "true" },
  press: (play) => play.click(button),
});

const choosing = (select: Locator.Locator, value: string): Start => ({
  control: select,
  whileBlocked: { "aria-disabled": "true" },
  press: (play) => play.change(select, value),
});

type Operation = Readonly<{
  path: string;
  request: string;
  arrange: (api: CompaniesApi, play: Play) => Effect.Effect<void, UiPlay.StepError>;
  prepare: (play: Play) => Effect.Effect<void, UiPlay.StepError>;
  start: Start;
  startMessage: Readonly<{ component: string; message: unknown }>;
  settleFailure: (play: Play) => Effect.Effect<unknown>;
  succeeded: () => Response;
  doneText: string;
  refreshesCompanyState: boolean;
}>;

const nothing = () => Effect.void;

export type OperationName =
  | "addition"
  | "leave"
  | "transfer"
  | "save"
  | "deletion"
  | "roleChange"
  | "removal"
  | "invitation"
  | "revocation";

export const COMPANY_OPERATIONS = {
  addition: {
    path: COMPANIES_PATH,
    request: ADD_COMPANY,
    arrange: nothing,
    prepare: (play) =>
      Effect.andThen(play.click(OPEN_ADDITION), play.type(NAME_INPUT, COMPANY_NAME)),
    start: clicking(CREATE),
    startMessage: {
      component: "CompanyAddition",
      message: CompanyAdditionMessage.SubmittedAddCompanyForm(),
    },
    settleFailure: nothing,
    succeeded: addedCompany,
    doneText: "「新事業所」を作成し、現在の事業所に切り替えました。",
    refreshesCompanyState: true,
  },
  leave: {
    path: COMPANIES_PATH,
    request: leavePathOf(MANAGED_COMPANY),
    arrange: nothing,
    prepare: nothing,
    start: clicking(leaveButtonOf(MANAGED_COMPANY)),
    startMessage: {
      component: "CompaniesPage",
      message: CompaniesMessage.ClickedLeaveCompany({
        companyId: MANAGED_COMPANY.companyId,
        companyName: MANAGED_COMPANY.companyName,
      }),
    },
    settleFailure: nothing,
    succeeded: leftCompany,
    doneText: "「事業所B」から抜けました。",
    refreshesCompanyState: true,
  },
  transfer: {
    path: COMPANIES_PATH,
    request: TRANSFER_OF_A,
    arrange: (api, play) => {
      refuseLeaveOfSoleOwner(api);
      return play.click(leaveButtonOf(OWNED_COMPANY)).pipe(Effect.andThen(arrived));
    },
    prepare: (play) => play.click(OPEN_TRANSFER).pipe(Effect.andThen(arrived)),
    start: clicking(TRANSFER),
    startMessage: {
      component: `OwnershipTransfer[${OWNED_COMPANY.companyId}]`,
      message: OwnershipTransferMessage.ClickedTransfer({ candidate: MATE }),
    },
    settleFailure: nothing,
    succeeded: transferred,
    doneText: "メイト にオーナーを委譲しました。",
    refreshesCompanyState: true,
  },
  save: {
    path: SETTINGS_PATH,
    request: UPDATE_OF_A,
    arrange: nothing,
    prepare: nothing,
    start: clicking(SAVE),
    startMessage: {
      component: "CompanySettingsPage",
      message: CompanySettingsMessage.SubmittedCompanyForm(),
    },
    settleFailure: nothing,
    succeeded: updatedCompany,
    doneText: "事業所情報を更新しました。",
    refreshesCompanyState: true,
  },
  deletion: {
    path: SETTINGS_PATH,
    request: DELETE_OF_A,
    arrange: (_api, play) => play.click(OPEN_DELETION),
    prepare: nothing,
    start: clicking(CONFIRM_DELETION),
    startMessage: {
      component: "CompanyDeletion",
      message: CompanyDeletionMessage.ClickedConfirmDeletion(),
    },
    settleFailure: (play) => settleDeletionDialog(play.root),
    succeeded: deletedCompany,
    doneText: "「事業所A」を削除しました。",
    refreshesCompanyState: true,
  },
  roleChange: {
    path: MEMBERS_PATH,
    request: ROLE_OF_MATE,
    arrange: nothing,
    prepare: nothing,
    start: choosing(roleSelectOf(MATE.userId), "ADMIN"),
    startMessage: {
      component: "MembersPage",
      message: MembersMessage.SelectedRole({
        member: memberOf(MATE.userId, MATE.label, "MEMBER"),
        value: "ADMIN",
      }),
    },
    settleFailure: nothing,
    succeeded: () => Response.json({ ok: true }),
    doneText: "メイト の役割を管理者に変更しました。",
    refreshesCompanyState: false,
  },
  removal: {
    path: MEMBERS_PATH,
    request: REMOVE_MATE,
    arrange: (_api, play) => play.click(removeButtonOf(MATE.userId)),
    prepare: nothing,
    start: clicking(CONFIRM_REMOVAL),
    startMessage: { component: "MembersPage", message: MembersMessage.ClickedConfirmRemoval() },
    settleFailure: (play) => settleRemovalDialog(play.root),
    succeeded: () => removedMember(true),
    doneText: "メンバーを削除しました。他に所属が無いためアカウントも削除されました。",
    refreshesCompanyState: false,
  },
  invitation: {
    path: MEMBERS_PATH,
    request: `POST ${INVITATIONS_PATH_OF_A}`,
    arrange: nothing,
    prepare: (play) => play.type(EMAIL_INPUT, INVITEE_EMAIL),
    start: clicking(INVITE),
    startMessage: {
      component: "MemberInvitations",
      message: MemberInvitationsMessage.SubmittedInvitation(),
    },
    settleFailure: nothing,
    succeeded: () => Response.json(createdOnWire(INVITEE_EMAIL)),
    doneText: "招待を送信しました。",
    refreshesCompanyState: false,
  },
  revocation: {
    path: MEMBERS_PATH,
    request: `POST ${INVITATIONS_PATH_OF_A}/${INVITED.id}/revoke`,
    arrange: nothing,
    prepare: nothing,
    start: clicking(REVOKE),
    startMessage: {
      component: "MemberInvitations",
      message: MemberInvitationsMessage.ClickedRevoke({ invitationId: INVITED.id }),
    },
    settleFailure: nothing,
    succeeded: () => Response.json({ ok: true }),
    doneText: "招待を取り消しました。",
    refreshesCompanyState: false,
  },
} as const satisfies Record<OperationName, Operation>;

export const OPERATION_NAMES = Struct.keys(COMPANY_OPERATIONS);

export const OPERATIONS_CHANGING_COMPANY = OPERATION_NAMES.filter(
  (name) => COMPANY_OPERATIONS[name].refreshesCompanyState,
);

export const OPERATIONS_KEEPING_COMPANY = OPERATION_NAMES.filter(
  (name) => !COMPANY_OPERATIONS[name].refreshesCompanyState,
);

export const OPERATIONS_ON_COMPANIES = OPERATION_NAMES.filter(
  (name) => COMPANY_OPERATIONS[name].path === COMPANIES_PATH,
);

export const startHeld = ({ play }: AccountAppOpened, api: CompaniesApi, name: OperationName) =>
  Effect.gen(function* () {
    const { arrange, prepare, start, request } = COMPANY_OPERATIONS[name];
    yield* arrange(api, play);
    const held = api.hold(request);
    yield* prepare(play);
    yield* start.press(play);
    yield* arrived;
    return held;
  });

export const NEWER_REFRESH_DONE = "新しい読み直しの完了";
export const OLDER_REFRESH_DONE = "古い読み直しの完了";

export const afterOlderRefreshArrivesLast = <A, E>(
  body: (opened: AccountAppOpened) => Effect.Effect<A, E>,
) => {
  const api = companiesApi();
  return runCompaniesApp(api, (opened) =>
    Effect.gen(function* () {
      const refreshes = api.hold(MEMBERSHIPS);
      for (const doneText of [OLDER_REFRESH_DONE, NEWER_REFRESH_DONE]) {
        opened.play.root.send(
          AccountMessage.UpdatedCompanyStatePage({
            texts: { maybeDoneText: Option.some(doneText), actionText: "事業所を作成しました" },
          }),
        );
        yield* arrived;
      }
      const both = [OWNED_COMPANY, MANAGED_COMPANY];
      refreshes[1]?.(membershipsAnswer(MANAGED_COMPANY, both));
      yield* arrived;
      refreshes[0]?.(membershipsAnswer(OWNED_COMPANY, both));
      yield* arrived;
      return yield* body(opened);
    }),
  );
};
