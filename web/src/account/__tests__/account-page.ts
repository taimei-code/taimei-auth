import { flow, Layer } from "effect";
import { Component } from "effect/ui";

import type { Role } from "@core/membership/policy";

import type { Wire } from "../../shared/__tests__/screen";
import { CompanyChangedSignal } from "../company-changed-signal";
import { CompanyMemberships, type Membership } from "../current-company";
import { OwnAccountDeletedSignal } from "../own-account-deleted-signal";
import { PageEvents } from "../page-contracts";
import { PageOperations } from "../page-operations";

export const membershipOf = (role: Role): Membership => ({
  companyId: "company-a",
  companyName: "事業所A",
  orgCode: "CORPORATE",
  role,
});

export const currentAs = (role: Role, ...others: ReadonlyArray<Membership>) =>
  CompanyMemberships.Current({
    current: membershipOf(role),
    memberships: [membershipOf(role), ...others],
  });

export const COMPANY_B: Membership = {
  companyId: "company-b",
  companyName: "事業所B",
  orgCode: "PERSONAL",
  role: "ADMIN",
};

export const accountPageServices = (api: Wire) =>
  Layer.mergeAll(api.layer, OwnAccountDeletedSignal.layer, CompanyChangedSignal.layer);

export const onAccountPage = (api: Wire, operations = { isCompanyChanging: false }) =>
  flow(
    Component.provide(accountPageServices(api)),
    Component.provide([{ provider: PageOperations, props: () => ({ ...operations }) }]),
  );

export const succeeded = (text: string) => PageEvents.Notified({ tone: "Success", text });
export const failed = (text: string) => PageEvents.Notified({ tone: "Error", text });
export const SIGN_IN_REQUIRED = PageEvents.RequiredSignIn();

export const RELOAD_FAILED = "表示の更新に失敗しました。ページを再読み込みしてください。";
