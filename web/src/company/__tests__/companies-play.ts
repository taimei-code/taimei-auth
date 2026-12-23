import { Effect, Layer, Schema } from "effect";
import { Component } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { CompanyChangedSignal } from "../../account/company-changed-signal";
import { CompanyMemberships, type Membership, Switching } from "../../account/current-company";
import { OwnAccountDeletedSignal } from "../../account/own-account-deleted-signal";
import { CompaniesPage, CompaniesPageEvents } from "../../account/page-contracts";
import { PageOperations } from "../../account/page-operations";
import {
  invitationOnWire,
  invitationsAnswer,
  invitationsPathOf,
} from "../../shared/__tests__/invitations-answer";
import { wireMembershipOf } from "../../shared/__tests__/company-memberships-answer";
import { runOnTestHost } from "../../shared/__tests__/effect-ui-runners";
import { membersOnWire, SELF_USER_ID } from "../../shared/__tests__/ownership-transfer-screen";
import { reopeningControls } from "../../shared/__tests__/reopening-controls";
import { arrived } from "../../shared/__tests__/held-spa-http-client";
import { answeringFetchWith } from "../../shared/__tests__/replying-spa-http-client";
import { refused, routedSpaHttpClient } from "../../shared/__tests__/routed-spa-http-client";
import { Companies } from "../pages/Companies";
import { CREATED_ON_WIRE } from "./add-company-play";

export const OWNED_COMPANY = {
  companyId: "company-a",
  companyName: "事業所A",
  orgCode: "CORPORATE",
  role: "OWNER",
} as const satisfies Membership;

export const MANAGED_COMPANY = {
  companyId: "company-b",
  companyName: "事業所B",
  orgCode: "PERSONAL",
  role: "ADMIN",
} as const satisfies Membership;

export const JOINED_COMPANY = {
  companyId: "company-c",
  companyName: "事業所C",
  orgCode: "CORPORATE",
  role: "MEMBER",
} as const satisfies Membership;

export const MEMBERSHIPS_OF_BOTH = CompanyMemberships.Current({
  current: OWNED_COMPANY,
  memberships: [OWNED_COMPANY, MANAGED_COMPANY],
});

export const MATE = { userId: "user-mate", label: "メイト" };

export const SOLE_OWNER_CANNOT_LEAVE =
  "唯一のオーナーは事業所から抜けられません。先にオーナーを委譲してください。";

export const MEMBERSHIPS = "GET /api/account/memberships";
export const leavePathOf = ({ companyId }: Membership) =>
  `POST /api/account/companies/${companyId}/members/${SELF_USER_ID}/remove`;
export const ADD_COMPANY = "POST /api/account/companies/add";
export const CANDIDATES_OF_A = `GET /api/account/companies/${OWNED_COMPANY.companyId}/members`;
export const TRANSFER_OF_A = `POST /api/account/companies/${OWNED_COMPANY.companyId}/transfer-ownership`;

export const UPDATE_OF_A = `POST /api/account/companies/${OWNED_COMPANY.companyId}`;
export const DELETE_OF_A = `POST /api/account/companies/${OWNED_COMPANY.companyId}/delete`;

export const INVITATIONS_PATH_OF_A = invitationsPathOf(OWNED_COMPANY.companyId);
export const INVITED = invitationOnWire("invitation-1", "invited@example.com");

export const membershipsAnswer = (
  current: Membership,
  memberships: ReadonlyArray<Membership> = [current],
) =>
  Response.json({
    current_company_id: current.companyId,
    memberships: memberships.map(wireMembershipOf),
  });

export const leftCompany = (accountDeleted = false) =>
  Response.json({ ok: true, account_deleted: accountDeleted });

export const addedCompany = () => Response.json(CREATED_ON_WIRE);

export const updatedCompany = () =>
  Response.json({
    company: {
      id: OWNED_COMPANY.companyId,
      name: OWNED_COMPANY.companyName,
      org_code: OWNED_COMPANY.orgCode,
      activation_status: "ACTIVE",
    },
  });

export const deletedCompany = leftCompany;

export const transferred = () => Response.json({ ok: true });

const candidatesOfA = () => Response.json(membersOnWire([MATE.userId, MATE.label]));

export const companiesApi = () =>
  routedSpaHttpClient([
    [MEMBERSHIPS, () => membershipsAnswer(OWNED_COMPANY, [OWNED_COMPANY, MANAGED_COMPANY])],
    [leavePathOf(OWNED_COMPANY), () => leftCompany()],
    [leavePathOf(MANAGED_COMPANY), () => leftCompany()],
    [ADD_COMPANY, addedCompany],
    [CANDIDATES_OF_A, candidatesOfA],
    [`GET ${INVITATIONS_PATH_OF_A}`, () => Response.json(invitationsAnswer(INVITED))],
    [TRANSFER_OF_A, transferred],
    [UPDATE_OF_A, updatedCompany],
    [DELETE_OF_A, () => deletedCompany()],
  ]);

export type CompaniesApi = ReturnType<typeof companiesApi>;

export const refuseLeaveOfSoleOwner = (api: CompaniesApi) =>
  api.answerWith(leavePathOf(OWNED_COMPANY), () => refused(409, "LastOwner"));

export const whileSignedIn = <A, E, R>(body: Effect.Effect<A, E, R>) =>
  answeringFetchWith(async () =>
    Response.json({
      session: { id: "session-1", token: "session-token" },
      user: { id: SELF_USER_ID, name: "山田", email: "yamada@example.com", image: null },
    }),
  ).pipe(Effect.andThen(body));

export const rowOf = ({ companyName }: Membership) =>
  Locator.make(`row of ${companyName}`, (root) =>
    Locator.all(root, Locator.className("py-3")).filter((node) =>
      Locator.textOf(node).includes(companyName),
    ),
  );

const button = (name: string) => HtmlLocator.role("button", { name });

export const SWITCH = button("切替");
export const LEAVE = button("抜ける");

export const leaveButtonOf = (membership: Membership) => Locator.inside(rowOf(membership), LEAVE);

const Props = Schema.Struct({
  opening: Schema.String,
  companyMemberships: CompaniesPage.props.fields.companyMemberships,
});

const companiesHost = (api: CompaniesApi) =>
  Html.component({
    name: "CompaniesHost",
    props: Props,
    model: Schema.Null,
    message: CompaniesPageEvents,
    events: CompaniesPageEvents,
  })
    .make({
      init: () => null,
      update: {
        Notified: ($, event) => $.emit(event),
        RequiredSignIn: ($, event) => $.emit(event),
        RequiredReauthentication: ($, event) => $.emit(event),
        UpdatedCompanyState: ($, event) => $.emit(event),
        SelectedCompany: ($, event) => $.emit(event),
      },
      view: (h) =>
        CompaniesPage.render(h, {
          key: h.props.opening,
          props: {
            companyMemberships: h.props.companyMemberships,
            switching: Switching.Idle(),
            focusesTitle: false,
          },
          onEmit: {
            Notified: (event) => event,
            RequiredSignIn: (event) => event,
            RequiredReauthentication: (event) => event,
            UpdatedCompanyState: (event) => event,
            SelectedCompany: (event) => event,
          },
          fallback: () => h.p("準備中"),
        }),
    })
    .pipe(
      Component.provide(
        CompaniesPage.toLayer(Companies).pipe(
          Layer.provide(
            Layer.mergeAll(api.layer, OwnAccountDeletedSignal.layer, CompanyChangedSignal.layer),
          ),
        ),
      ),
      Component.provide([
        { provider: PageOperations, props: () => ({ isCompanyChanging: false }) },
      ]),
    );

const openCompanies = (api: CompaniesApi, companyMemberships: CompanyMemberships) =>
  Effect.gen(function* () {
    const first = { opening: "1", companyMemberships };
    const play = yield* HtmlPlay.make(companiesHost(api), first);
    yield* Effect.addFinalizer(() => api.answerWaiting);
    yield* arrived;
    const { reopen } = reopeningControls(play, first);
    return { play, api, reopen: Effect.sync(reopen).pipe(Effect.andThen(arrived)) };
  });

export type CompaniesOpened = Effect.Success<ReturnType<typeof openCompanies>>;

export const runCompaniesPage = <A, E>(
  api: CompaniesApi,
  companyMemberships: CompanyMemberships,
  body: (opened: CompaniesOpened) => Effect.Effect<A, E>,
) => runOnTestHost(whileSignedIn(Effect.flatMap(openCompanies(api, companyMemberships), body)));

export const settledClick = ({ play }: CompaniesOpened, target: Locator.Locator) =>
  play.click(target).pipe(Effect.andThen(arrived));
