import { Context, Effect, Layer } from "effect";
import { Component, Router } from "effect/ui";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import {
  LoadCompanyState,
  RefreshCompanyState,
  SwitchCompany,
} from "../../account/current-company";
import { SignOut } from "../../auth/sign-out";
import {
  answer,
  button,
  passes,
  rowWith,
  screenOf,
  SELF,
  type Wire,
  wire,
} from "../../shared/__tests__/screen";
import {
  addedCompany,
  invitationOnWire,
  memberOnWire,
  membershipOnWire,
} from "../../shared/__tests__/wire-rows";
import { FocusPageTitle, RestorePageTitleFocus } from "../focus-page-title";
import { LoadReleasedFeatures } from "../released-features";
import { ShowNotice } from "../toast-view";
import { accountAppProviding } from "../account/main";
import { ACCOUNT_PAGES } from "../account/pages";
import { ACCOUNT_ROUTER, AccountRoute } from "../account/route";
import { type DocumentLeft, recordingDocumentNavigation } from "./document-navigation-fakes";

export const COMPANY_A = membershipOnWire("company-a", "事業所A");
export const COMPANY_B = membershipOnWire("company-b", "事業所B", "PERSONAL", "ADMIN");

export const memberships = (
  currentId: string | null,
  companies: ReadonlyArray<typeof COMPANY_A> = [COMPANY_A, COMPANY_B],
) => answer({ current_company_id: currentId, memberships: companies });

export const members = (selfRole: string, mateId: string, mateName: string) =>
  answer({
    members: [memberOnWire(SELF.id, "自分", selfRole), memberOnWire(mateId, mateName, "MEMBER")],
  });

export const MEMBERSHIPS = "GET /api/account/memberships";
export const SWITCH_COMPANY = "POST /api/account/current-company";
export const RELEASED_FEATURES = "GET /api/released-features";
export const SIGN_OUT = "POST /api/auth/sign-out";
export const UPDATE_USER = "POST /api/auth/update-user";
export const DELETE_ACCOUNT = "POST /api/account/delete";
export const ADD_COMPANY = "POST /api/account/companies/add";
export const SESSION = "GET /api/auth/get-session";
export const SESSIONS = "GET /api/auth/list-sessions";
export const MFA_STATUS = "GET /api/account/mfa";
const A = "/api/account/companies/company-a";
const B = "/api/account/companies/company-b";
export const UPDATE_A = `POST ${A}`;
export const DELETE_A = `POST ${A}/delete`;
export const TRANSFER_A = `POST ${A}/transfer-ownership`;
export const LEAVE_A = `POST ${A}/members/${SELF.id}/remove`;
export const LEAVE_B = `POST ${B}/members/${SELF.id}/remove`;
export const MEMBERS_A = `GET ${A}/members`;
export const MEMBERS_B = `GET ${B}/members`;
export const CHANGE_ROLE = `POST ${A}/members/user-mate/role`;
export const REMOVE_MATE = `POST ${A}/members/user-mate/remove`;
export const INVITE = `POST ${A}/invitations`;
export const REVOKE = `POST ${A}/invitations/invitation-1/revoke`;

const INVITATION = invitationOnWire("invitation-1", "invited@example.com");

export const ADDED_COMPANY = addedCompany("新事業所");

export const UPDATED_A = {
  company: {
    id: COMPANY_A.company_id,
    name: COMPANY_A.company_name,
    org_code: COMPANY_A.company_org_code,
    activation_status: "ACTIVE",
  },
};

export const CREATED_INVITATION = { invitation: INVITATION, reused: false };

const ROUTES = {
  [MEMBERSHIPS]: memberships(COMPANY_A.company_id),
  [SWITCH_COMPANY]: answer({ ok: true, company_id: COMPANY_B.company_id }),
  [RELEASED_FEATURES]: answer({}),
  [SIGN_OUT]: answer({ success: true }),
  [UPDATE_USER]: answer({ status: true }),
  [DELETE_ACCOUNT]: answer({ ok: true }),
  [ADD_COMPANY]: answer(ADDED_COMPANY),
  [UPDATE_A]: answer(UPDATED_A),
  [DELETE_A]: answer({ ok: true, account_deleted: false }),
  [TRANSFER_A]: answer({ ok: true }),
  [LEAVE_A]: answer({ ok: true, account_deleted: false }),
  [LEAVE_B]: answer({ ok: true, account_deleted: false }),
  [MEMBERS_A]: members("OWNER", "user-mate", "仲間"),
  [MEMBERS_B]: members("ADMIN", "user-b", "事業所B の人"),
  [CHANGE_ROLE]: answer({ ok: true }),
  [REMOVE_MATE]: answer({ ok: true, account_deleted: false }),
  [`GET ${A}/invitations`]: answer({ invitations: [INVITATION] }),
  [`GET ${B}/invitations`]: answer({ invitations: [] }),
  [INVITE]: answer(CREATED_INVITATION),
  [REVOKE]: answer({ ok: true }),
  [MFA_STATUS]: answer({ enabled: true, recovery_codes_remaining: 7 }),
  "GET /api/account/passkeys": answer({ passkeys: [] }),
  [SESSIONS]: answer([
    {
      id: "s1",
      userAgent: "Firefox on Linux",
      ipAddress: "127.0.0.1",
      expiresAt: "2026-11-09T09:00:00.000Z",
    },
  ]),
  "GET /api/auth/list-accounts": answer([{ id: "a1", providerId: "github", accountId: "12345" }]),
};

export const accountWire = (routes: Parameters<typeof wire>[0] = {}) =>
  wire({ ...ROUTES, ...routes });

export const openAccountApp = (url: string, api: Wire = accountWire()) =>
  Effect.gen(function* () {
    const history = Router.memoryHistory(url);
    const context = yield* Layer.build(
      Layer.mergeAll(Router.memory({ ...ACCOUNT_ROUTER, history }), api.layer),
    );
    const left: Array<DocumentLeft> = [];
    let titleFocuses = 0;
    const services = Layer.mergeAll(
      ACCOUNT_PAGES,
      ShowNotice.layer,
      LoadReleasedFeatures.layer,
      LoadCompanyState.layer,
      SwitchCompany.layer,
      RefreshCompanyState.layer,
      SignOut.layer,
      Router.Push.layer,
      FocusPageTitle.toLayer(() =>
        Effect.sync(() => {
          titleFocuses += 1;
          return Component.noop;
        }),
      ),
      RestorePageTitleFocus.toLayer(() => Effect.succeed(Component.noop)),
      recordingDocumentNavigation((entry) => {
        left.push(entry);
      }),
    );
    const screen = yield* screenOf(
      HtmlPlay.make(accountAppProviding(services), Router.props(AccountRoute)).pipe(
        Effect.provide(context),
      ),
      api,
    );
    const router = Context.get(context, Router.Router);
    const visit = (path: string) => Effect.andThen(router.navigate(path), passes(0));
    return {
      ...screen,
      history,
      left,
      router,
      visit,
      hold: api.hold,
      titleFocuses: () => titleFocuses,
    };
  });

export type AccountApp = Effect.Success<ReturnType<typeof openAccountApp>>;

export const COMPANIES = "/account/companies";
export const MEMBERS = "/account/members";
export const SETTINGS = "/account/company-settings";
export const SECURITY = "/account/security";

export const heading = (name: string) => HtmlLocator.role("heading", { name });
export const dialog = (name: string) => HtmlLocator.role("dialog", { name });
export const exactly = (text: string) => Locator.text(text, { exact: true });
export const switcher = HtmlLocator.label("事業所を切り替え");
export const logout = button("ログアウト");
export const companyName = HtmlLocator.label("事業所名");
export const email = HtmlLocator.label("メールアドレス");
export const mateRole = HtmlLocator.label("user-mate@example.com の役割");
export const DELETION_DIALOG = dialog("事業所削除の確認");
export const NOT_OWNER = exactly("事業所設定の編集はオーナーのみ可能です。");

export const rowOf = (name: string) => rowWith(Locator.className("py-3"), name);
export const leaveOf = (name: string) =>
  Locator.inside(rowOf(name), button(`「${name}」から抜ける`));
export const switchOf = (name: string) => Locator.inside(rowOf(name), button(`「${name}」に切替`));

export const memberRowOf = (id: string) =>
  rowWith(HtmlLocator.role("listitem"), `${id}@example.com`);
