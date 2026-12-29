import { describe, expect } from "bun:test";
import { Effect, Layer } from "effect";
import { dbSuite, failed, jsonPost, ok } from "../../__tests__/scenario";
import { recordSentry } from "../../__tests__/sentry-recorder";
import { auditFailingLayer } from "../../__tests__/test-layers";
import { CLIENT_IP_HEADER } from "../../client-ip";
import { EmailSenderLive } from "../../email/sender";
import {
  defectDuringPasskeyMail,
  inBackgroundScope,
  resendOutbox,
  restoreKvStoreAfterEach,
  sameOriginHeaders,
  SECURITY_PAGE_URL,
} from "./helpers";
import { type PasskeyActor, PASSKEYS, signedInActor } from "./passkey-actor";

const { it } = dbSuite("passkey-records-test-");
const sentry = recordSentry();
const resend = resendOutbox();
restoreKvStoreAfterEach();

const GOOGLE_AAGUID = "ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4";
const UNKNOWN_AAGUID = "11111111-2222-3333-4444-555555555555";
const clientHeaders = {
  "user-agent": "handler-test-client/1.0",
  [CLIENT_IP_HEADER]: "203.0.113.7",
};
const client = { ip: "203.0.113.7", userAgent: "handler-test-client/1.0" };
const failingAudit = auditFailingLayer(new Error("audit store unavailable"));

const mailingActor = (name = "owner", layer: Layer.Layer<never> = Layer.empty) =>
  signedInActor(name, Layer.merge(EmailSenderLive, layer));

const recipients = () => resend.recipients();

const CHANGES = [
  [
    "登録",
    (me: PasskeyActor, aaguid: string) =>
      Effect.map(me.register({ aaguid }), ({ outcome }) => outcome),
    1,
    "passkey_registered",
  ],
  [
    "削除",
    (me: PasskeyActor, aaguid: string) =>
      Effect.flatMap(me.save({ aaguid }), ({ id }) => me.remove(id)),
    0,
    "passkey_deleted",
  ],
] as const;

describe("パスキーの登録と削除の audit event", () => {
  it("登録の記録は 1 件で、一覧に出たパスキーの id、送った credential の aaguid、要求の IP と userAgent を持つ", function* () {
    const me = yield* signedInActor();

    const { signed } = yield* me.register({ headers: clientHeaders });

    const [passkeyId] = yield* me.listed;
    expect(yield* me.audits("passkey_registered")).toEqual([
      { passkey_id: passkeyId, aaguid: signed.made.aaguid, ...client },
    ]);
  });

  it("削除の記録は 1 件で、削除したパスキーの id、その aaguid、要求の IP と userAgent を持つ", function* () {
    const me = yield* signedInActor();
    const { id } = yield* me.save();

    expect(yield* me.remove(id, clientHeaders)).toEqual(ok({ ok: true }));
    expect(yield* me.audits("passkey_deleted")).toEqual([
      { passkey_id: id, aaguid: "adce0002-35bc-c60a-648b-0b25f1f05503", ...client },
    ]);
  });

  it.each([
    [
      "自分が保存済みの credential の登録",
      Effect.fnUntraced(function* (me: PasskeyActor) {
        const { response, made } = yield* me.sign();
        yield* me.save({ credentialId: made.id });
        return { send: me.submit(response) };
      }),
      failed(409, "PasskeyAlreadyRegistered"),
    ],
    [
      "10 本になった後の登録",
      Effect.fnUntraced(function* (me: PasskeyActor) {
        const { response } = yield* me.sign();
        yield* me.saveMany(10);
        return { send: me.submit(response) };
      }),
      failed(409, "PasskeyLimitReached"),
    ],
    [
      "存在しない id の削除",
      (me: PasskeyActor) => Effect.succeed({ send: me.remove(crypto.randomUUID()) }),
      failed(404, "NotFound"),
    ],
    [
      "ほかの user のパスキーの id の削除",
      (me: PasskeyActor, other: PasskeyActor) =>
        Effect.map(other.save(), ({ id }) => ({ send: me.remove(id) })),
      failed(404, "NotFound"),
    ],
  ])(
    "拒まれた%sは、どちらの user の行も変えず、audit event も通知メールも残さない",
    function* ([, prepare, failure]) {
      const me = yield* mailingActor();
      const other = yield* mailingActor("other");
      const { send } = yield* prepare(me, other);
      const before = [yield* me.savedIds, yield* other.savedIds];

      expect(yield* send).toEqual(failure);
      expect([yield* me.savedIds, yield* other.savedIds]).toEqual(before);
      expect(yield* me.audits("passkey_registered")).toEqual([]);
      expect(yield* me.audits("passkey_deleted")).toEqual([]);
      expect(yield* other.audits("passkey_deleted")).toEqual([]);
      expect(resend.delivered).toEqual([]);
    },
  );

  it("同じパスキーの id の削除を 2 回送ると、2 回目は失敗し、削除の記録と通知メールは 1 件だけになる", function* () {
    const me = yield* mailingActor();
    const { id } = yield* me.save();

    expect(yield* me.remove(id)).toEqual(ok({ ok: true }));
    expect(yield* me.remove(id)).toEqual(failed(404, "NotFound"));

    expect(yield* me.audits("passkey_deleted")).toHaveLength(1);
    expect(recipients()).toEqual([me.user.email]);
  });

  it.each(CHANGES)(
    "audit の記帳が失敗しても%sは成功して通知メールが届き、失敗はその event として Sentry に送られる",
    function* ([, change, listedAfter, event]) {
      const me = yield* mailingActor("owner", failingAudit);

      expect(yield* change(me, UNKNOWN_AAGUID)).toEqual(ok({ ok: true }));

      expect(yield* me.listed).toHaveLength(listedAfter);
      expect(recipients()).toEqual([me.user.email]);
      expect(sentry.auditFailureEvents()).toEqual([event]);
    },
  );
});

const MAIL_CONDITIONS = [
  ["提供元が分かる", GOOGLE_AAGUID, "Google パスワードマネージャー"],
  ["提供元が分からない", UNKNOWN_AAGUID, "不明"],
  ["送信が失敗する", UNKNOWN_AAGUID, undefined],
  ["組み立てが例外で落ちる", UNKNOWN_AAGUID, undefined],
] as const;

describe("パスキーの登録と削除の通知メール", () => {
  it.each(
    CHANGES.flatMap(([name, change, listedAfter]) =>
      MAIL_CONDITIONS.map(
        ([condition, aaguid, provider]) =>
          [`${name}で${condition}`, condition, change, listedAfter, aaguid, provider] as const,
      ),
    ),
  )(
    "%s時も変更は成功し、届くなら本人への 1 通に提供元と削除の手順があり、届かないなら Sentry に warning が 1 件送られる",
    function* ([, condition, change, listedAfter, aaguid, provider]) {
      const me = yield* condition === "組み立てが例外で落ちる"
        ? signedInActor("owner", defectDuringPasskeyMail)
        : mailingActor();
      if (condition === "送信が失敗する") resend.failing();

      expect(yield* change(me, aaguid)).toEqual(ok({ ok: true }));

      expect(yield* me.listed).toHaveLength(listedAfter);
      expect(recipients()).toEqual(provider === undefined ? [] : [me.user.email]);
      expect(sentry.warnings()).toHaveLength(provider === undefined ? 1 : 0);
      for (const { html, text } of resend.delivered) {
        expect(html).toContain(String(provider));
        expect(text).toContain(String(provider));
        expect(text).toContain(SECURITY_PAGE_URL);
        expect(text).toContain("削除してください");
      }
    },
  );

  it("User-Agent に HTML の tag を含む要求で登録しても、通知メールの HTML に tag がそのまま出ない", function* () {
    const me = yield* mailingActor();
    const tag = "<script>alert(1)</script>";

    yield* me.register({ headers: { "user-agent": tag } });

    expect(resend.delivered).toHaveLength(1);
    expect(resend.delivered[0]?.html).not.toContain(tag);
  });

  it("Resend への送信が終わらないうちに登録の応答が成功で返り、送信が終わると通知メールが 1 通届く", function* () {
    const me = yield* mailingActor();
    const { response } = yield* me.sign();
    const release = resend.held();

    const { result, settled } = yield* Effect.promise(() =>
      inBackgroundScope(async () =>
        me.app.request(PASSKEYS, jsonPost(response, sameOriginHeaders(me.cookie))),
      ),
    );

    expect(result.status).toBe(200);
    expect(resend.delivered).toEqual([]);
    release();
    yield* Effect.promise(settled);
    expect(recipients()).toEqual([me.user.email]);
  });
});
