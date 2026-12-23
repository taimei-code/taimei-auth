import { Effect, Struct } from "effect";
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
  OWNED_COMPANY,
  MANAGED_COMPANY,
  leaveButtonOf,
  leavePathOf,
  leftCompany,
  MEMBERSHIPS,
  refuseLeaveOfSoleOwner,
  TRANSFER_OF_A,
  transferred,
  whileSignedIn,
} from "../../company/__tests__/companies-play";
import { OPEN_TRANSFER, TRANSFER } from "../../shared/__tests__/ownership-transfer-screen";
import { runScoped } from "../../shared/__tests__/effect-ui-runners";
import { arrived } from "../../shared/__tests__/held-spa-http-client";
import { ACCOUNT_PAGES } from "../account/pages";
import { type AccountAppFakes, type AccountAppOpened, runAccountAppAt } from "./account-app-play";

export const runCompaniesApp = <A, E>(
  api: CompaniesApi,
  body: (opened: AccountAppOpened) => Effect.Effect<A, E>,
  fakes: AccountAppFakes = {},
): Promise<A> =>
  runScoped(
    whileSignedIn(
      Effect.promise(() =>
        runAccountAppAt(
          "/account/companies",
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

type Operation = Readonly<{
  request: string;
  arrange: (api: CompaniesApi, play: Play) => Effect.Effect<void, UiPlay.StepError>;
  prepare: (play: Play) => Effect.Effect<void, UiPlay.StepError>;
  start: Locator.Locator;
  succeeded: () => Response;
  doneText: string;
}>;

const nothing = () => Effect.void;

export type OperationName = "addition" | "leave" | "transfer";

export const COMPANY_OPERATIONS = {
  addition: {
    request: ADD_COMPANY,
    arrange: nothing,
    prepare: (play) =>
      Effect.andThen(play.click(OPEN_ADDITION), play.type(NAME_INPUT, COMPANY_NAME)),
    start: CREATE,
    succeeded: addedCompany,
    doneText: "「新事業所」を作成し、現在の事業所に切り替えました。",
  },
  leave: {
    request: leavePathOf(MANAGED_COMPANY),
    arrange: nothing,
    prepare: nothing,
    start: leaveButtonOf(MANAGED_COMPANY),
    succeeded: leftCompany,
    doneText: "「事業所B」から抜けました。",
  },
  transfer: {
    request: TRANSFER_OF_A,
    arrange: (api, play) => {
      refuseLeaveOfSoleOwner(api);
      return play.click(leaveButtonOf(OWNED_COMPANY)).pipe(Effect.andThen(arrived));
    },
    prepare: (play) => play.click(OPEN_TRANSFER).pipe(Effect.andThen(arrived)),
    start: TRANSFER,
    succeeded: transferred,
    doneText: "メイト にオーナーを委譲しました。",
  },
} as const satisfies Record<OperationName, Operation>;

export const OPERATION_NAMES = Struct.keys(COMPANY_OPERATIONS);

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
