import { Effect, Layer, Schema } from "effect";
import { Component } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import type { Role } from "@core/membership/policy";

import { CompanyChangedSignal } from "../../account/company-changed-signal";
import { CompanyMemberships, type Membership } from "../../account/current-company";
import { OwnAccountDeletedSignal } from "../../account/own-account-deleted-signal";
import { MembersPage, PageEvents } from "../../account/page-contracts";
import { PageOperations } from "../../account/page-operations";
import { runOnTestHost } from "../../shared/__tests__/effect-ui-runners";
import { arrived } from "../../shared/__tests__/held-spa-http-client";
import { invitationsAnswer, invitationsPathOf } from "../../shared/__tests__/invitations-answer";
import { dispatchToMounted, type MountedRoot } from "../../shared/__tests__/mounted-component";
import {
  memberOnWire,
  removedMember,
  SELF_USER_ID,
  whileSignedIn,
} from "../../shared/__tests__/ownership-transfer-screen";
import { reopeningControls } from "../../shared/__tests__/reopening-controls";
import { routedSpaHttpClient } from "../../shared/__tests__/routed-spa-http-client";
import { Members, MembersMessage } from "../pages/Members";

const COMPANY_ID = "company-a";

export const membershipOf = (role: Role): Membership => ({
  companyId: COMPANY_ID,
  companyName: "事業所A",
  orgCode: "CORPORATE",
  role,
});

export const currentAs = (role: Role): CompanyMemberships =>
  CompanyMemberships.Current({ current: membershipOf(role), memberships: [membershipOf(role)] });

export const OWNER_USER_ID = "user-owner";
export const MATE_USER_ID = "user-mate";

const button = (name: string) => HtmlLocator.role("button", { name });

export const MEMBERS_HEADING = HtmlLocator.role("heading", { name: "メンバー" });
export const MEMBERS_REGION = HtmlLocator.role("region", { name: "メンバー一覧" });
export const REMOVE = button("削除");
export const REMOVAL_DIALOG = HtmlLocator.role("dialog", { name: "メンバーの削除" });
export const CONFIRM_REMOVAL = button("削除する");
export const CANCEL_REMOVAL = button("キャンセル");
export const CLOSE_REMOVAL = button("閉じる");

export const memberRowOf = (userId: string) =>
  Locator.make(`member row of ${userId}`, (root) =>
    Locator.all(root, HtmlLocator.role("listitem")).filter((node) =>
      Locator.textOf(node).includes(`${userId}@example.com`),
    ),
  );

export const roleSelectOf = (userId: string) => HtmlLocator.label(`${userId}@example.com の役割`);

export const LIST_MEMBERS = `GET /api/account/companies/${COMPANY_ID}/members`;
export const LIST_INVITATIONS = `GET ${invitationsPathOf(COMPANY_ID)}`;
export const REMOVE_MATE = `POST /api/account/companies/${COMPANY_ID}/members/${MATE_USER_ID}/remove`;

export const membersAnswer = (role: Role, mateRole: Role = "MEMBER") =>
  Response.json({
    members: [
      memberOnWire(SELF_USER_ID, "自分", role),
      memberOnWire(OWNER_USER_ID, "オーナー", "OWNER"),
      memberOnWire(MATE_USER_ID, "仲間", mateRole),
    ],
  });

export const memberOf = (userId: string, label: string, role: Role) => ({
  userId,
  label,
  email: `${userId}@example.com`,
  role,
});

const membersApi = (role: Role) =>
  routedSpaHttpClient([
    [LIST_MEMBERS, () => membersAnswer(role)],
    [LIST_INVITATIONS, () => Response.json(invitationsAnswer())],
    [REMOVE_MATE, () => removedMember()],
  ]);

type MembersApi = ReturnType<typeof membersApi>;

const Props = Schema.Struct({
  opening: Schema.String,
  companyMemberships: MembersPage.props.fields.companyMemberships,
});

const membersHost = (api: MembersApi) =>
  Html.component({
    name: "MembersHost",
    props: Props,
    model: Schema.Null,
    message: PageEvents,
    events: PageEvents,
  })
    .make({
      init: () => null,
      update: {
        Notified: ($, event) => $.emit(event),
        RequiredSignIn: ($, event) => $.emit(event),
        RequiredReauthentication: ($, event) => $.emit(event),
      },
      view: (h) =>
        MembersPage.render(h, {
          key: h.props.opening,
          props: { companyMemberships: h.props.companyMemberships, search: {} },
          onEmit: {
            Notified: (event) => event,
            RequiredSignIn: (event) => event,
            RequiredReauthentication: (event) => event,
          },
          fallback: () => h.p("準備中"),
        }),
    })
    .pipe(
      Component.provide(
        MembersPage.toLayer(Members).pipe(
          Layer.provide(
            Layer.mergeAll(api.layer, OwnAccountDeletedSignal.layer, CompanyChangedSignal.layer),
          ),
        ),
      ),
      Component.provide([
        { provider: PageOperations, props: () => ({ isCompanyChanging: false }) },
      ]),
    );

const openMembers = (api: MembersApi, companyMemberships: CompanyMemberships) =>
  Effect.gen(function* () {
    const first = { opening: "1", companyMemberships };
    const play = yield* HtmlPlay.make(membersHost(api), first);
    yield* Effect.addFinalizer(() => api.answerWaiting);
    yield* arrived;
    const { reopen } = reopeningControls(play, first);
    return { play, api, reopen: Effect.sync(reopen).pipe(Effect.andThen(arrived)) };
  });

type MembersOpened = Effect.Success<ReturnType<typeof openMembers>>;

export const runMembersPage = <A, E>(
  role: Role,
  body: (opened: MembersOpened) => Effect.Effect<A, E>,
  companyMemberships: CompanyMemberships = currentAs(role),
) =>
  runOnTestHost(
    whileSignedIn(Effect.flatMap(openMembers(membersApi(role), companyMemberships), body)),
  );

export const removeButtonOf = (userId: string) => Locator.inside(memberRowOf(userId), REMOVE);

export const sendToMembers = (root: MountedRoot, message: typeof MembersMessage.Type) =>
  dispatchToMounted(root, "MembersPage", message);

export const settleRemovalDialog = (root: MountedRoot) =>
  sendToMembers(root, MembersMessage.SettledConfirmationClose());
