import { Layer, Schema } from "effect";
import { type Feature, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { CompanyMemberships } from "../../account/current-company";
import { PageOperations } from "../../account/page-operations";
import {
  CompaniesPage,
  CompanySettingsPage,
  ConnectionsPage,
  MembersPage,
  ProfilePage,
  SecurityPage,
  SessionsPage,
} from "../../account/page-contracts";

const StandInMessage = UiSchema.TaggedEnum({
  ClickedDraft: {},
  ClickedStartOperation: {},
  ClickedEndOperation: {},
});

const StandInModel = Schema.Struct({ drafted: Schema.Boolean, operating: Schema.Boolean });

export const DRAFT_BUTTON = "下書きを書く";
export const DRAFTED_TEXT = "下書きあり";
export const START_OPERATION_BUTTON = "操作を始める";
export const END_OPERATION_BUTTON = "操作を終える";
export const OPERATING_TEXT = "操作中";

export const companySummaryOf = (state: CompanyMemberships): string =>
  CompanyMemberships.match(state, {
    Current: ({ current, memberships }) =>
      `現在 ${current.companyName}・${current.role} / 一覧 ${memberships.map(({ companyName }) => companyName).join("・")}`,
    Unselected: ({ memberships }) =>
      `未選択 / 一覧 ${memberships.map(({ companyName }) => companyName).join("・")}`,
    NoCompany: () => "所属なし",
    Unavailable: ({ failure }) => `取得できなかった ${failure}`,
  });

const standIn = <Self, Props, Events>(
  page: Feature.Service<Self, Props, Events>,
  label: string,
  summaryOf: (props: Props) => string,
) =>
  page.toLayer(
    Html.component({
      name: "StandInPage",
      props: page.props,
      model: StandInModel,
      message: StandInMessage,
      events: page.events,
      reads: {
        operations: {
          provider: PageOperations,
          report: (model: typeof StandInModel.Type) => model.operating,
        },
      },
    }).make({
      init: () => ({ drafted: false, operating: false }),
      update: {
        ClickedDraft: ($) => $.evolve({ drafted: true }),
        ClickedStartOperation: ($) =>
          $.reads.operations.isCompanyChanging ? $.model : $.evolve({ operating: true }),
        ClickedEndOperation: ($) => $.evolve({ operating: false }),
      },
      view: (h, model) =>
        h.section
          .attr("aria-label", label)
          .children(
            h.p(summaryOf(h.props)),
            model.drafted && h.p(DRAFTED_TEXT),
            model.operating && h.p(OPERATING_TEXT),
            h.button.on("click", StandInMessage.ClickedDraft()).children(DRAFT_BUTTON),
            h.button
              .on("click", StandInMessage.ClickedStartOperation())
              .children(START_OPERATION_BUTTON),
            h.button
              .on("click", StandInMessage.ClickedEndOperation())
              .children(END_OPERATION_BUTTON),
          ),
    }),
  );

const companyPageSummary = ({
  companyMemberships,
}: {
  readonly companyMemberships: CompanyMemberships;
}) => companySummaryOf(companyMemberships);

const noCompany = () => "事業所に依らない";

export const STAND_IN_PAGE_LABELS = {
  Profile: "プロフィールの仮の子",
  Companies: "所属事業所の仮の子",
  CompanySettings: "事業所設定の仮の子",
  Members: "メンバーの仮の子",
  Security: "セキュリティの仮の子",
  Sessions: "セッションの仮の子",
  Connections: "連携アカウントの仮の子",
} as const;

export const STAND_IN_PAGES = Layer.mergeAll(
  standIn(ProfilePage, STAND_IN_PAGE_LABELS.Profile, companyPageSummary),
  standIn(CompaniesPage, STAND_IN_PAGE_LABELS.Companies, companyPageSummary),
  standIn(CompanySettingsPage, STAND_IN_PAGE_LABELS.CompanySettings, companyPageSummary),
  standIn(
    MembersPage,
    STAND_IN_PAGE_LABELS.Members,
    ({ companyMemberships, search }) =>
      `${companySummaryOf(companyMemberships)} / 戻り先 ${search.redirect_url ?? "無し"}`,
  ),
  standIn(SecurityPage, STAND_IN_PAGE_LABELS.Security, noCompany),
  standIn(SessionsPage, STAND_IN_PAGE_LABELS.Sessions, noCompany),
  standIn(ConnectionsPage, STAND_IN_PAGE_LABELS.Connections, noCompany),
);
