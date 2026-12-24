import { NOTHING_RELEASED } from "@core/feature-flag-contract";
import { Effect, Layer, Option, type Scope } from "effect";
import { Router } from "effect/ui";
import { HtmlPlay } from "effect/ui/html/testing";
import type { TestHost } from "effect/ui/testing";

import { COMPANY_A, COMPANY_B, currentOf } from "../../account/__tests__/company-memberships";
import {
  type CompanyMemberships,
  CurrentCompanyMessage,
  LoadCompanyState,
  LoadCompanyStateOutcome,
  type Membership,
  RefreshCompanyState,
  SwitchCompany,
} from "../../account/current-company";
import { runOnTestHost } from "../../shared/__tests__/effect-ui-runners";
import {
  fetchStub,
  replyingSpaHttpClient,
  spaHttpClientOver,
} from "../../shared/__tests__/replying-spa-http-client";
import { LoadReleasedFeatures } from "../../shared/released-features";
import type { SpaHttpClient, UnannouncedSpaRequests } from "../../shared/spa-http-client";
import { ShowNotice } from "../../shared/ui/toast-view";
import { accountAppProviding, SignOut } from "../account/main";
import type { ACCOUNT_PAGES } from "../account/pages";
import { ACCOUNT_ROUTER, AccountRoute } from "../account/route";
import { type DocumentLeft, recordingDocumentNavigation } from "./document-navigation-fakes";
import { STAND_IN_PAGES } from "./account-stand-in-pages";

export const stateWithCurrent = (current: Membership): CompanyMemberships =>
  currentOf(current, [COMPANY_A, COMPANY_B]);

type Issued =
  | DocumentLeft
  | Readonly<{ _tag: "LoadReleasedFeatures" | "LoadCompanyState" | "SignOut" }>
  | Readonly<{ _tag: "SwitchCompany"; companyId: string }>
  | Readonly<{ _tag: "RefreshCompanyState"; refreshNumber: number }>;

type Answers = Readonly<{
  releasedFeatures: () => Effect.Effect<typeof NOTHING_RELEASED>;
  companyState: () => Effect.Effect<LoadCompanyStateOutcome>;
  switchCompany: () => Effect.Effect<CurrentCompanyMessage>;
  refreshCompanyState: (refreshNumber: number) => Effect.Effect<CurrentCompanyMessage>;
  signOut: () => Effect.Effect<"signedOut" | "failed">;
}>;

const DEFAULT_ANSWERS: Answers = {
  releasedFeatures: () => Effect.succeed(NOTHING_RELEASED),
  companyState: () =>
    Effect.succeed(
      LoadCompanyStateOutcome.SucceededLoadCompanyState({ state: stateWithCurrent(COMPANY_A) }),
    ),
  switchCompany: () => Effect.succeed(CurrentCompanyMessage.SucceededSwitchCompany()),
  refreshCompanyState: (refreshNumber) =>
    Effect.succeed(
      CurrentCompanyMessage.SucceededRefreshCompanyState({
        refreshNumber,
        state: stateWithCurrent(COMPANY_A),
        maybeDoneText: Option.none(),
      }),
    ),
  signOut: () => Effect.succeed("signedOut"),
};

export type AccountAppFakes = Readonly<{
  answers?: Partial<Answers>;
  pages?: typeof STAND_IN_PAGES | typeof ACCOUNT_PAGES;
  spaHttpClient?: Layer.Layer<SpaHttpClient | UnannouncedSpaRequests>;
  deleteAccountAnswer?: () => Promise<Response>;
}>;

const spaHttpClientOf = ({ spaHttpClient, deleteAccountAnswer }: AccountAppFakes) =>
  spaHttpClient ??
  (deleteAccountAnswer === undefined
    ? replyingSpaHttpClient().layer
    : spaHttpClientOver(fetchStub(deleteAccountAnswer)));

const fakeServices = (issued: Array<Issued>, fakes: AccountAppFakes) => {
  const answers = { ...DEFAULT_ANSWERS, ...fakes.answers };
  const recording = (entry: Issued) =>
    Effect.sync(() => {
      issued.push(entry);
    });
  return Layer.mergeAll(
    fakes.pages ?? STAND_IN_PAGES,
    ShowNotice.layer,
    LoadReleasedFeatures.toLayer(() =>
      recording({ _tag: "LoadReleasedFeatures" }).pipe(Effect.andThen(answers.releasedFeatures)),
    ),
    fakes.spaHttpClient === undefined
      ? LoadCompanyState.toLayer(() =>
          recording({ _tag: "LoadCompanyState" }).pipe(Effect.andThen(answers.companyState)),
        )
      : LoadCompanyState.layer,
    SwitchCompany.toLayer(({ companyId }) =>
      recording({ _tag: "SwitchCompany", companyId }).pipe(Effect.andThen(answers.switchCompany)),
    ),
    fakes.spaHttpClient === undefined
      ? RefreshCompanyState.toLayer(({ refreshNumber }) =>
          recording({ _tag: "RefreshCompanyState", refreshNumber }).pipe(
            Effect.andThen(() => answers.refreshCompanyState(refreshNumber)),
          ),
        )
      : RefreshCompanyState.layer,
    SignOut.toLayer(() => recording({ _tag: "SignOut" }).pipe(Effect.andThen(answers.signOut))),
    Router.Push.layer,
    recordingDocumentNavigation((left) => {
      issued.push(left);
    }),
  );
};

const mountedAccountApp = (issued: Array<Issued>, fakes: AccountAppFakes) =>
  HtmlPlay.make(accountAppProviding(fakeServices(issued, fakes)), Router.props(AccountRoute));

export type AccountAppOpened = Readonly<{
  play: Effect.Success<ReturnType<typeof mountedAccountApp>>;
  history: ReturnType<typeof Router.memoryHistory>;
  router: Router.Router;
  issued: ReadonlyArray<Issued>;
}>;

export const runAccountAppAt = <A, E>(
  url: string,
  body: (opened: AccountAppOpened) => Effect.Effect<A, E, Scope.Scope | TestHost.TestHost>,
  fakes: AccountAppFakes = {},
): Promise<A> => {
  const history = Router.memoryHistory(url);
  const issued: Array<Issued> = [];
  return runOnTestHost(
    Effect.gen(function* () {
      const router = yield* Router.Router;
      const play = yield* mountedAccountApp(issued, fakes);
      return yield* body({ play, history, router, issued });
    }).pipe(
      Effect.provide(
        Layer.mergeAll(Router.memory({ ...ACCOUNT_ROUTER, history }), spaHttpClientOf(fakes)),
      ),
    ),
  );
};

export const issuedTagsOf = (issued: ReadonlyArray<Issued>) => issued.map(({ _tag }) => _tag);

export const countOf = (issued: ReadonlyArray<Issued>, tag: Issued["_tag"]) =>
  issuedTagsOf(issued).filter((issuedTag) => issuedTag === tag).length;

export const untilIssued = (issued: ReadonlyArray<Issued>, tag: Issued["_tag"]) =>
  Effect.promise(async () => {
    for (let turn = 0; turn < 1_000 && countOf(issued, tag) === 0; turn += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    if (countOf(issued, tag) === 0) {
      throw new Error(`${tag} の Command が出なかった`);
    }
  });
