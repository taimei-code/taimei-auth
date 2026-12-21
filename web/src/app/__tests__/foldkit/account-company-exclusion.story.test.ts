import { describe, expect, test } from "bun:test";
import { Effect, Option } from "effect";
import {
  Command,
  expect as expectScene,
  given as givenScene,
  Mount,
  role,
  scene,
  selector,
  within,
} from "foldkit/scene";
import { fromString } from "foldkit/url";

import {
  init,
  LoadCompanyState,
  Message,
  type Model,
  update,
  view,
} from "../../account/foldkit/main";
import { maybePageOf } from "./account-page";
import * as CurrentCompany from "../../../account/foldkit/current-company";
import * as Profile from "../../../account/pages/foldkit/Profile";
import * as AddCompany from "../../../company/foldkit/add-company";
import * as CompanyDeletion from "../../../company/foldkit/company-deletion";
import * as Companies from "../../../company/pages/foldkit/Companies";
import * as CompanySettings from "../../../company/pages/foldkit/CompanySettings";
import * as MemberInvitations from "../../../invitation/foldkit/member-invitations";
import * as OwnershipTransfer from "../../../membership/foldkit/ownership-transfer";
import * as Members from "../../../membership/pages/foldkit/Members";
import { replyingSpaHttpClient } from "../../../shared/__tests__/replying-spa-http-client";
import { pageRequestOf } from "../../../shared/page-request";
import { FIRST_DIALOG_OPENING_RESOLVERS } from "../../../shared/__tests__/foldkit/dialog-resolvers";
import { Dialog } from "../../../shared/foldkit/ui/dialog-view";

const ORIGIN = "https://auth.taimei-code.com";

const wire = replyingSpaHttpClient();

const WIRE_COMPANY_A = {
  id: "membership-a",
  company_id: "company-a",
  company_name: "事業所A",
  company_org_code: "CORPORATE",
  role: "OWNER",
  joined_at: "2026-01-01T00:00:00.000Z",
};

const WIRE_COMPANY_B = {
  ...WIRE_COMPANY_A,
  id: "membership-b",
  company_id: "company-b",
  company_name: "事業所B",
};

const COMPANY_A = {
  companyId: "company-a",
  companyName: "事業所A",
  orgCode: "CORPORATE",
  role: "OWNER",
} as const;

const COMPANY_B = {
  companyId: "company-b",
  companyName: "事業所B",
  orgCode: "CORPORATE",
  role: "OWNER",
} as const;

const SELF_USER_ID = "user-owner";

const MEMBER = {
  userId: "user-member",
  label: "メンバー太郎",
  email: "member@example.com",
  role: "MEMBER",
} as const;

const urlOf = (href: string) =>
  Option.getOrThrowWith(fromString(href), () => new Error(`URL として読めない: ${href}`));

const readyOn = async (path: string): Promise<Model> => {
  wire.answerWith(200, {
    current_company_id: WIRE_COMPANY_A.company_id,
    memberships: [WIRE_COMPANY_A, WIRE_COMPANY_B],
  });
  const loaded = await Effect.runPromise(
    LoadCompanyState().effect.pipe(Effect.provide(wire.layer)),
  );
  return update(init(urlOf(`${ORIGIN}${path}`)).model, loaded).model;
};

const loadedMessageWithCurrent = async (currentCompanyId: string) => {
  wire.answerWith(200, {
    current_company_id: currentCompanyId,
    memberships: [WIRE_COMPANY_A, WIRE_COMPANY_B],
  });
  return Effect.runPromise(LoadCompanyState().effect.pipe(Effect.provide(wire.layer)));
};

const send = (model: Model, message: Message): Model => update(model, message).model;

const sendAll = (model: Model, messages: ReadonlyArray<(current: Model) => Message>): Model =>
  messages.reduce((current, toMessage) => send(current, toMessage(current)), model);

const companiesMessage = (message: Companies.Message) => Message.GotCompaniesMessage({ message });
const addCompanyMessage = (message: AddCompany.Message) =>
  companiesMessage(Companies.Message.GotAddCompanyMessage({ message }));
const transferMessage = (message: OwnershipTransfer.Message) =>
  companiesMessage(Companies.Message.GotOwnershipTransferMessage({ message }));
const settingsMessage = (message: CompanySettings.Message) =>
  Message.GotCompanySettingsMessage({ message });
const deletionMessage = (message: CompanyDeletion.Message) =>
  settingsMessage(CompanySettings.Message.GotCompanyDeletionMessage({ message }));
const membersMessage = (message: Members.Message) => Message.GotMembersMessage({ message });
const invitationsMessage = (message: MemberInvitations.Message) =>
  membersMessage(Members.Message.GotMemberInvitationsMessage({ message }));
const currentCompanyMessage = (message: CurrentCompany.Message) =>
  Message.GotCurrentCompanyMessage({ message });

const selectCompanyB = currentCompanyMessage(
  CurrentCompany.Message.SelectedCompany({ companyId: COMPANY_B.companyId }),
);

type Operation = Readonly<{
  label: string;
  path: string;
  commandName: string;
  prepare: (model: Model) => Model;
  start: (model: Model) => Message;
}>;

const companiesListed = (model: Model): Model =>
  send(
    model,
    companiesMessage(
      Companies.Message.CompletedReadSignedInUserId({
        visit: model.pageVisit,
        maybeUserId: Option.some(SELF_USER_ID),
      }),
    ),
  );

const membersListed = (model: Model): Model =>
  sendAll(model, [
    (current) =>
      membersMessage(
        Members.Message.CompletedReadSelfUserId({
          visit: current.pageVisit,
          maybeUserId: Option.some(SELF_USER_ID),
        }),
      ),
    (current) =>
      membersMessage(
        Members.Message.SucceededLoadMembers({
          visit: current.pageVisit,
          members: [MEMBER],
          reload: { _tag: "Opened" },
        }),
      ),
  ]);

const companiesPageOf = (model: Model) =>
  Option.getOrThrow(
    Option.flatMap(maybePageOf(model), (page) =>
      page._tag === "Companies" ? Option.some(page.model) : Option.none(),
    ),
  );

const transferOpened = (model: Model): Model =>
  sendAll(companiesListed(model), [
    () => companiesMessage(Companies.Message.ClickedTransferOwnership({ membership: COMPANY_A })),
    (current) =>
      transferMessage(
        OwnershipTransfer.Message.SucceededLoadCandidates({
          ...pageRequestOf(companiesPageOf(current).ownershipTransfer),
          candidates: [{ userId: MEMBER.userId, label: MEMBER.label }],
        }),
      ),
  ]);

const ADD_COMPANY: Operation = {
  label: "事業所の追加の送信",
  path: "/account/companies",
  commandName: AddCompany.AddCompany.name,
  prepare: (model) =>
    sendAll(companiesListed(model), [
      () => addCompanyMessage(AddCompany.Message.ClickedAddCompany()),
      () => addCompanyMessage(AddCompany.Message.UpdatedName({ value: "新しい事業所" })),
    ]),
  start: () => addCompanyMessage(AddCompany.Message.SubmittedAddCompanyForm()),
};

const LEAVE_COMPANY: Operation = {
  label: "事業所から抜ける",
  path: "/account/companies",
  commandName: Companies.LeaveCompany.name,
  prepare: companiesListed,
  start: () => companiesMessage(Companies.Message.ClickedLeaveCompany({ membership: COMPANY_B })),
};

const TRANSFER_OWNERSHIP: Operation = {
  label: "オーナーの委譲の確定",
  path: "/account/companies",
  commandName: OwnershipTransfer.TransferOwnership.name,
  prepare: transferOpened,
  start: () =>
    transferMessage(
      OwnershipTransfer.Message.ClickedTransfer({
        candidate: { userId: MEMBER.userId, label: MEMBER.label },
      }),
    ),
};

const SAVE_SETTINGS: Operation = {
  label: "事業所設定の保存",
  path: "/account/company-settings",
  commandName: CompanySettings.UpdateCompany.name,
  prepare: (model) => model,
  start: () => settingsMessage(CompanySettings.Message.SubmittedCompanyForm()),
};

const DELETE_COMPANY: Operation = {
  label: "事業所の削除の確定",
  path: "/account/company-settings",
  commandName: CompanyDeletion.DeleteCompany.name,
  prepare: (model) => send(model, deletionMessage(CompanyDeletion.Message.ClickedDeleteCompany())),
  start: () =>
    deletionMessage(
      CompanyDeletion.Message.ClickedConfirmDeletion({ companyName: COMPANY_A.companyName }),
    ),
};

const CHANGE_ROLE: Operation = {
  label: "メンバーの役割の変更",
  path: "/account/members",
  commandName: Members.ChangeRole.name,
  prepare: membersListed,
  start: () => membersMessage(Members.Message.SelectedRole({ member: MEMBER, value: "ADMIN" })),
};

const REMOVE_MEMBER: Operation = {
  label: "メンバーの削除の確定",
  path: "/account/members",
  commandName: Members.RemoveMember.name,
  prepare: (model) =>
    send(membersListed(model), membersMessage(Members.Message.ClickedRemove({ member: MEMBER }))),
  start: () => membersMessage(Members.Message.ClickedConfirmRemoval()),
};

const SEND_INVITATION: Operation = {
  label: "招待の送信",
  path: "/account/members",
  commandName: MemberInvitations.CreateInvitation.name,
  prepare: (model) =>
    send(
      membersListed(model),
      invitationsMessage(MemberInvitations.Message.UpdatedEmail({ value: "new@example.com" })),
    ),
  start: () => invitationsMessage(MemberInvitations.Message.SubmittedInvitation()),
};

const REVOKE_INVITATION: Operation = {
  label: "招待の取消",
  path: "/account/members",
  commandName: MemberInvitations.RevokeInvitation.name,
  prepare: membersListed,
  start: () =>
    invitationsMessage(MemberInvitations.Message.ClickedRevoke({ invitationId: "invitation-1" })),
};

const OPERATIONS: ReadonlyArray<Operation> = [
  ADD_COMPANY,
  LEAVE_COMPANY,
  TRANSFER_OWNERSHIP,
  SAVE_SETTINGS,
  DELETE_COMPANY,
  CHANGE_ROLE,
  REMOVE_MEMBER,
  SEND_INVITATION,
  REVOKE_INVITATION,
];

const commandNamesOf = (result: { readonly commands?: ReadonlyArray<{ readonly name: string }> }) =>
  (result.commands ?? []).map(({ name }) => name);

const prepared = async (operation: Operation): Promise<Model> =>
  operation.prepare(await readyOn(operation.path));

const switching = (model: Model): Model => send(model, selectCompanyB);

const refreshing = (model: Model): Model =>
  send(switching(model), currentCompanyMessage(CurrentCompany.Message.SucceededSwitchCompany()));

const inFlight = (model: Model, operation: Operation): Model => send(model, operation.start(model));

const outcomeOf = (model: Model, message: Message) => {
  const result = update(model, message);
  return {
    unchanged: Bun.deepEquals(result.model, model),
    commands: commandNamesOf(result),
  };
};

const DIALOG_ACQUIRED = [
  Mount.resolve(Dialog.AcquireResources, Dialog.Message.SucceededAcquireResources()),
  Command.resolveAll(...FIRST_DIALOG_OPENING_RESOLVERS),
] as const;

const SWITCH_COMMAND = CurrentCompany.SwitchCompany.name;

describe("事業所の切替・再読込とページの操作の排他", () => {
  test("切替も再読込も操作も無い時は、9 つの操作がそれぞれの Command を出す", async () => {
    const started = await Promise.all(
      OPERATIONS.map(async (operation) => {
        const model = await prepared(operation);
        return [operation.label, commandNamesOf(update(model, operation.start(model)))];
      }),
    );

    expect(started).toEqual(OPERATIONS.map(({ label, commandName }) => [label, [commandName]]));
  });

  test("操作が何も動いていない時は、サイドバーの select が切替の Command を出す", async () => {
    const model = await readyOn("/account/companies");

    expect(commandNamesOf(update(model, selectCompanyB))).toContain(SWITCH_COMMAND);
  });

  test("事業所の切替の送信中に 9 つの操作を始める Message が届いても、Command を出さず、画面の状態を変えない", async () => {
    const outcomes = await Promise.all(
      OPERATIONS.map(async (operation) => {
        const model = switching(await prepared(operation));
        return [operation.label, outcomeOf(model, operation.start(model))];
      }),
    );

    expect(outcomes).toEqual(
      OPERATIONS.map(({ label }) => [label, { unchanged: true, commands: [] }]),
    );
  });

  test("現在の事業所の読み直し中に 9 つの操作を始める Message が届いても、Command を出さず、画面の状態を変えない", async () => {
    const outcomes = await Promise.all(
      OPERATIONS.map(async (operation) => {
        const model = refreshing(await prepared(operation));
        return [operation.label, outcomeOf(model, operation.start(model))];
      }),
    );

    expect(outcomes).toEqual(
      OPERATIONS.map(({ label }) => [label, { unchanged: true, commands: [] }]),
    );
  });

  test("9 つの操作のどれかが送信中の間は、サイドバーの select の Message が届いても、切替の Command を出さない", async () => {
    const switched = await Promise.all(
      OPERATIONS.map(async (operation) => {
        const model = await prepared(operation);
        return [
          operation.label,
          commandNamesOf(update(inFlight(model, operation), selectCompanyB)),
        ];
      }),
    );

    expect(switched).toEqual(OPERATIONS.map(({ label }) => [label, []]));
  });

  test("所属事業所の画面の追加・抜ける・委譲が送信中の間は、一覧の「切替」の Message が届いても、切替の Command を出さない", async () => {
    const companiesOperations = OPERATIONS.filter(({ path }) => path === "/account/companies");
    const switched = await Promise.all(
      companiesOperations.map(async (operation) => {
        const model = inFlight(await prepared(operation), operation);
        return [
          operation.label,
          commandNamesOf(
            update(
              model,
              companiesMessage(
                Companies.Message.ClickedSwitchCompany({ companyId: COMPANY_B.companyId }),
              ),
            ),
          ),
        ];
      }),
    );

    expect(switched).toEqual(companiesOperations.map(({ label }) => [label, []]));
  });

  test("招待の送信中に取消を、取消中に送信を、今までどおり受け付ける", async () => {
    const [invite, revoke] = [SEND_INVITATION, REVOKE_INVITATION];
    const sending = inFlight(await prepared(invite), invite);
    const revoking = send(
      inFlight(await prepared(revoke), revoke),
      invitationsMessage(MemberInvitations.Message.UpdatedEmail({ value: "new@example.com" })),
    );

    expect({
      revokeWhileSending: commandNamesOf(update(sending, revoke.start(sending))),
      sendWhileRevoking: commandNamesOf(update(revoking, invite.start(revoking))),
    }).toEqual({
      revokeWhileSending: [revoke.commandName],
      sendWhileRevoking: [invite.commandName],
    });
  });

  test("事業所の切替・再読込の最中でも、プロフィールの保存は Command を出す", async () => {
    const profile = sendAll(await readyOn("/account"), [
      (current) =>
        Message.GotProfileMessage({
          message: Profile.Message.SucceededLoadSession({
            visit: current.pageVisit,
            maybeUser: Option.some({
              name: "山田",
              email: "yamada@example.com",
              maybeImageUrl: Option.none(),
            }),
          }),
        }),
      () =>
        Message.GotProfileMessage({ message: Profile.Message.UpdatedName({ value: "山田太郎" }) }),
    ]);
    const save = Message.GotProfileMessage({ message: Profile.Message.SubmittedProfileForm() });

    expect([
      commandNamesOf(update(profile, save)),
      commandNamesOf(update(switching(profile), save)),
      commandNamesOf(update(refreshing(profile), save)),
    ]).toEqual([
      [Profile.SaveProfile.name],
      [Profile.SaveProfile.name],
      [Profile.SaveProfile.name],
    ]);
  });

  test("保存の送信中に別の事業所を選んでも、選んだ Message は切替の Command を出さず、保存の成功が届けば事業所の状態の読み直しを頼む", async () => {
    const saving = send(
      await readyOn("/account/company-settings"),
      settingsMessage(CompanySettings.Message.SubmittedCompanyForm()),
    );
    const afterSaved = update(
      saving,
      settingsMessage(CompanySettings.Message.SucceededUpdateCompany({ visit: saving.pageVisit })),
    );

    expect([commandNamesOf(update(saving, selectCompanyB)), commandNamesOf(afterSaved)]).toEqual([
      [],
      [CurrentCompany.RefreshCompanyState.name],
    ]);
  });
});

describe("ページの操作の動いている件数", () => {
  const pageCountOf = (model: Model): number =>
    Option.match(maybePageOf(model), {
      onNone: () => 0,
      onSome: (page) =>
        page._tag === "Companies"
          ? Companies.submittingCount(page.model)
          : page._tag === "CompanySettings"
            ? CompanySettings.submittingCount(page.model)
            : page._tag === "Members"
              ? Members.submittingCount(page.model)
              : 0,
    });

  test("9 つの操作は、始めるとそれぞれ件数が 1 になり、始める前は 0 である", async () => {
    const counts = await Promise.all(
      OPERATIONS.map(async (operation) => {
        const model = await prepared(operation);
        return [operation.label, pageCountOf(model), pageCountOf(inFlight(model, operation))];
      }),
    );

    expect(counts).toEqual(OPERATIONS.map(({ label }) => [label, 0, 1]));
  });
});

describe("現在の事業所の読み直しの順序", () => {
  test("新しい読み直しの成功の後に届いた古い読み直しの結果は、状態を戻さず、操作の完了は通知する", async () => {
    const [loadedA, loadedB] = await Promise.all([
      loadedMessageWithCurrent(COMPANY_A.companyId),
      loadedMessageWithCurrent(COMPANY_B.companyId),
    ]);
    if (
      loadedA._tag !== "SucceededLoadCompanyState" ||
      loadedB._tag !== "SucceededLoadCompanyState"
    ) {
      throw new Error("事業所の状態を読めなかった");
    }
    const refreshed = (refreshNumber: number, state: typeof loadedA.state, doneText: string) =>
      currentCompanyMessage(
        CurrentCompany.Message.SucceededRefreshCompanyState({
          refreshNumber,
          state,
          maybeDoneText: Option.some(doneText),
        }),
      );

    const model = sendAll(await readyOn("/account/companies"), [
      () => refreshed(2, loadedB.state, "新しい読み直しの完了"),
      () => refreshed(1, loadedA.state, "古い読み直しの完了"),
    ]);

    scene(
      { update, view },
      givenScene(model),
      expectScene(role("combobox", { name: "事業所を切り替え" })).toHaveValue(COMPANY_B.companyId),
    );
    expect(model.toast.entries.map((entry) => entry.payload.text)).toEqual([
      "新しい読み直しの完了",
      "古い読み直しの完了",
    ]);
  });
});

describe("事業所の切替・再読込と操作の button の無効", () => {
  test("事業所の切替の送信中は、事業所の追加の「作成する」を押せない", async () => {
    const adding = switching(await prepared(ADD_COMPANY));

    scene(
      { update, view },
      givenScene(adding),
      ...DIALOG_ACQUIRED,
      expectScene(
        within(selector("#add-company-dialog-panel"), role("button", { name: "作成する" })),
      ).toBeDisabled(),
    );
  });

  test("事業所の切替の送信中は、オーナーの委譲の「委譲」を押せない", async () => {
    const transferring = switching(await prepared(TRANSFER_OWNERSHIP));

    scene(
      { update, view },
      givenScene(transferring),
      ...DIALOG_ACQUIRED,
      expectScene(
        within(selector("#ownership-transfer-dialog-panel"), role("button", { name: "委譲" })),
      ).toBeDisabled(),
    );
  });

  test("事業所の切替の送信中は、事業所の削除の確定の「削除する」を押せない", async () => {
    const deleting = switching(await prepared(DELETE_COMPANY));

    scene(
      { update, view },
      givenScene(deleting),
      ...DIALOG_ACQUIRED,
      expectScene(
        within(selector("#company-deletion-dialog-panel"), role("button", { name: "削除する" })),
      ).toBeDisabled(),
    );
  });

  test("追加・抜ける・委譲が送信中の間は、サイドバーの select を押せない", async () => {
    const [adding, leaving, transferring] = [ADD_COMPANY, LEAVE_COMPANY, TRANSFER_OWNERSHIP];
    const selectIsDisabled = expectScene(
      role("combobox", { name: "事業所を切り替え" }),
    ).toBeDisabled();

    scene(
      { update, view },
      givenScene(inFlight(await prepared(adding), adding)),
      ...DIALOG_ACQUIRED,
      selectIsDisabled,
    );
    scene(
      { update, view },
      givenScene(inFlight(await prepared(leaving), leaving)),
      selectIsDisabled,
    );
    scene(
      { update, view },
      givenScene(inFlight(await prepared(transferring), transferring)),
      ...DIALOG_ACQUIRED,
      selectIsDisabled,
    );
  });

  test("追加の送信中は、所属事業所の一覧の「切替」を押せない", async () => {
    const operation = ADD_COMPANY;
    const adding = inFlight(await prepared(operation), operation);

    scene(
      { update, view },
      givenScene(adding),
      ...DIALOG_ACQUIRED,
      expectScene(role("button", { name: "切替" })).toBeDisabled(),
    );
  });
});
