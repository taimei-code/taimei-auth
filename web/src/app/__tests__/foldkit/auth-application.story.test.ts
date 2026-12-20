import { buildCompanySignupUrl } from "@taimei-code/auth-client";
import { describe, expect, test } from "bun:test";
import { Option } from "effect";
import { UrlRequest } from "foldkit/navigation";
import {
  expect as expectScene,
  given as givenScene,
  label,
  role,
  scene,
  text,
} from "foldkit/scene";
import { Command, given, message, model, story } from "foldkit/story";
import { fromString, type Url } from "foldkit/url";

import * as SignInOrSignUp from "../../../auth/pages/foldkit/SignInOrSignUp";
import * as SignUpCompany from "../../../company/pages/foldkit/SignUpCompany";
import * as MfaChallenge from "../../../mfa/pages/foldkit/MfaChallenge";
import { PasskeySignIn } from "../../../passkey/foldkit/passkey-sign-in";
import { NOTHING_RELEASED } from "@core/feature-flag-contract";
import {
  LoadReleasedFeatures,
  Message as ReleasedFeaturesMessage,
} from "../../../shared/foldkit/released-features";
import {
  init,
  Message,
  type Model,
  RedirectToInvalidRedirectUrlError,
  update,
  view,
} from "../../auth/foldkit/main";
import {
  LeaveToSignIn,
  LoadDocument,
  PushUrl,
  ReplaceDocument,
  Message as NavigationMessage,
} from "../../foldkit/document-navigation";

const ORIGIN = "https://auth.taimei-code.com";
const SEARCH = new URLSearchParams({
  service_name: "taimei",
  redirect_url: "https://app.taimei-code.com/",
}).toString();

const urlOf = (href: string): Url =>
  Option.getOrThrowWith(fromString(href), () => new Error(`URL として読めない: ${href}`));

const modelAt = (path: string): Model => init(urlOf(`${ORIGIN}${path}`)).model;

const commandNamesAt = (path: string) =>
  (init(urlOf(`${ORIGIN}${path}`)).commands ?? [])
    .map((command) => command.name)
    .filter((name) => name !== LoadReleasedFeatures.name);

const signInOrSignUpOf = (current: Model): SignInOrSignUp.Model => {
  if (current.screen._tag !== "SignInOrSignUp") {
    throw new Error(`ログイン画面でない: ${current.screen._tag}`);
  }
  return current.screen.model;
};

describe("公開中の機能の読み込み", () => {
  test.each([
    "/auth",
    "/auth/mfa",
    "/auth/no-such-page",
  ])("%s を開くと、公開中の機能を 1 回読み、読むまでは何も公開していない", (path) => {
    const init_ = init(urlOf(`${ORIGIN}${path}`));

    expect([
      (init_.commands ?? []).filter((command) => command.name === LoadReleasedFeatures.name).length,
      init_.model.releasedFeatures,
    ]).toEqual([1, NOTHING_RELEASED]);
  });

  test("公開中の機能を読み終えると、読んだ値を持つ", () => {
    story(
      update,
      given(modelAt("/auth")),
      message(
        Message.GotReleasedFeaturesMessage({
          message: ReleasedFeaturesMessage.SucceededLoadReleasedFeatures({
            releasedFeatures: NOTHING_RELEASED,
          }),
        }),
      ),
      model((current) => {
        expect(current.releasedFeatures).toEqual(NOTHING_RELEASED);
      }),
    );
  });
});

describe("共通ログイン画面と共通サインアップ画面への入り方", () => {
  test.each([
    "/auth",
    "/auth/signup",
  ])("%s の search が通らなければ、不正なリダイレクト URL のエラー画面へ置き換える", (path) => {
    expect(
      commandNamesAt(
        `${path}?service_name=taimei&redirect_url=${encodeURIComponent("https://evil.example.com/")}`,
      ),
    ).toEqual([RedirectToInvalidRedirectUrlError.name]);
  });

  test("再認証の入口は、accounts の戻り先でログインの手段を出し、下の link を戻り先に向ける", () => {
    const returnTo = `${ORIGIN}/account/security`;
    const page = signInOrSignUpOf(
      modelAt(`/auth/reauthenticate?redirect_url=${encodeURIComponent(returnTo)}`),
    );
    expect(page.kind).toBe("Reauthenticate");
    expect(page.purpose).toEqual({
      type: "Ordinary",
      target: { service_name: "accounts", redirect_url: returnTo },
    });
    expect(page.otherPageHref).toBe(returnTo);
  });

  test.each([
    "",
    `?redirect_url=${encodeURIComponent("https://app.taimei-code.com/")}`,
  ])("再認証の入口の戻り先 '%s' が auth ホストでなければ、不正なリダイレクト URL のエラー画面へ置き換える", (search) => {
    expect(commandNamesAt(`/auth/reauthenticate${search}`)).toEqual([
      RedirectToInvalidRedirectUrlError.name,
    ]);
  });

  test("ログイン画面の新規登録への link は、宣言した search だけを持つ", () => {
    expect(signInOrSignUpOf(modelAt(`/auth/?${SEARCH}&error=signin_failed`)).otherPageHref).toBe(
      `/auth/signup?${SEARCH}`,
    );
  });

  test("ログイン画面から新規登録画面へ移ると、入力を引き継がずに画面を作り直す", () => {
    story(
      update,
      given(
        update(
          modelAt(`/auth?${SEARCH}`),
          Message.GotSignInOrSignUpMessage({
            message: SignInOrSignUp.Message.UpdatedEmail({ value: "user@example.com" }),
          }),
        ).model,
      ),
      message(Message.ChangedUrl({ url: urlOf(`${ORIGIN}/auth/signup?${SEARCH}`) })),
      model((next) => {
        const page = signInOrSignUpOf(next);
        expect(page.kind).toBe("SignUp");
        expect(page.email).toBe("");
        expect(page.visit).toBe(next.pageVisit);
        expect(page.otherPageHref).toBe(`/auth?${SEARCH}`);
      }),
    );
  });

  test("ログイン画面からほかの画面へ移ると、canary の favicon を外す", () => {
    story(
      update,
      given(modelAt(`/auth?${SEARCH}`)),
      message(Message.ChangedUrl({ url: urlOf(`${ORIGIN}/auth/error`) })),
      Command.expectExact(SignInOrSignUp.RemoveCanaryIcon()),
      Command.resolve(
        SignInOrSignUp.RemoveCanaryIcon,
        SignInOrSignUp.Message.CompletedRemoveCanaryIcon(),
      ),
    );
  });

  test("古い画面の送信の結果は、作り直した画面を変えない", () => {
    const before = modelAt(`/auth?${SEARCH}`);
    story(
      update,
      given(before),
      message(Message.ChangedUrl({ url: urlOf(`${ORIGIN}/auth/signup?${SEARCH}`) })),
      message(
        Message.GotSignInOrSignUpMessage({
          message: SignInOrSignUp.Message.SucceededSendMagicLink({
            visit: signInOrSignUpOf(before).visit,
          }),
        }),
      ),
      model((next) => {
        expect(signInOrSignUpOf(next).attempt._tag).toBe("Idle");
      }),
    );
  });
});

describe("MFA チャレンジの画面への入り方と出方", () => {
  test("/auth/mfa を開くと状態を読みに行く", () => {
    expect(commandNamesAt("/auth/mfa")).toEqual([MfaChallenge.LoadChallengeState.name]);
  });

  test("戻り先の許可の一覧に無い host でも、ログインのやり直しの link を作って画面を出す", () => {
    const { screen } = init(urlOf("https://auth.unlisted.example.net/auth/mfa")).model;
    expect(screen).toMatchObject({
      _tag: "MfaChallenge",
      model: {
        signInHref: `/auth?service_name=accounts&redirect_url=${encodeURIComponent("https://auth.unlisted.example.net/account")}`,
      },
    });
  });

  test("チャレンジを通ると、戻り先へ document を置き換える", () => {
    const opened = modelAt("/auth/mfa");
    story(
      update,
      given(opened),
      message(
        Message.GotMfaChallengeMessage({
          message: MfaChallenge.Message.FailedLoadChallengeState({
            visit: opened.pageVisit,
            failure: "Unexpected",
          }),
        }),
      ),
      message(
        Message.GotMfaChallengeMessage({
          message: MfaChallenge.Message.UpdatedCode({ value: "123456" }),
        }),
      ),
      message(Message.GotMfaChallengeMessage({ message: MfaChallenge.Message.SubmittedCode() })),
      Command.resolve(
        MfaChallenge.VerifyCode,
        MfaChallenge.Message.SucceededVerifyCode({
          visit: opened.pageVisit,
          redirectUrl: "https://app.taimei-code.com/",
        }),
      ),
      Command.expectExact(ReplaceDocument({ href: "https://app.taimei-code.com/" })),
      Command.resolve(ReplaceDocument, NavigationMessage.CompletedReplaceDocument()),
    );
  });

  test("別の画面へ移った後に届いた古い応答は、捨てる", () => {
    const opened = modelAt("/auth/mfa");
    story(
      update,
      given(opened),
      message(Message.ChangedUrl({ url: urlOf(`${ORIGIN}/auth/error`) })),
      message(
        Message.GotMfaChallengeMessage({
          message: MfaChallenge.Message.SucceededLoadChallengeState({
            visit: opened.pageVisit,
            isPending: false,
          }),
        }),
      ),
      model((next) => {
        expect(next.screen._tag).toBe("Error");
      }),
      message(Message.ChangedUrl({ url: urlOf(`${ORIGIN}/auth/mfa`) })),
      Command.resolve(
        MfaChallenge.LoadChallengeState,
        MfaChallenge.Message.SucceededLoadChallengeState({
          visit: opened.pageVisit,
          isPending: false,
        }),
      ),
      model((next) => {
        expect(next.screen).toMatchObject({
          _tag: "MfaChallenge",
          model: { visit: next.pageVisit, phase: { _tag: "Observing" } },
        });
      }),
    );
  });
});

const signUpCompanyOf = (current: Model): SignUpCompany.Model => {
  if (current.screen._tag !== "SignUpCompany") {
    throw new Error(`事業所の登録の画面でない: ${current.screen._tag}`);
  }
  return current.screen.model;
};

const signUpCompanyMessage = (message: SignUpCompany.Message) =>
  Message.GotSignUpCompanyMessage({ message });

describe("事業所の登録の画面への入り方と出方", () => {
  test("/auth/signup/company を開くと session を確かめに行く", () => {
    expect(commandNamesAt(`/auth/signup/company?${SEARCH}`)).toEqual([
      SignUpCompany.CheckSession.name,
    ]);
  });

  test.each([
    ["許可された redirect_url", "https://app.taimei-code.com/", `?${SEARCH}`],
    [
      "許可されない redirect_url",
      "/account",
      `?service_name=taimei&redirect_url=${encodeURIComponent("https://evil.example.com/")}`,
    ],
    ["search の無い URL", "/account", ""],
  ])("%s で開くと、戻り先は %s になる", (_, redirectUrl, search) => {
    expect(signUpCompanyOf(modelAt(`/auth/signup/company${search}`)).redirectUrl).toBe(redirectUrl);
  });

  test("session が無ければ、今の URL を戻り先にしてログイン画面へ移る", () => {
    const opened = modelAt(`/auth/signup/company?${SEARCH}`);
    story(
      update,
      given(opened),
      message(
        signUpCompanyMessage(
          SignUpCompany.Message.SucceededCheckSession({
            visit: opened.pageVisit,
            isSignedIn: false,
          }),
        ),
      ),
      Command.expectExact(LeaveToSignIn()),
      Command.resolve(LeaveToSignIn, NavigationMessage.CompletedLeaveToSignIn()),
    );
  });

  test("所属があれば、戻り先へ document を置き換える", () => {
    const opened = modelAt(`/auth/signup/company?${SEARCH}`);
    story(
      update,
      given(opened),
      message(
        signUpCompanyMessage(
          SignUpCompany.Message.SucceededLoadMemberships({
            visit: opened.pageVisit,
            isCompanyMember: true,
          }),
        ),
      ),
      Command.expectExact(ReplaceDocument({ href: "https://app.taimei-code.com/" })),
      Command.resolve(ReplaceDocument, NavigationMessage.CompletedReplaceDocument()),
    );
  });

  test("ログアウトの後は、末尾に / の無いログイン画面を読み直す", () => {
    const opened = modelAt(`/auth/signup/company?${SEARCH}`);
    story(
      update,
      given(opened),
      message(
        signUpCompanyMessage(SignUpCompany.Message.FailedCheckSession({ visit: opened.pageVisit })),
      ),
      message(signUpCompanyMessage(SignUpCompany.Message.ClickedSignOut())),
      Command.resolve(
        SignUpCompany.SignOutOfSignup,
        SignUpCompany.Message.SucceededSignOut({ visit: opened.pageVisit }),
      ),
      Command.expectExact(
        LoadDocument({
          href: `/auth?service_name=accounts&redirect_url=${encodeURIComponent(`${ORIGIN}/account`)}`,
        }),
      ),
      Command.resolve(LoadDocument, NavigationMessage.CompletedLoadDocument()),
    );
  });

  test("別の画面へ移った後に届いた古い応答は、捨てる", () => {
    const opened = modelAt(`/auth/signup/company?${SEARCH}`);
    story(
      update,
      given(opened),
      message(Message.ChangedUrl({ url: urlOf(`${ORIGIN}/auth/error`) })),
      message(
        signUpCompanyMessage(
          SignUpCompany.Message.SucceededCheckSession({
            visit: opened.pageVisit,
            isSignedIn: false,
          }),
        ),
      ),
      Command.expectNone(),
      model((next) => {
        expect(next.screen._tag).toBe("Error");
      }),
    );
  });
});

describe("application の中の link", () => {
  test("同じ application の画面への link は document を読み直さない", () => {
    story(
      update,
      given(modelAt(`/auth?${SEARCH}`)),
      message(
        Message.ClickedLink({
          request: UrlRequest.Internal({ url: urlOf(`${ORIGIN}/auth/signup?${SEARCH}`) }),
        }),
      ),
      Command.expectExact(PushUrl({ href: `${ORIGIN}/auth/signup?${SEARCH}` })),
      Command.resolve(PushUrl, NavigationMessage.CompletedPushUrl()),
    );
  });

  test("別の application の画面への link は document を読み直す", () => {
    story(
      update,
      given(modelAt(`/auth?${SEARCH}`)),
      message(
        Message.ClickedLink({ request: UrlRequest.Internal({ url: urlOf(`${ORIGIN}/account`) }) }),
      ),
      Command.expectExact(LoadDocument({ href: `${ORIGIN}/account` })),
      Command.resolve(LoadDocument, NavigationMessage.CompletedLoadDocument()),
    );
  });
});

describe("共通ログイン画面と共通サインアップ画面を開くと出る文言", () => {
  const DISALLOWED_SEARCH = new URLSearchParams({
    service_name: "taimei",
    redirect_url: "https://evil.example.com/",
  }).toString();

  test.each([
    "/auth",
    "/auth/",
  ])("%s のログイン画面は見出し、説明、入力欄、2 つのボタン、URL の注意を出す", (path) => {
    scene(
      { update, view },
      givenScene(modelAt(`${path}?${SEARCH}`)),
      expectScene(text("taimei にログイン")).toExist(),
      expectScene(text("Magic Link または GitHub アカウントでログイン")).toExist(),
      expectScene(label("メールアドレス")).toExist(),
      expectScene(role("button", { name: "Magic Link を送信" })).toExist(),
      expectScene(role("button", { name: "GitHub でログイン" })).toExist(),
      expectScene(text("URL が auth.taimei-code.com であることを確認してください")).toExist(),
    );
  });

  test("新規登録画面は見出し、説明、お名前とメールアドレスの入力欄、2 つのボタンを出す", () => {
    scene(
      { update, view },
      givenScene(modelAt(`/auth/signup?${SEARCH}`)),
      expectScene(text("taimei に登録")).toExist(),
      expectScene(text("Magic Link または GitHub で新規登録")).toExist(),
      expectScene(label("お名前")).toExist(),
      expectScene(label("メールアドレス")).toExist(),
      expectScene(role("button", { name: "Magic Link で登録" })).toExist(),
      expectScene(role("button", { name: "GitHub で登録" })).toExist(),
    );
  });

  test("ログイン画面と新規登録画面の間の link は、宣言した search だけを引き継ぐ", () => {
    scene(
      { update, view },
      givenScene(modelAt(`/auth?${SEARCH}&error=signin_failed`)),
      expectScene(role("link", { name: "新規登録" })).toHaveAttr("href", `/auth/signup?${SEARCH}`),
    );
    scene(
      { update, view },
      givenScene(modelAt(`/auth/signup?${SEARCH}&error=signin_failed`)),
      expectScene(role("link", { name: "ログイン" })).toHaveAttr("href", `/auth?${SEARCH}`),
    );
  });

  test.each([
    ["/auth", "Magic Link を送信"],
    ["/auth/signup", "Magic Link で登録"],
  ])("許可されない redirect_url の %s は入力欄と送信のボタンを出さない (許可された URL では出す)", (path, submitName) => {
    scene(
      { update, view },
      givenScene(modelAt(`${path}?${SEARCH}`)),
      expectScene(role("button", { name: submitName })).toExist(),
    );
    scene(
      { update, view },
      givenScene(modelAt(`${path}?${DISALLOWED_SEARCH}`)),
      expectScene(role("button", { name: submitName })).toBeAbsent(),
      expectScene(label("メールアドレス")).toBeAbsent(),
    );
  });
});

describe("事業所の登録の画面を開くと確認の間の status を出す", () => {
  const checkingBeforeForm = [
    expectScene(role("status")).toExist(),
    expectScene(label("事業所名")).toBeAbsent(),
    expectScene(role("button", { name: "事業所を作成" })).toBeAbsent(),
  ];

  test.each([
    [
      "許可されない redirect_url",
      `?${new URLSearchParams({ service_name: "taimei", redirect_url: "https://evil.example.com/" })}`,
    ],
    ["search の無い URL", ""],
  ])("%s で開いても、エラー画面でなく確認の間の status を出す", (_, search) => {
    scene(
      { update, view },
      givenScene(modelAt(`/auth/signup/company${search}`)),
      ...checkingBeforeForm,
      expectScene(text("不正なリダイレクト URL")).toBeAbsent(),
      expectScene(text("エラーが発生しました")).toBeAbsent(),
    );
  });

  test("auth-client が組む事業所作成画面の URL を開くと、確認の間の status を出す", () => {
    const url = new URL(
      buildCompanySignupUrl({
        authBaseUrl: ORIGIN,
        service: "taimei",
        returnTo: "https://app.taimei-code.com/",
      }),
    );
    scene(
      { update, view },
      givenScene(modelAt(`${url.pathname}${url.search}`)),
      ...checkingBeforeForm,
    );
  });
});

describe("共通ログイン画面のパスキーでのログインの出方", () => {
  test("パスキーでログインすると、server の返した遷移先へ document を置き換える", () => {
    const opened = modelAt(`/auth?${SEARCH}`);
    story(
      update,
      given(opened),
      message(
        Message.GotSignInOrSignUpMessage({
          message: SignInOrSignUp.Message.CompletedSignInWithPasskey({
            visit: opened.pageVisit,
            result: PasskeySignIn.SignedIn({ redirectUrl: "https://app.taimei-code.com/next" }),
          }),
        }),
      ),
      Command.expectExact(ReplaceDocument({ href: "https://app.taimei-code.com/next" })),
      Command.resolve(ReplaceDocument, NavigationMessage.CompletedReplaceDocument()),
    );
  });
});

describe("招待の token を持つ入口と持たない入口", () => {
  const TARGET_URL = "https://app.taimei-code.com/dashboard?tab=1&x=2#top";
  const INVITATION_SEARCH = new URLSearchParams({
    service_name: "taimei",
    redirect_url: TARGET_URL,
    invitation_token: "token-1",
  }).toString();
  const ACCEPT_URL = `${ORIGIN}/auth/signup/accept-invitation?${new URLSearchParams({
    invitation_token: "token-1",
    service_name: "taimei",
    redirect_url: TARGET_URL,
  })}`;

  const sentCallbackUrl = (path: string): unknown => {
    const opened = modelAt(path);
    const submitted = [
      SignInOrSignUp.Message.UpdatedName({ value: "山田 太郎" }),
      SignInOrSignUp.Message.UpdatedEmail({ value: "user@example.com" }),
      SignInOrSignUp.Message.SubmittedMagicLinkForm(),
    ].reduce(
      (previous, pageMessage) =>
        update(previous.model, Message.GotSignInOrSignUpMessage({ message: pageMessage })),
      { model: opened } as ReturnType<typeof update>,
    );
    const sent = (submitted.commands ?? []).find(
      (command) => command.name === SignInOrSignUp.SendMagicLink.name,
    );
    return sent?.args?.["callbackUrl"];
  };

  test.each([
    "/auth",
    "/auth/signup",
  ])("%s を招待の token つきで開いてメールアドレスを送ると、Magic Link の callback は受諾画面の URL で token と戻り先の組を持つ", (path) => {
    expect(sentCallbackUrl(`${path}?${INVITATION_SEARCH}`)).toBe(ACCEPT_URL);
  });

  test("招待の token が無い /auth の Magic Link の callback は redirect_url のまま", () => {
    expect(
      sentCallbackUrl(
        `/auth?${new URLSearchParams({ service_name: "taimei", redirect_url: TARGET_URL })}`,
      ),
    ).toBe(TARGET_URL);
  });

  test("戻り先が許可の外なら、招待の token があっても不正なリダイレクト URL のエラー画面へ置き換える", () => {
    expect(
      commandNamesAt(
        `/auth?${new URLSearchParams({
          service_name: "taimei",
          redirect_url: "https://evil.example.com/",
          invitation_token: "token-1",
        })}`,
      ),
    ).toEqual([RedirectToInvalidRedirectUrlError.name]);
  });

  test("招待の token を持つログイン画面は、GitHub のボタンを出さず、パスキーの入口を問い合わせない", () => {
    scene(
      { update, view },
      givenScene(modelAt(`/auth?${INVITATION_SEARCH}`)),
      expectScene(role("button", { name: "Magic Link を送信" })).toExist(),
      expectScene(role("button", { name: "GitHub でログイン" })).toBeAbsent(),
    );
    expect(commandNamesAt(`/auth?${INVITATION_SEARCH}`)).not.toContain(
      SignInOrSignUp.LoadPasskeyEntry.name,
    );
  });

  test("招待の token を持たないログイン画面は、GitHub のボタンを出し、パスキーの入口を問い合わせる", () => {
    scene(
      { update, view },
      givenScene(modelAt(`/auth?${SEARCH}`)),
      expectScene(role("button", { name: "GitHub でログイン" })).toExist(),
    );
    expect(commandNamesAt(`/auth?${SEARCH}`)).toContain(SignInOrSignUp.LoadPasskeyEntry.name);
  });

  test("招待の token と sign_up_url を持つログイン画面と新規登録画面の間の link は、両方を引き継ぐ", () => {
    const carried = new URLSearchParams({
      service_name: "taimei",
      redirect_url: TARGET_URL,
      sign_up_url: "https://app.taimei-code.com/welcome",
      invitation_token: "token-1",
    });
    expect(signInOrSignUpOf(modelAt(`/auth?${carried}`)).otherPageHref).toBe(
      `/auth/signup?${carried}`,
    );
    expect(signInOrSignUpOf(modelAt(`/auth/signup?${carried}`)).otherPageHref).toBe(
      `/auth?${carried}`,
    );
  });

  test("受諾画面の URL を戻り先にしたログイン画面 (invitation_token の param が無い) は、GitHub を出し、callback はその戻り先のまま", () => {
    const search = new URLSearchParams({ service_name: "accounts", redirect_url: ACCEPT_URL });
    scene(
      { update, view },
      givenScene(modelAt(`/auth?${search}`)),
      expectScene(role("button", { name: "GitHub でログイン" })).toExist(),
    );
    expect(sentCallbackUrl(`/auth?${search}`)).toBe(ACCEPT_URL);
  });
});
