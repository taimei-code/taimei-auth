import { afterAll, beforeEach, test } from "bun:test";
import { Effect, Layer } from "effect";
import type { Hono } from "hono";
import type { Role } from "@/db/repositories/membership";
import { JSON_HEADERS } from "../handlers/client-facing-error";
import { type AppServices, appLayer } from "../runtime";
import { fakeFlagship } from "../../testing/feature-flags";
import { recordingEmailSender } from "../../testing/sent-links";
import { drained, unreachableReason } from "./live-runner";
import { TestDb, testDbLayer, testDbMigrations } from "./test-db";
import { testTtlStore } from "./test-ttl-store";

type TestServices = AppServices | TestDb;

const testAppLayer = appLayer(testTtlStore, fakeFlagship().layer, recordingEmailSender);

const MIGRATE_COMMANDS = "bun run db:migrate && bun run db:migrate-manual";

let reachabilityCheck: Promise<void> | undefined;

const requireReachableDatabase = (): Promise<void> =>
  (reachabilityCheck ??= Effect.runPromise(
    testDbMigrations.unappliedMigrationCount().pipe(
      Effect.catchTag("DbError", ({ cause }) =>
        Effect.die(
          new Error(
            `DB に接続できない (${unreachableReason(cause)})。.env の DATABASE_URL を確かめ、docker compose up auth-postgres -d && ${MIGRATE_COMMANDS} を実行する`,
          ),
        ),
      ),
      Effect.flatMap((unapplied) =>
        unapplied > 0
          ? Effect.die(
              new Error(
                `DB に当たっていない migration が ${unapplied} 件ある。${MIGRATE_COMMANDS} を実行する`,
              ),
            )
          : Effect.void,
      ),
    ),
  ));

type Steps = Generator<Effect.Effect<unknown, unknown, TestServices>, void, never>;

type SeededUser = { readonly id: string; readonly email: string };

export const dbSuite = (prefix: string) => {
  const services = Layer.merge(testDbLayer(prefix), testAppLayer);
  const run = async (program: Effect.Effect<unknown, unknown, TestServices>): Promise<void> => {
    await requireReachableDatabase();
    await Effect.runPromise(Effect.provide(program, services));
  };
  const cleanup = () => run(TestDb.use((db) => db.cleanup()));
  beforeEach(cleanup);
  afterAll(cleanup);
  const it = (name: string, body: () => Steps) => test(name, () => run(Effect.gen(body)));
  const each =
    <const Row extends readonly [unknown, ...unknown[]]>(rows: readonly Row[]) =>
    (name: string, body: (row: Row) => Steps) =>
      test.each(rows.map((row) => [row[0], row] as const))(name, (_, row) =>
        run(Effect.gen(() => body(row))),
      );
  return { it: Object.assign(it, { each }) };
};

export const world = Effect.fnUntraced(function* (key: string) {
  const db = yield* TestDb;
  const co = yield* db.seedCompany(key);
  const join = Effect.fnUntraced(function* (name: string, role: Role | "NONE") {
    const user = yield* db.seedUser(`${key}-${name}`);
    if (role !== "NONE") yield* db.seedMembership(user.id, co, role);
    return user;
  });
  const owner = yield* join("owner", "OWNER");
  const invite = (over: Partial<Parameters<typeof db.seedInvitation>[0]> = {}) => {
    const row = {
      companyId: co,
      email: db.ids.email(`${key}-invited`),
      role: "MEMBER" as const,
      invitedByUserId: owner.id,
      ...over,
    };
    return Effect.map(db.seedInvitation(row), (seeded) => ({ ...seeded, email: row.email }));
  };
  const roleOf = (user: SeededUser) =>
    Effect.map(db.readMembership(user.id, co), (row) => row?.role);
  return { db, co, owner, join, invite, roleOf };
});

export type World = Effect.Success<ReturnType<typeof world>>;

export type Answer = { readonly status: number; readonly body: unknown };

const bodyIn = async (response: Response): Promise<unknown> => {
  const text = await response.text();
  if (text === "") return null;
  return response.headers.get("content-type")?.includes("application/json")
    ? JSON.parse(text)
    : text;
};

export const jsonPost = (body: unknown, headers?: Readonly<Record<string, string>>) => ({
  method: "POST",
  headers: { ...JSON_HEADERS, ...headers },
  body: JSON.stringify(body),
});

type Request = {
  readonly method: "GET" | "POST";
  readonly path: string;
  readonly body?: unknown;
  readonly headers?: Readonly<Record<string, string>>;
};

export const respond = (app: Hono, { method, path, body, headers }: Request) =>
  drained(Effect.promise(async () => app.request(path, { ...jsonPost(body, headers), method })));

export const answerOf = (response: Response) =>
  Effect.promise(
    async (): Promise<Answer> => ({
      status: response.status,
      body: await bodyIn(response),
    }),
  );

export const get = (app: Hono, path: string) =>
  Effect.flatMap(respond(app, { method: "GET", path }), answerOf);

export const post = (app: Hono, path: string, body?: unknown) =>
  Effect.flatMap(respond(app, { method: "POST", path, body }), answerOf);

export const ok = (body: unknown) => ({ status: 200, body });

export const failed = (status: number, tag: string) => ({ status, body: { _tag: tag } });

export const UNREADABLE_BODY = { status: 400, body: null };
