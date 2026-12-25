import { afterEach, expect, setSystemTime } from "bun:test";
import { dbSuite, ok } from "../../__tests__/scenario";
import { ttlStoreWithoutCounting } from "../../__tests__/test-ttl-store";
import { checkSession } from "../../session-check";
import { restoreKvStoreAfterEach } from "./helpers";
import {
  ATTEMPTS_PER_MINUTE,
  issuedActor,
  RATE_LIMITED,
  signedInActor,
  signedInAs,
} from "./passkey-actor";
import { seedUser } from "../../__tests__/test-db";

const { it } = dbSuite("passkey-delete-test-");
restoreKvStoreAfterEach();
afterEach(() => {
  setSystemTime();
});

it("削除すると指定した 1 本だけが一覧から消え、残りの最後の 1 本も削除できる", function* () {
  const me = yield* signedInActor();
  const removed = yield* me.save();
  const kept = yield* me.save();

  expect(yield* me.remove(removed.id)).toEqual(ok({ ok: true }));
  expect(yield* me.listed).toEqual([kept.id]);
  expect(yield* me.remove(kept.id)).toEqual(ok({ ok: true }));
  expect(yield* me.listed).toEqual([]);
});

it("同じ user の 2 つの session の一方でパスキーを削除した後も、もう一方の session は有効なままである", function* () {
  const user = yield* seedUser("owner");
  const acting = yield* issuedActor(user, 0);
  const another = yield* issuedActor(user, 0);
  const { id } = yield* acting.save();

  expect((yield* acting.remove(id)).status).toBe(200);

  const status = yield* checkSession(new Headers({ cookie: another.cookie }));
  expect(status._tag).toBe("Active");
});

it("同じ session の削除は 1 分に 10 回までで、超えても別の session と、1 分を過ぎた同じ session では削除できる", function* () {
  const me = yield* signedInActor();
  const [first, second] = yield* me.saveMany(2);
  const start = Date.now();
  setSystemTime(start);

  expect(yield* me.removeMissing(ATTEMPTS_PER_MINUTE)).not.toContain(429);
  expect(yield* me.remove(first?.id ?? "")).toEqual(RATE_LIMITED);
  expect(yield* signedInAs(me.user).remove(first?.id ?? "")).toEqual(ok({ ok: true }));

  setSystemTime(start + 61_000);
  expect(yield* me.remove(second?.id ?? "")).toEqual(ok({ ok: true }));
});

it("TTL store で回数を数えられない時も、パスキーを削除できる", function* () {
  const me = yield* signedInActor("owner", ttlStoreWithoutCounting);
  const attempts = yield* me.removeMissing(ATTEMPTS_PER_MINUTE);
  const { id } = yield* me.save();

  expect(attempts).not.toContain(429);
  expect(yield* me.remove(id)).toEqual(ok({ ok: true }));
});
