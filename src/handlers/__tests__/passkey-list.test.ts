import { expect, spyOn } from "bun:test";
import { Effect, Layer } from "effect";
import { partial, withSpy } from "../../__tests__/live-runner";
import { dbSuite, ok } from "../../__tests__/scenario";
import { PasskeyRepo } from "../../repositories";
import { restoreKvStoreAfterEach } from "./helpers";
import { ATTEMPTS_PER_MINUTE, PASSKEYS, signedInActor } from "./passkey-actor";

const { it } = dbSuite("passkey-list-test-");
restoreKvStoreAfterEach();

const CREATED_AT = "2026-11-01T00:00:00.000Z";
const USED_AT = "2026-11-02T03:04:05.678Z";

const row = (id: string, aaguid: string, lastUsedAt: Date | null) => ({
  id,
  userId: "u1",
  credentialId: "Y3JlZGVudGlhbA",
  publicKey: new Uint8Array([1, 2, 3]),
  counter: 0,
  aaguid,
  transports: [],
  createdAt: new Date(CREATED_AT),
  lastUsedAt,
});

const item = (id: string, lastUsedAt: string | null, providerName: string | null) => ({
  id,
  created_at: CREATED_AT,
  last_used_at: lastUsedAt,
  provider_name: providerName,
});

it("一覧は日時を ISO 8601 の文字列 (未使用は null) で返し、提供元の名前は外部へ通信せず aaguid から引いて、全 0 なら返さない", function* () {
  const rows = [
    row("google", "ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4", new Date(USED_AT)),
    row("onepassword", "bada5566-a7aa-401f-bd96-45619a55120d", null),
    row("zero", "00000000-0000-0000-0000-000000000000", null),
  ];
  const listPasskeys = () => Effect.succeed(rows);
  const me = yield* signedInActor(
    "owner",
    Layer.succeed(PasskeyRepo, partial<PasskeyRepo["Service"]>({ listPasskeys })),
  );

  yield* withSpy(
    () => spyOn(globalThis, "fetch").mockRejectedValue(new Error("外部への通信")),
    (fetched) =>
      Effect.gen(function* () {
        expect(yield* me.list).toEqual(
          ok({
            passkeys: [
              item("google", USED_AT, "Google パスワードマネージャー"),
              item("onepassword", null, "1Password"),
              item("zero", null, null),
            ],
          }),
        );
        expect(fetched).not.toHaveBeenCalled();
      }),
  );
});

it("一覧は自分の保存したパスキーだけを、削除に使う id と登録日時を付けて返し、公開鍵と credential の id は含まない", function* () {
  const me = yield* signedInActor();
  const other = yield* signedInActor("other");
  const own = [yield* me.save(), yield* me.save()];
  yield* other.save();

  expect(yield* me.list).toEqual(
    ok({
      passkeys: own.map(({ id, createdAt }) => ({
        id,
        created_at: createdAt.toISOString(),
        last_used_at: null,
        provider_name: "Chrome (Mac)",
      })),
    }),
  );
});

it("同じ session で一覧を 11 回読んでも、どれも成功し、その後の削除も試行枠の失敗にならない", function* () {
  const me = yield* signedInActor();
  const { id } = yield* me.save();

  const reads = yield* Effect.forEach(Array.from({ length: ATTEMPTS_PER_MINUTE + 1 }), () =>
    Effect.map(me.list, ({ status }) => status),
  );

  expect(new Set(reads)).toEqual(new Set([200]));
  expect((yield* me.remove(id)).status).toBe(200);
});

it("cross-site の form の要求でも、一覧は読める", function* () {
  const me = yield* signedInActor();

  const response = yield* me.request("GET", PASSKEYS, undefined, {
    "sec-fetch-site": "cross-site",
    "content-type": "application/x-www-form-urlencoded",
  });

  expect(response.status).toBe(200);
});
