import { describe, test } from "bun:test";
import { Redacted } from "effect";
import {
  altText,
  click,
  Command,
  expect,
  given,
  label,
  Mount,
  role,
  scene,
  selector,
  text,
  type,
} from "foldkit/scene";

import { FIRST_DIALOG_OPENING_RESOLVERS } from "../../../shared/__tests__/foldkit/dialog-resolvers";
import { Dialog } from "../../../shared/foldkit/ui/dialog-view";
import { pageRequestOf } from "../../../shared/page-request";
import * as CopyResult from "../../foldkit/copy-result";
import { init, Message, type Model, update, view } from "../../foldkit/mfa-enrollment";

const ENROLLMENT = {
  enrollmentId: "enrollment-1",
  totpUri: Redacted.make("otpauth://totp/taimei:me?secret=JBSWY3DPEHPK3PXP"),
  recoveryCodes: Redacted.make(["aaaaa-11111", "bbbbb-22222"]),
};

const VISIT = 1;
const QR_ALT = "認証アプリで読み取る QR コード";
const QR_UNAVAILABLE =
  "QR コードを表示できませんでした。下の secret を認証アプリに手入力してください。";
const DESCRIPTION = "認証アプリを登録すると、ログイン時に確認コードの入力を求めます。";

const send = (current: Model, ...messages: ReadonlyArray<Message>): Model =>
  messages.reduce((next, each) => update(next, each).model, current);

const starting = (): Model => send(init(VISIT), Message.ClickedEnable());

const scanningWith = (totpUri: string): Model =>
  send(
    starting(),
    Message.SucceededEnrollMfa({
      visit: VISIT,
      requestNumber: 1,
      enrollment: { ...ENROLLMENT, totpUri: Redacted.make(totpUri) },
    }),
  );

const scanning = (): Model => scanningWith(Redacted.value(ENROLLMENT.totpUri));

const verifying = (): Model => send(scanning(), Message.ClickedNext());

const submitting = (): Model =>
  send(verifying(), Message.UpdatedCode({ value: "123456" }), Message.SubmittedCode());

const showingCodes = (): Model =>
  send(submitting(), Message.SucceededActivateMfa(pageRequestOf(submitting())));

const opened = (model: Model) =>
  [
    given(model),
    Mount.resolve(Dialog.AcquireResources, Dialog.Message.SucceededAcquireResources()),
    Command.resolveAll(...FIRST_DIALOG_OPENING_RESOLVERS),
  ] as const;

const closeButton = role("button", { name: "閉じる" });
const backButton = role("button", { name: "戻る" });
const submitButton = selector('button[type="submit"]');
const codeInput = label("確認コード");

describe("MFA の有効化の dialog の表示", () => {
  test("登録の応答を待つ間は、題名と説明と読み込み中を出し、閉じるを押せない", () => {
    scene(
      { update, view },
      ...opened(starting()),
      expect(role("heading", { name: "多要素認証 (MFA) を有効にする" })).toExist(),
      expect(text(DESCRIPTION)).toExist(),
      expect(role("status")).toHaveText("読み込み中…"),
      expect(closeButton).toBeDisabled(),
    );
  });

  test("登録に失敗すると、失敗の理由を alert で出す", () => {
    const failed = send(
      starting(),
      Message.FailedEnrollMfa({ visit: VISIT, requestNumber: 1, failure: "AlreadyEnabled" }),
    );
    scene(
      { update, view },
      ...opened(failed),
      expect(role("alert")).toHaveText(
        "多要素認証 (MFA) はすでに有効です。ページを再読み込みしてください。",
      ),
      expect(closeButton).toBeEnabled(),
    );
  });

  test("QR の段階では、描けた QR コードと secret とコピーのボタンを出す", () => {
    const drawn = send(
      scanning(),
      Message.SucceededDrawQrCode({
        enrollmentId: ENROLLMENT.enrollmentId,
        dataUrl: Redacted.make("data:image/png;base64,QR"),
      }),
    );
    scene(
      { update, view },
      ...opened(drawn),
      expect(altText(QR_ALT)).toHaveAttr("src", "data:image/png;base64,QR"),
      expect(text("JBSWY3DPEHPK3PXP")).toExist(),
      expect(role("button", { name: "secret をコピー" })).toExist(),
    );
  });

  test("QR コードを描けない時は、secret を手入力する案内を出す", () => {
    const unavailable = send(
      scanning(),
      Message.FailedDrawQrCode({ enrollmentId: ENROLLMENT.enrollmentId }),
    );
    scene(
      { update, view },
      ...opened(unavailable),
      expect(text(QR_UNAVAILABLE)).toExist(),
      expect(altText(QR_ALT)).toBeAbsent(),
    );
  });

  test("別の登録の QR コードの結果は出さない", () => {
    const stale = send(
      scanning(),
      Message.SucceededDrawQrCode({
        enrollmentId: "enrollment-0",
        dataUrl: Redacted.make("data:image/png;base64,OLD"),
      }),
      Message.FailedDrawQrCode({ enrollmentId: "enrollment-0" }),
    );
    scene(
      { update, view },
      ...opened(stale),
      expect(altText(QR_ALT)).toBeAbsent(),
      expect(text(QR_UNAVAILABLE)).toBeAbsent(),
    );
  });

  test("totp_uri に secret が無い時と URL でない時は、「—」を出してコピーのボタンを出さない", () => {
    for (const totpUri of ["otpauth://totp/taimei:me", "not a url"]) {
      scene(
        { update, view },
        ...opened(scanningWith(totpUri)),
        expect(text("—")).toExist(),
        expect(selector("div.space-y-2")).toHaveText(
          "認証アプリで QR コードを読み取ってください。読み取れない場合は、次の secret を手入力します。—",
        ),
        expect(role("button", { name: "secret をコピー" })).toBeAbsent(),
      );
    }
  });

  test("空のまま送った後は入力を促す文言を出し、入力すると消える", () => {
    const rejected = send(verifying(), Message.SubmittedCode());
    scene(
      { update, view },
      ...opened(rejected),
      expect(text("確認コードを入力してください。")).toExist(),
      type(codeInput, "1"),
      expect(text("確認コードを入力してください。")).toBeAbsent(),
    );
  });

  test("有効化を送っている間は、入力と戻ると有効にすると閉じるを押せない", () => {
    scene(
      { update, view },
      ...opened(submitting()),
      expect(codeInput).toBeDisabled(),
      expect(backButton).toBeDisabled(),
      expect(submitButton).toBeDisabled(),
      expect(closeButton).toBeDisabled(),
    );
  });

  test("有効化の後は、保管の説明と注意と、全てのリカバリーコードの一覧を出す", () => {
    scene(
      { update, view },
      ...opened(showingCodes()),
      expect(text("リカバリーコードを安全な場所に保管してください。")).toExist(),
      expect(text(DESCRIPTION)).toBeAbsent(),
      expect(
        text(
          "このダイアログを閉じると再表示できません。認証アプリを使えなくなった時の唯一の ログイン手段なので、必ず控えてから閉じてください。",
        ),
      ).toExist(),
      expect(role("list")).toHaveText("aaaaa-11111bbbbb-22222"),
      expect(role("button", { name: "控えたので閉じる" })).toExist(),
    );
  });

  test("「リカバリーコードをコピー」は、全てのコードを改行で区切った文字列をコピーする", () => {
    scene(
      { update, view },
      ...opened(showingCodes()),
      click(role("button", { name: "リカバリーコードをコピー" })),
      Command.expectExact(CopyResult.CopyText({ text: Redacted.make("aaaaa-11111\nbbbbb-22222") })),
      Command.resolve(CopyResult.CopyText, CopyResult.Message.SucceededCopyText({ shownAt: 1 })),
      Command.resolve(
        CopyResult.WaitBeforeHidingCopyResult,
        CopyResult.Message.CompletedWaitBeforeHidingCopyResult({ shownAt: 1 }),
      ),
    );
  });
});
