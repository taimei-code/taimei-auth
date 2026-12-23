import { Option, Schema } from "effect";
import { Html } from "effect/ui/html";

import { maybeCurrentMembership } from "../../account/current-company";
import { MembersPage, PageEvents } from "../../account/page-contracts";
import { MemberInvitations } from "../../invitation/member-invitations";

export const MEMBERS_PAGE_ONLY_INVITING = MembersPage.toLayer(
  Html.component({
    name: "MembersPageOnlyInviting",
    props: MembersPage.props,
    model: Schema.Null,
    message: PageEvents,
    events: MembersPage.events,
  }).make({
    init: () => null,
    update: {
      Notified: ($, event) => $.emit(event),
      RequiredSignIn: ($, event) => $.emit(event),
      RequiredReauthentication: ($, event) => $.emit(event),
    },
    view: (h) =>
      Option.match(maybeCurrentMembership(h.props.companyMemberships), {
        onNone: () => h.p("現在の事業所なし"),
        onSome: ({ companyId }) =>
          MemberInvitations(h, {
            props: {
              companyId,
              assignableRoles: ["MEMBER", "ADMIN"],
              redirectSearch: h.props.search,
            },
            onEmit: {
              Notified: ({ tone, text }) => PageEvents.Notified({ tone, text }),
              RequiredSignIn: () => PageEvents.RequiredSignIn(),
            },
          }),
      }),
  }),
);
