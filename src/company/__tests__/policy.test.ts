import { expect } from "bun:test";
import { Record } from "effect";
import type { ActivationStatus } from "@/db/enums";
import { dbSuite, world } from "../../__tests__/scenario";
import { activeMembershipsOf } from "../../membership/current-company";
import { isActiveCompany } from "../policy";

const { it } = dbSuite("company-policy-test-");

const USABLE = { ACTIVE: true, DELETED: false } as const satisfies Record<
  ActivationStatus,
  boolean
>;

it.each(Record.toEntries(USABLE))(
  "%s の事業所を使えるかは、TypeScript の判定と、所属の一覧を返す SQL で同じになる",
  function* ([status, usable]) {
    const w = yield* world(status);
    if (status === "DELETED") yield* w.db.markCompanyDeleted(w.co);
    const row = yield* w.db.readCompany(w.co);

    const listed = yield* activeMembershipsOf(w.owner.id);

    expect([row && isActiveCompany(row), listed.length === 1]).toEqual([usable, usable]);
  },
);
