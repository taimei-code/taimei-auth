import { Effect, Layer, Struct } from "effect";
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
  DELETE_OF_A,
  deletedCompany,
  INVITATIONS_PATH_OF_A,
  INVITED,
  OWNED_COMPANY,
  MANAGED_COMPANY,
  leaveButtonOf,
  leavePathOf,
  leftCompany,
  MEMBERSHIPS,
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
import { EMAIL_INPUT, INVITE, REVOKE } from "../../invitation/__tests__/member-invitations-play";
import {
  OPEN_TRANSFER,
  TRANSFER,
  whileSignedIn,
} from "../../shared/__tests__/ownership-transfer-screen";
import { runScoped } from "../../shared/__tests__/effect-ui-runners";
import { createdOnWire } from "../../shared/__tests__/invitations-answer";
import { arrived } from "../../shared/__tests__/held-spa-http-client";
import { ACCOUNT_PAGES } from "../account/pages";
import { MEMBERS_PAGE_ONLY_INVITING } from "./account-members-stand-in";
import { type AccountAppFakes, type AccountAppOpened, runAccountAppAt } from "./account-app-play";

const COMPANIES_PATH = "/account/companies";
export const SETTINGS_PATH = "/account/company-settings";
const MEMBERS_PATH = "/account/members";

const INVITEE_EMAIL = "new@example.com";

const PAGES = Layer.merge(ACCOUNT_PAGES, MEMBERS_PAGE_ONLY_INVITING);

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
          { ...fakes, pages: PAGES, spaHttpClient: api.layer },
        ),
      ),
    ),
  );

export const refreshCountOf = (api: CompaniesApi) => api.countOf(MEMBERSHIPS) - 1;

type Play = AccountAppOpened["play"];

type Operation = Readonly<{
  path: string;
  request: string;
  arrange: (api: CompaniesApi, play: Play) => Effect.Effect<void, UiPlay.StepError>;
  prepare: (play: Play) => Effect.Effect<void, UiPlay.StepError>;
  start: Locator.Locator;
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
  | "invitation"
  | "revocation";

export const COMPANY_OPERATIONS = {
  addition: {
    path: COMPANIES_PATH,
    request: ADD_COMPANY,
    arrange: nothing,
    prepare: (play) =>
      Effect.andThen(play.click(OPEN_ADDITION), play.type(NAME_INPUT, COMPANY_NAME)),
    start: CREATE,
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
    start: leaveButtonOf(MANAGED_COMPANY),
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
    start: TRANSFER,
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
    start: SAVE,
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
    start: CONFIRM_DELETION,
    settleFailure: (play) => settleDeletionDialog(play.root),
    succeeded: deletedCompany,
    doneText: "「事業所A」を削除しました。",
    refreshesCompanyState: true,
  },
  invitation: {
    path: MEMBERS_PATH,
    request: `POST ${INVITATIONS_PATH_OF_A}`,
    arrange: nothing,
    prepare: (play) => play.type(EMAIL_INPUT, INVITEE_EMAIL),
    start: INVITE,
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
    start: REVOKE,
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
    yield* play.click(start);
    yield* arrived;
    return held;
  });
