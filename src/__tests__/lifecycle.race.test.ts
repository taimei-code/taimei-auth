import { expect } from "bun:test";
import { Arbitrary, Effect, Schema } from "effect";
import type { Role } from "@/db/repositories/membership";
import type { Actor } from "../account/actor-contract";
import { deleteAccountUnlessLastOwner } from "../account/delete-account";
import { sweepAbandonedSignups } from "../account/sweep-abandoned-signups";
import { addCompany, createSignupCompany } from "../company/create";
import { deleteCompany } from "../company/delete";
import { updateCompanyInfo } from "../company/update";
import { DbError, isBoundaryError } from "../errors";
import { Unauthorized } from "../failures";
import { acceptInvitation } from "../invitation/accept";
import { createInvitation } from "../invitation/create";
import { revokeInvitation } from "../invitation/revoke";
import { changeRole } from "../membership/change-role";
import { switchCurrentCompany } from "../membership/current-company";
import {
  requireInvitationAccept,
  requireInvite,
  requireMembershipOf,
  requireRemoval,
  requireRoleChange,
  requireTransferOwnership,
} from "../membership/guard";
import { removeMember } from "../membership/remove";
import { transferOwnership } from "../membership/transfer-ownership";
import { auditPayloadsOf, drained } from "./live-runner";
import { dbSuite } from "./scenario";
import { TestDb } from "./test-db";
import { authApiWith } from "./test-layers";

const PREFIX = "lifecycle-test-";
const { it } = dbSuite(PREFIX);

const ROUNDS = Number(process.env.LIFECYCLE_ROUNDS ?? "40");
const FIRST_SEED = Number(process.env.LIFECYCLE_SEED ?? "3");
const WORKERS = 6;
const STEPS_PER_WORKER = 7;
const MEMBERS_AT_START = 4;
const DAY_MS = 24 * 60 * 60 * 1000;

const MostlyMembersAtStart = Schema.Literals([0, 1, 2, 3, 0, 1, 2, 3, 0, 1, 2, 3, 4, 5]);

const MostlyCompaniesAtStart = Schema.Literals([0, 1, 0, 1, 0, 1, 2, 3, 4]);

const Step = Schema.Struct({
  kind: Schema.Literals([
    "changeRole",
    "changeRole",
    "changeRole",
    "remove",
    "remove",
    "leave",
    "transfer",
    "transfer",
    "deleteCompany",
    "closeAccount",
    "invite",
    "invite",
    "accept",
    "accept",
    "revoke",
    "switch",
    "add",
    "signUp",
    "update",
    "sweep",
  ]),
  actor: MostlyMembersAtStart,
  target: MostlyMembersAtStart,
  company: MostlyCompaniesAtStart,
  invitation: Schema.Literals([0, 1, 2, 3, 4, 5, 6, 7]),
  role: Schema.Literals(["OWNER", "ADMIN", "MEMBER"]),
});
type Step = typeof Step.Type;

const plan = Arbitrary.array(Arbitrary.schema(Step), {
  minLength: WORKERS * STEPS_PER_WORKER,
  maxLength: WORKERS * STEPS_PER_WORKER,
});

const withoutMail = authApiWith(() => ({
  signInMagicLink: () => Effect.void,
  deleteUserSessions: () => Effect.void,
}));

const at = <T>(from: readonly T[], index: number): T => {
  const found = from[index % from.length];
  if (found === undefined) throw new Error("空の列から選ぼうとした");
  return found;
};

const scene = Effect.fnUntraced(function* (round: number) {
  const db = yield* TestDb;
  const users: Actor[] = [];
  for (const suffix of ["a", "b", "c", "d", "e", "f"]) {
    const createdAt = new Date(Date.now() - 2 * DAY_MS);
    const seeded = yield* db.seedUser(`${round}-${suffix}`, { createdAt });
    users.push({ ...seeded, lastUsedCompanyId: null });
  }
  const companies: string[] = [];
  const tokens: string[] = [];
  const sweptUserIds: string[] = [];
  const nameOf = (n: number) => `${PREFIX}co-${round}-${n}`;
  const found = (founder: Actor) =>
    addCompany(founder.id, { name: nameOf(companies.length), orgCode: "CORPORATE" }).pipe(
      Effect.map(({ company }) => void companies.push(company.id)),
    );
  const signedIn = Effect.fnUntraced(function* (user: Actor) {
    if ((yield* db.readUser(user.id)) === undefined) return yield* new Unauthorized();
    return user;
  });
  const accept = Effect.fnUntraced(function* (token: string) {
    const invitation = yield* db.readInvitationByToken(token);
    const invitee = users.find(({ email }) => email === invitation?.email);
    if (invitee === undefined) return false;
    const grant = yield* requireInvitationAccept({ actor: yield* signedIn(invitee), token });
    if (grant.mode !== "proceed") return false;
    yield* acceptInvitation(grant);
    return true;
  });
  const invite = (actor: Actor, companyId: string, invitee: Actor, role: Role) =>
    requireInvite({ actor, companyId, body: { email: invitee.email, role } }).pipe(
      Effect.andThen(createInvitation),
      Effect.map(({ invitation }) => invitation.token),
    );
  return { db, users, companies, tokens, sweptUserIds, nameOf, found, signedIn, accept, invite };
});

type Scene = Effect.Success<ReturnType<typeof scene>>;

type Turn = {
  readonly s: Scene;
  readonly step: Step;
  readonly actor: Actor;
  readonly target: Actor;
  readonly companyId: string;
};

const input = (s: Scene, step: Step) =>
  ({ name: s.nameOf(100 + step.company), orgCode: "PERSONAL" }) as const;

const removing = (targetOf: (turn: Turn) => Actor) => (turn: Turn) =>
  requireRemoval({
    actor: turn.actor,
    companyId: turn.companyId,
    targetUserId: targetOf(turn).id,
  }).pipe(Effect.andThen(removeMember));

const asOwner = ({ actor, companyId }: Turn) => requireMembershipOf(actor, companyId, "OWNER");

const PLAYS = {
  changeRole: ({ actor, companyId, target, step }: Turn) =>
    requireRoleChange({ actor, companyId, targetUserId: target.id, nextRole: step.role }).pipe(
      Effect.andThen(changeRole),
    ),
  remove: removing(({ target }) => target),
  leave: removing(({ actor }) => actor),
  transfer: ({ actor, companyId, target }: Turn) =>
    requireTransferOwnership({ actor, companyId, toUserId: target.id }).pipe(
      Effect.andThen(transferOwnership),
    ),
  deleteCompany: (turn: Turn) => asOwner(turn).pipe(Effect.andThen(deleteCompany)),
  closeAccount: ({ actor }: Turn) => deleteAccountUnlessLastOwner(actor.id),
  invite: ({ s, actor, companyId, target, step }: Turn) =>
    Effect.map(s.invite(actor, companyId, target, step.role), (token) => s.tokens.push(token)),
  accept: ({ s, step }: Turn) => s.accept(at(s.tokens, step.invitation)),
  revoke: Effect.fnUntraced(function* ({ s, actor, step }: Turn) {
    const invitation = yield* s.db.readInvitationByToken(at(s.tokens, step.invitation));
    if (invitation === undefined) return false;
    const member = yield* requireMembershipOf(actor, invitation.companyId, "ADMIN");
    yield* revokeInvitation(member, invitation.id);
    return true;
  }),
  switch: ({ actor, companyId }: Turn) => switchCurrentCompany({ userId: actor.id, companyId }),
  add: ({ s, actor }: Turn) => s.found(actor),
  signUp: Effect.fnUntraced(function* ({ s, step }: Turn) {
    const newcomers = s.users.slice(MEMBERS_AT_START);
    const newcomer = yield* s.signedIn(at(newcomers, step.actor));
    const { company } = yield* createSignupCompany(newcomer.id, input(s, step));
    s.companies.push(company.id);
  }),
  update: (turn: Turn) =>
    asOwner(turn).pipe(
      Effect.andThen((member) => updateCompanyInfo(member, input(turn.s, turn.step))),
    ),
  sweep: ({ s }: Turn) =>
    Effect.map(
      sweepAbandonedSignups({ olderThanMs: DAY_MS, execute: true }),
      ({ deletedUserIds }) => {
        s.sweptUserIds.push(...deletedUserIds);
        return deletedUserIds.length > 0;
      },
    ),
};

const play = Effect.fnUntraced(function* (s: Scene, step: Step) {
  const turn = {
    s,
    step,
    actor: yield* s.signedIn(at(s.users, step.actor)),
    target: at(s.users, step.target),
    companyId: at(s.companies, step.company),
  };
  return (yield* PLAYS[step.kind](turn)) !== false;
});

const REFERENCES_TO_ACCOUNT_DELETED_MEANWHILE =
  /membership_user_id_user_id_fk|invitation_invited_by_user_id_user_id_fk/;

const isUnexplained = (failure: unknown) =>
  !(failure instanceof DbError) ||
  !REFERENCES_TO_ACCOUNT_DELETED_MEANWHILE.test(Bun.inspect(failure.cause));

const Moves = Schema.Array(
  Schema.Struct({
    company_id: Schema.String,
    target_user_id: Schema.optional(Schema.String),
    removed_user_id: Schema.optional(Schema.String),
    from_user_id: Schema.optional(Schema.String),
    to_user_id: Schema.optional(Schema.String),
    role: Schema.optional(Schema.String),
    before_role: Schema.optional(Schema.String),
    after_role: Schema.optional(Schema.String),
    role_at_removal: Schema.optional(Schema.String),
  }),
);
const decodeMoves = Schema.decodeUnknownSync(Moves);

const recordedMoves = Effect.fnUntraced(function* (s: Scene) {
  const recorded = Effect.fnUntraced(function* (event: string) {
    const rows = yield* Effect.forEach(s.users, ({ id }) =>
      Effect.map(auditPayloadsOf(id, event), (payloads) =>
        decodeMoves(payloads).map((payload) => ({ by: id, ...payload })),
      ),
    );
    return rows.flat();
  });
  const move = (user: string | undefined, company: string, from: string, to: string) => ({
    key: `${user} ${company}`,
    from,
    to,
  });
  return [
    ...(yield* recorded("company_created")).map((m) => move(m.by, m.company_id, "NONE", "OWNER")),
    ...(yield* recorded("invitation_accepted")).map((m) =>
      move(m.by, m.company_id, "NONE", String(m.role)),
    ),
    ...(yield* recorded("role_changed")).map((m) =>
      move(m.target_user_id, m.company_id, String(m.before_role), String(m.after_role)),
    ),
    ...(yield* recorded("membership_removed")).map((m) =>
      move(m.removed_user_id, m.company_id, String(m.role_at_removal), "NONE"),
    ),
    ...(yield* recorded("ownership_transferred")).flatMap((m) => [
      move(m.from_user_id, m.company_id, "OWNER", "ADMIN"),
      move(m.to_user_id, m.company_id, "NOT_OWNER", "OWNER"),
    ]),
  ];
});

type Move = Effect.Success<ReturnType<typeof recordedMoves>>[number];

const doMovesLeadTo = (moves: readonly Move[], now: string) => {
  const count = (place: string) =>
    moves.filter(({ to }) => to === place).length -
    moves.filter(({ from }) => from === place).length;
  const untoldStarts = moves.filter(({ from }) => from === "NOT_OWNER").length;
  const expected = (place: string) => Number(place === now) - Number(place === "NONE");
  const surplus = ["ADMIN", "MEMBER"].map((place) => count(place) - expected(place));
  return (
    count("NONE") === expected("NONE") &&
    count("OWNER") === expected("OWNER") &&
    surplus.every((left) => left >= 0) &&
    surplus.reduce((total, left) => total + left, 0) === untoldStarts
  );
};

type Company = {
  readonly id: string;
  readonly isActive: boolean;
  readonly roles: ReadonlyMap<string, Role>;
  readonly pendingInvitations: number;
};

const companiesNow = (s: Scene) =>
  Effect.forEach(
    s.companies,
    Effect.fnUntraced(function* (id) {
      const invitations = yield* Effect.forEach(s.users, ({ email }) =>
        s.db.readInvitationsByEmail(id, email),
      );
      return {
        id,
        isActive: (yield* s.db.readCompany(id))?.activationStatus === "ACTIVE",
        roles: new Map(
          (yield* s.db.readMembershipsOfCompany(id)).map(({ userId, role }) => [userId, role]),
        ),
        pendingInvitations: invitations.flat().filter(({ status }) => status === "PENDING").length,
      } satisfies Company;
    }),
  );

const failing = (conditions: Readonly<Record<string, boolean>>) =>
  Object.keys(conditions).filter((condition) => !conditions[condition]);

const brokenInCompany = ({ isActive, roles, pendingInvitations }: Company) =>
  isActive
    ? failing({ "使える事業所に OWNER がいる": [...roles.values()].includes("OWNER") })
    : failing({
        削除済みの事業所に所属は無い: roles.size === 0,
        削除済みの事業所に未対応の招待は無い: pendingInvitations === 0,
      });

const brokenForUser = Effect.fnUntraced(function* (
  s: Scene,
  companies: readonly Company[],
  moves: readonly Move[],
  { id }: Actor,
) {
  const row = yield* s.db.readUser(id);
  const hasJoined = moves.some(({ key, from }) => key.startsWith(id) && from === "NONE");
  if (row === undefined)
    return failing({
      "一度でも所属したアカウントは、登録途中の回収で消えない":
        !hasJoined || !s.sweptUserIds.includes(id),
    });
  const joined = companies.filter(({ roles }) => roles.has(id));
  const current = row.lastUsedCompanyId;
  return failing({
    "一度でも所属したアカウントは、所属が残っている": joined.length > 0 || !hasJoined,
    "所属があれば、現在の事業所がある": joined.length === 0 || current !== null,
    現在の事業所には所属している:
      current === null || joined.some((company) => company.id === current),
    "監査の記録をたどった役割は、実際の役割と同じ": companies.every((company) =>
      doMovesLeadTo(
        moves.filter(({ key }) => key === `${id} ${company.id}`),
        company.roles.get(id) ?? "NONE",
      ),
    ),
  });
});

const brokenConditions = Effect.fnUntraced(function* (s: Scene) {
  const moves = yield* recordedMoves(s);
  const companies = yield* companiesNow(s);
  const ofUsers = yield* Effect.forEach(s.users, (user) =>
    brokenForUser(s, companies, moves, user),
  );
  return [...companies.flatMap(brokenInCompany), ...ofUsers.flat()];
});

it("所属・招待・事業所の操作をどう重ねても、OWNER、所属、現在の事業所、招待、監査の記録の条件が残る", function* () {
  const plans = yield* Arbitrary.sampleEffect(plan, { count: ROUNDS, seed: FIRST_SEED, size: 8 });
  const broken: string[] = [];
  const committed = new Set<Step["kind"]>();
  const playRound = Effect.fnUntraced(function* (round: number, steps: readonly Step[]) {
    const s = yield* scene(round);
    yield* s.found(at(s.users, 0));
    yield* s.found(at(s.users, 1));
    for (const [index, companyId] of s.companies.entries())
      for (const [n, invitee] of s.users.entries())
        if (n !== index) {
          const role = at(steps, index * s.users.length + n).role;
          const token = yield* drained(s.invite(at(s.users, index), companyId, invitee, role));
          if (n < MEMBERS_AT_START) yield* s.accept(token);
          else s.tokens.push(token);
        }
    const noteUnexplained = (step: Step) => (failure: unknown) =>
      Effect.sync(() => {
        if (isUnexplained(failure))
          broken.push(`${round}: ${step.kind} が ${String(failure)} で落ちた`);
      });
    const perform = (step: Step) =>
      drained(play(s, step)).pipe(
        Effect.map((didCommit) => {
          if (didCommit) committed.add(step.kind);
        }),
        Effect.catch((failure) =>
          isBoundaryError(failure) ? noteUnexplained(step)(failure) : Effect.void,
        ),
        Effect.catchDefect(noteUnexplained(step)),
      );
    yield* Effect.forEach(
      Array.from({ length: WORKERS }, (_, n) =>
        steps.slice(n * STEPS_PER_WORKER, (n + 1) * STEPS_PER_WORKER),
      ),
      (turns) => Effect.forEach(turns, perform, { discard: true }),
      { concurrency: "unbounded", discard: true },
    );
    broken.push(...(yield* brokenConditions(s)).map((what) => `${round}: ${what}、が破れた`));
  });

  for (const [round, steps] of plans.entries())
    yield* playRound(round, steps).pipe(Effect.provide(withoutMail));

  expect(broken).toEqual([]);
  expect(committed).toEqual(new Set(Step.fields.kind.literals));
});
