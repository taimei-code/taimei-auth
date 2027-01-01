import { describe, expect } from "bun:test";
import { Effect, Layer } from "effect";
import { HtmlLocator } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import {
  ALERT,
  answer,
  it,
  networkDown,
  refused,
  responseLimitPasses,
  screenOf,
  SELF,
  undeclared,
  UNEXPECTED_FAILURE,
  type Wire,
} from "../../shared/__tests__/screen";
import { ACCOUNT_PAGE_TITLE_ID } from "../../shared/ui/account-page-title-id";
import { LatestAvatarUpload } from "../avatar-upload";
import { CompanyMemberships } from "../current-company";
import { ProfilePage } from "../page-contracts";
import { Profile } from "../pages/Profile";
import { accountPageServices, currentAs, failed, succeeded } from "./account-page";
import {
  pngOf,
  SEND_BLOB,
  UPDATE_USER,
  UPLOAD_TOKEN,
  UPLOAD_TOKEN_BODY,
  UPLOADED_BLOB,
  UPLOADED_IMAGE_URL,
  uploadingWire,
} from "./avatar-upload-answers";
import { openPage } from "./open-page";

const SESSION = "GET /api/auth/get-session";

const HEADING = HtmlLocator.role("heading", { level: 1, name: "プロフィール" });
const NAME = HtmlLocator.label("名前");
const SAVE = HtmlLocator.role("button", { name: /^保存/ });
const FILE = HtmlLocator.label("画像を変更");
const LOADING = HtmlLocator.role("status");
const UPLOADING = HtmlLocator.label("アップロード中…");
const AVATAR = HtmlLocator.role("img");

const REQUIRED = "名前を入力してください。";

const sessionOf = (name: string, image: string | null) => ({
  session: { id: "session-1", token: "session-token" },
  user: { ...SELF, name, image },
});

const openProfile = Effect.fnUntraced(function* ({
  api = uploadingWire(),
  companyMemberships = CompanyMemberships.NoCompany(),
}: Readonly<{ api?: Wire; companyMemberships?: CompanyMemberships }> = {}) {
  const services = ProfilePage.toLayer(Profile).pipe(
    Layer.provide(Layer.merge(accountPageServices(api), LatestAvatarUpload.layer)),
  );
  const screen = yield* screenOf(openPage(ProfilePage, { companyMemberships }, services), api);
  return {
    ...screen,
    reopen: screen.setProps({ opening: "2 回目" }),
    choose: (...files: ReadonlyArray<File>) => screen.ui.change(FILE, { files }),
  };
});

describe("プロフィールを開く", () => {
  it("session を読むまでは focus の移り先になる見出しと読み込み中を出し、届くと変えられないメールアドレス・名前・写真・退会を出す", function* () {
    const api = uploadingWire();
    const session = api.hold(SESSION);
    const { ui } = yield* openProfile({ api });
    yield* ui.expect(HEADING).toHaveAttributes({ id: ACCOUNT_PAGE_TITLE_ID, tabindex: "-1" });
    yield* ui.expect(LOADING).toHaveText("読み込み中…");
    yield* ui.misses(NAME);
    yield* session.answer(Response.json(sessionOf("山田", null)));
    yield* ui.sees(HEADING);
    yield* ui.misses(LOADING);
    yield* ui.expect(HtmlLocator.label("メールアドレス")).toBeDisabled();
    yield* ui.expect(HtmlLocator.label("メールアドレス")).toHaveValue(SELF.email);
    yield* ui.expect(NAME).toHaveValue("山田");
    yield* ui.enabled(SAVE);
    yield* ui.sees(
      Locator.text("プロフィール写真"),
      HtmlLocator.role("button", { name: "退会する" }),
    );
    yield* ui
      .expect(Locator.text("PNG / JPEG / WebP, 5\u00a0MB\u00a0まで"))
      .toHaveAttribute("id", "avatar-help");
    yield* ui.expect(FILE).toHaveAttribute("aria-describedby", "avatar-help");
    yield* ui.misses(Locator.text("現在の事業所"), ALERT, Locator.text(REQUIRED));
  });

  it("現在の事業所があれば、名前と役割と事業形態を出す", function* () {
    const { ui } = yield* openProfile({ companyMemberships: currentAs("OWNER") });
    yield* ui.sees(
      Locator.text("現在の事業所"),
      Locator.text("事業所A (オーナー)"),
      Locator.text("法人"),
    );
  });

  it.each([
    ["失敗の応答", UNEXPECTED_FAILURE],
    ["通信の失敗", networkDown],
  ])("session の読み取りが%sなら、見出しと取得できなかった旨を出す", function* ([, reply]) {
    const { ui, emitted } = yield* openProfile({ api: uploadingWire({ [SESSION]: reply }) });
    yield* ui.sees(HEADING);
    yield* ui.expect(ALERT).toHaveText("プロフィールを取得できませんでした。");
    yield* ui.misses(NAME);
    expect(emitted).toEqual([]);
  });

  it("session が無ければ、ログインを頼む", function* () {
    const { ui, api, emitted } = yield* openProfile({
      api: uploadingWire({ [SESSION]: answer(null) }),
    });
    yield* ui.misses(NAME, ALERT);
    expect([emitted, api.signInRequired()]).toEqual([[], true]);
  });

  it.each([
    ["taro", null, "T"],
    ["", "", "?"],
  ])("写真の無い user「%s」は、頭文字を大文字で出す", function* ([name, image, initial]) {
    const { ui } = yield* openProfile({
      api: uploadingWire({ [SESSION]: answer(sessionOf(name, image)) }),
    });
    yield* ui.sees(Locator.text(initial, { exact: true }));
    yield* ui.misses(AVATAR);
  });

  it("写真があれば、名前を代替の文にし、referrer を送らずに出す", function* () {
    const { ui } = yield* openProfile({
      api: uploadingWire({ [SESSION]: answer(sessionOf("山田", "https://blob.example/a.png")) }),
    });
    yield* ui
      .expect(HtmlLocator.role("img", { name: "山田" }))
      .toHaveAttributes({ src: "https://blob.example/a.png", referrerpolicy: "no-referrer" });
  });
});

describe("名前の保存", () => {
  it("同時に 2 回送っても 1 回だけ送り、送信中は欄を止め、成功すると知らせて頭文字を新しい名前にする", function* () {
    const { ui, api, emitted } = yield* openProfile();
    const update = api.hold(UPDATE_USER);
    yield* ui.type(NAME, "佐藤");
    yield* ui.submitTwiceAtOnce(Locator.tag("form"));
    yield* ui.expect(SAVE).toHaveText("保存中…");
    yield* ui.blocked(SAVE);
    yield* ui.expect(NAME).toBeDisabled();
    expect(api.countOf(UPDATE_USER)).toBe(1);
    expect(api.bodyOf(UPDATE_USER)).toEqual({ name: "佐藤" });
    yield* update.answer(Response.json({ status: true }));
    yield* ui.expect(SAVE).toHaveText("保存");
    yield* ui.enabled(SAVE);
    yield* ui.sees(Locator.text("佐", { exact: true }));
    expect(emitted).toEqual([succeeded("保存しました。")]);
  });

  it.each([
    ["失敗の応答", undeclared(400, "BadRequest")],
    ["通信の失敗", networkDown],
  ])("保存が%sなら、固定の文言を知らせ、打った名前を残して送り直せる", function* ([, reply]) {
    const { ui, api, emitted } = yield* openProfile();
    api.on(UPDATE_USER, reply);
    yield* ui.type(NAME, "佐藤");
    yield* ui.click(SAVE);
    yield* ui.expect(NAME).toHaveValue("佐藤");
    yield* ui.sees(Locator.text("山", { exact: true }));
    yield* ui.click(SAVE);
    expect(api.countOf(UPDATE_USER)).toBe(2);
    expect(emitted).toEqual([failed("保存に失敗しました。"), failed("保存に失敗しました。")]);
  });

  it("保存の応答が時間切れになると、済んだか確かめられない旨を知らせ、送り直せる", function* () {
    const { ui, api, emitted } = yield* openProfile();
    api.hold(UPDATE_USER);
    yield* ui.type(NAME, "佐藤");
    yield* ui.click(SAVE);
    yield* responseLimitPasses;
    yield* ui.enabled(SAVE);
    expect(emitted).toEqual([
      failed(
        "応答が時間切れになったため、操作が済んだか確かめられませんでした。ページを再読み込みして確かめてください。",
      ),
    ]);
  });

  it("保存で session が切れていたら、文言を出さずにログインを頼む", function* () {
    const { ui, api, emitted } = yield* openProfile();
    api.on(UPDATE_USER, undeclared(401, "Unauthorized"));
    yield* ui.click(SAVE);
    expect([emitted, api.signInRequired()]).toEqual([[], true]);
  });

  it("空白だけの名前は送らず、必須の誤りを出して名前の欄へ focus し、直して送ると誤りを消す", function* () {
    const { ui, api } = yield* openProfile();
    yield* ui.type(NAME, " ");
    yield* ui.click(SAVE);
    yield* ui.sees(Locator.text(REQUIRED));
    yield* ui.expect(NAME).toHaveAttribute("aria-invalid", "true");
    yield* ui.expect(NAME).toBeFocused();
    expect(api.countOf(UPDATE_USER)).toBe(0);
    yield* ui.type(NAME, "佐藤");
    yield* ui.click(SAVE);
    yield* ui.type(NAME, "");
    yield* ui.misses(Locator.text(REQUIRED));
  });
});

describe("プロフィール写真", () => {
  it("選んだ先頭の 1 枚を送り、送信中は次の選択を受けず、保存すると新しい写真を出す", function* () {
    const api = uploadingWire();
    const token = api.hold(UPLOAD_TOKEN);
    const { ui, choose } = yield* openProfile({ api });
    yield* choose(pngOf("me.png"), pngOf("second.png"));
    yield* ui.expect(UPLOADING).toBeDisabled();
    expect(api.bodyOf(UPLOAD_TOKEN)).toMatchObject({ payload: { pathname: "me.png" } });
    yield* token.answer(Response.json(UPLOAD_TOKEN_BODY));
    yield* api.requested(UPDATE_USER);
    yield* ui.expect(AVATAR).toHaveAttribute("src", UPLOADED_IMAGE_URL);
    yield* ui.enabled(FILE);
    expect(api.bodyOf(UPDATE_USER)).toEqual({ image: UPLOADED_IMAGE_URL });
  });

  it("file を選ばずに閉じたら、何も送らない", function* () {
    const { ui, api, choose } = yield* openProfile();
    yield* choose();
    yield* ui.enabled(FILE);
    expect(api.countOf(UPLOAD_TOKEN)).toBe(0);
  });

  it("送る前に失敗したら、前の写真を残して失敗を alert で出す", function* () {
    const { ui, choose, emitted } = yield* openProfile({
      api: uploadingWire({
        [SESSION]: answer(sessionOf("山田", "https://blob.example/a.png")),
        [UPLOAD_TOKEN]: UNEXPECTED_FAILURE,
      }),
    });
    yield* choose(pngOf("me.png"));
    yield* ui.expect(ALERT).toHaveText("アップロードに失敗しました");
    yield* ui.expect(AVATAR).toHaveAttribute("src", "https://blob.example/a.png");
    yield* ui.enabled(FILE);
    expect(emitted).toEqual([]);
  });

  it("送った後の保存に失敗したら、送れた写真を出して失敗を alert で出す", function* () {
    const api = uploadingWire();
    const update = api.hold(UPDATE_USER);
    const { ui, choose } = yield* openProfile({ api });
    yield* choose(pngOf("me.png"));
    yield* api.requested(UPDATE_USER);
    yield* update.answer(undeclared(400, "BadRequest"));
    yield* ui.expect(AVATAR).toHaveAttribute("src", UPLOADED_IMAGE_URL);
    yield* ui.expect(ALERT).toHaveText("画像の保存に失敗しました");
  });

  it("送った後の保存が時間切れなら、送れた写真を出して、保存できたか確かめるよう案内する", function* () {
    const api = uploadingWire();
    api.hold(UPDATE_USER);
    const { ui, choose } = yield* openProfile({ api });
    yield* choose(pngOf("me.png"));
    yield* api.requested(UPDATE_USER);
    yield* responseLimitPasses;
    yield* ui.expect(AVATAR).toHaveAttribute("src", UPLOADED_IMAGE_URL);
    yield* ui.sees(Locator.text("操作が済んだか確かめられませんでした"));
  });

  it("送信で session が切れていたら、文言を出さずにログインを頼む", function* () {
    const { ui, api, choose, emitted } = yield* openProfile({
      api: uploadingWire({ [UPLOAD_TOKEN]: refused("Unauthorized") }),
    });
    yield* choose(pngOf("me.png"));
    yield* ui.misses(ALERT);
    expect([emitted, api.signInRequired()]).toEqual([[], true]);
  });
});

describe("写真の送信の途中で画面を開き直す", () => {
  const uploadingThenLeft = Effect.fnUntraced(function* () {
    const api = uploadingWire();
    const blob = api.hold(SEND_BLOB);
    const opened = yield* openProfile({ api });
    yield* opened.choose(pngOf("me.png"));
    yield* api.requested(SEND_BLOB);
    const release = blob
      .answer(Response.json(UPLOADED_BLOB))
      .pipe(Effect.andThen(api.requested(UPDATE_USER)));
    return { ...opened, release };
  });

  it("送信中のまま開いて次の選択を受けず、送り終えると写真を出す", function* () {
    const { ui, api, reopen, release } = yield* uploadingThenLeft();
    yield* reopen;
    yield* ui.expect(UPLOADING).toBeDisabled();
    yield* release;
    yield* ui.expect(AVATAR).toHaveAttribute("src", UPLOADED_IMAGE_URL);
    yield* ui.enabled(FILE);
    expect(api.countOf(UPLOAD_TOKEN)).toBe(1);
  });

  it("session を読む間に送信が済んでも、その写真を出す", function* () {
    const { ui, api, reopen, release } = yield* uploadingThenLeft();
    const session = api.hold(SESSION);
    yield* reopen;
    yield* release;
    yield* session.answer(Response.json(sessionOf("山田", null)));
    yield* ui.expect(AVATAR).toHaveAttribute("src", UPLOADED_IMAGE_URL);
  });

  it("済んだ送信の失敗は、開き直した画面に持ち越さない", function* () {
    const { ui, choose, reopen } = yield* openProfile({
      api: uploadingWire({ [UPLOAD_TOKEN]: UNEXPECTED_FAILURE }),
    });
    yield* choose(pngOf("me.png"));
    yield* reopen;
    yield* ui.enabled(FILE);
    yield* ui.misses(ALERT);
  });
});
