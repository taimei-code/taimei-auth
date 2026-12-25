import { describe, expect, test } from "bun:test";
import { Effect } from "effect";
import { addCompany, createSignupCompany } from "../company/create";
import { deleteCompany } from "../company/delete";
import { acceptInvitation } from "../invitation/accept";
import {
  acceptGrantForTest,
  memberForTest,
  removalGrantForTest,
} from "../membership/__tests__/verified-for-test";
import { switchCurrentCompany } from "../membership/current-company";
import { removeMember } from "../membership/remove";
import { expectConsumerSeesAnActiveCompanyAndItsRole } from "./consumer-company-view";
import { dbSuite, world } from "./scenario";
import { grepFiles } from "./source-scan";

const P = "dcc-test-";
const { it } = dbSuite(P);

const memberOfTwo = Effect.gen(function* () {
  const current = yield* world("current");
  const other = yield* world("other");
  const member = yield* current.join("member", "MEMBER");
  yield* current.db.seedMembership(member.id, other.co, "ADMIN");
  yield* current.db.setLastUsedCompany(member.id, current.co);
  return { current, other, member };
});

const WRITERS = [
  [
    "src/company/create.ts",
    Effect.gen(function* () {
      const creator = yield* (yield* world("creating")).join("creator", "NONE");
      yield* createSignupCompany(creator.id, { name: `${P}co-signup`, orgCode: "PERSONAL" });
      yield* expectConsumerSeesAnActiveCompanyAndItsRole(P, creator.id);
      yield* addCompany(creator.id, { name: `${P}co-added`, orgCode: "CORPORATE" });
      return creator.id;
    }),
  ],
  [
    "src/invitation/accept.ts",
    Effect.gen(function* () {
      const { current, member } = yield* memberOfTwo;
      const inviting = yield* world("inviting");
      const inv = yield* inviting.invite({ email: member.email, role: "ADMIN" });
      const invitation = yield* current.db.readInvitationByToken(inv.token);
      if (!invitation) throw new Error("seed failed");
      yield* acceptInvitation(acceptGrantForTest({ actor: member, invitation }));
      return member.id;
    }),
  ],
  [
    "src/membership/remove.ts",
    Effect.gen(function* () {
      const { current, member } = yield* memberOfTwo;
      yield* removeMember(
        removalGrantForTest({
          actorUserId: current.owner.id,
          targetUserId: member.id,
          companyId: current.co,
          targetRole: "MEMBER",
        }),
      );
      return member.id;
    }),
  ],
  [
    "src/company/delete.ts",
    Effect.gen(function* () {
      const { current, member } = yield* memberOfTwo;
      yield* deleteCompany(memberForTest(current.owner.id, current.co, "OWNER"));
      return member.id;
    }),
  ],
  [
    "src/membership/current-company.ts",
    Effect.gen(function* () {
      const { other, member } = yield* memberOfTwo;
      yield* switchCurrentCompany({ userId: member.id, companyId: other.co });
      return member.id;
    }),
  ],
] as const;

describe("consumer の API の session の currentCompany は、user の ACTIVE な所属のどれかか空で、role はその所属の role", () => {
  it.each(WRITERS)("%s が current の事業所を書き換えた後も成り立つ", function* ([, change]) {
    yield* expectConsumerSeesAnActiveCompanyAndItsRole(P, yield* change);
  });

  test("current の事業所を書き換える呼び手のすべてに、ここの scenario がある", () => {
    const writers = grepFiles(
      "\\b(applyJoin|applyRemoval|applyCompanyRemoval)\\(|\\.updateUserLastUsedCompany\\(",
      "src",
      { tests: "exclude" },
    ).filter((f) => f !== "src/membership/apply-change.ts");

    expect(writers.sort()).toEqual(WRITERS.map(([writer]): string => writer).sort());
  });
});
