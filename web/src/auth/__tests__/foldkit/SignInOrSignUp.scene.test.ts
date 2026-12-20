import { describe, test } from "bun:test";
import {
  all,
  click,
  Command,
  expect,
  expectAll,
  given,
  inside,
  label,
  role,
  scene,
  selector,
  submit,
  text,
  type,
} from "foldkit/scene";

import type { SignInPurpose } from "@core/sign-in-params";

import {
  PASSKEY_SIGN_IN_FAILURE_TEXTS,
  PasskeySignIn,
} from "../../../passkey/foldkit/passkey-sign-in";
import {
  FocusMagicLinkField,
  init,
  Message,
  SendMagicLink,
  SignInWithPasskey,
  type SignKind,
  StartGitHubSignIn,
  update,
  view,
} from "../../pages/foldkit/SignInOrSignUp";

const TARGET = {
  service_name: "accounts",
  redirect_url: "https://auth.taimei-code.com/account",
} as const;
const ORDINARY: SignInPurpose = { type: "Ordinary", target: TARGET };

const pageOf = (kind: SignKind, purpose: SignInPurpose = ORDINARY) =>
  init({
    kind,
    purpose,
    origin: "https://auth.taimei-code.com",
    otherPageHref: "/other",
    visit: 1,
  }).model;

describe("ログイン画面", () => {
  test("見出し、入力欄、2 つのボタン、新規登録への link を出す", () => {
    scene(
      { update, view },
      given(pageOf("SignIn")),
      expect(text("taimei-auth にログイン")).toExist(),
      expect(label("メールアドレス")).toExist(),
      expect(label("お名前")).toBeAbsent(),
      expect(role("button", { name: "Magic Link を送信" })).toBeEnabled(),
      expect(role("button", { name: "GitHub でログイン" })).toBeEnabled(),
      expect(role("link", { name: "新規登録" })).toHaveAttr("href", "/other"),
    );
  });

  test("送信中は入力とボタンを止め、成功で送信済みの文を出す", () => {
    scene(
      { update, view },
      given(pageOf("SignIn")),
      type(label("メールアドレス"), "user@example.com"),
      submit(role("form")),
      expect(label("メールアドレス")).toBeDisabled(),
      expect(role("button", { name: "Magic Link を送信" })).toBeDisabled(),
      expect(role("button", { name: "GitHub でログイン" })).toBeDisabled(),
      Command.resolve(SendMagicLink, Message.SucceededSendMagicLink({ visit: 1 })),
      expect(text("user@example.com")).toExist(),
      expect(label("メールアドレス")).toBeAbsent(),
    );
  });

  test("送信の失敗の文言を出す", () => {
    scene(
      { update, view },
      given(pageOf("SignIn")),
      type(label("メールアドレス"), "user@example.com"),
      submit(role("form")),
      Command.resolve(
        SendMagicLink,
        Message.FailedSendMagicLink({ visit: 1, message: "Magic Link の送信に失敗しました" }),
      ),
      expect(text("Magic Link の送信に失敗しました")).toExist(),
      expect(role("button", { name: "Magic Link を送信" })).toBeEnabled(),
    );
  });

  test("GitHub での認証の間は Magic Link を止め、失敗すると文言を出す", () => {
    scene(
      { update, view },
      given(pageOf("SignIn")),
      click(role("button", { name: "GitHub でログイン" })),
      expect(role("button", { name: "Magic Link を送信" })).toBeDisabled(),
      expect(role("button", { name: "GitHub でログイン" })).toBeDisabled(),
      Command.resolve(
        StartGitHubSignIn,
        Message.FailedStartGitHubSignIn({ visit: 1, message: "GitHub ログインに失敗しました" }),
      ),
      expect(text("GitHub ログインに失敗しました")).toExist(),
      expect(role("button", { name: "GitHub でログイン" })).toBeEnabled(),
    );
  });

  test("招待の token があると GitHub のボタンを出さない", () => {
    scene(
      { update, view },
      given(
        pageOf("SignIn", {
          type: "AcceptingInvitation",
          target: TARGET,
          invitation_token: "token-1",
        }),
      ),
      expect(role("button", { name: "GitHub でログイン" })).toBeAbsent(),
      expect(
        text("招待を受諾するには、招待されたメールアドレスで Magic Link をご利用ください。"),
      ).toExist(),
    );
  });
});

describe("再認証の入口", () => {
  test("もう一度ログインする見出しと説明、ログインの手段、元の画面へ戻る link を出す", () => {
    scene(
      { update, view },
      given(pageOf("Reauthenticate")),
      expect(text("taimei-auth にもう一度ログイン")).toExist(),
      expect(text("本人確認のため、もう一度ログインしてください")).toExist(),
      expect(label("メールアドレス")).toExist(),
      expect(label("お名前")).toBeAbsent(),
      expect(role("button", { name: "Magic Link を送信" })).toBeEnabled(),
      expect(role("button", { name: "GitHub でログイン" })).toBeEnabled(),
      expect(role("link", { name: "元の画面へ戻る" })).toHaveAttr("href", "/other"),
      expect(role("link", { name: "新規登録" })).toBeAbsent(),
    );
  });
});

describe("必須の欄", () => {
  test("ログインで、メールアドレスが空のまま送信のボタンを押すと、「メールアドレスを入力してください。」が出て、入力欄が aria-invalid になる", () => {
    scene(
      { update, view },
      given(pageOf("SignIn")),
      click(role("button", { name: "Magic Link を送信" })),
      expect(text("メールアドレスを入力してください。")).toExist(),
      expect(label("メールアドレス")).toHaveAttr("aria-invalid", "true"),
      Command.resolve(FocusMagicLinkField, Message.CompletedFocusField()),
    );
  });

  test("ログインで、空白だけのメールアドレスで送信すると、空と同じ誤りを示す", () => {
    scene(
      { update, view },
      given(pageOf("SignIn")),
      type(label("メールアドレス"), "   "),
      click(role("button", { name: "Magic Link を送信" })),
      expect(text("メールアドレスを入力してください。")).toExist(),
      expect(label("メールアドレス")).toHaveAttr("aria-invalid", "true"),
      Command.resolve(FocusMagicLinkField, Message.CompletedFocusField()),
    );
  });

  test("触る前の入力欄は aria-invalid が false である", () => {
    scene(
      { update, view },
      given(pageOf("SignIn")),
      expect(label("メールアドレス")).toHaveAttr("aria-invalid", "false"),
    );
    scene(
      { update, view },
      given(pageOf("SignUp")),
      expect(label("お名前")).toHaveAttr("aria-invalid", "false"),
      expect(label("メールアドレス")).toHaveAttr("aria-invalid", "false"),
    );
  });

  test("必須の欄は label の隣に印を持ち、form は印が必須を表すことを説明する", () => {
    scene(
      { update, view },
      given(pageOf("SignIn")),
      expect(text("*")).toExist(),
      expect(text("* は必須の項目です。")).toExist(),
    );
  });
});

describe("新規登録画面", () => {
  test("お名前の欄を出し、お名前が空のまま送ると、お名前の欄に誤りを示す", () => {
    scene(
      { update, view },
      given(pageOf("SignUp")),
      expect(text("taimei-auth に登録")).toExist(),
      type(label("メールアドレス"), "user@example.com"),
      click(role("button", { name: "Magic Link で登録" })),
      expect(text("お名前を入力してください。")).toExist(),
      expect(label("お名前")).toHaveAttr("aria-invalid", "true"),
      expect(label("メールアドレス")).toHaveAttr("aria-invalid", "false"),
      Command.resolve(FocusMagicLinkField, Message.CompletedFocusField()),
      expect(role("link", { name: "ログイン" })).toHaveAttr("href", "/other"),
    );
  });

  test("GitHub で登録を押すと GitHub の認証を始める", () => {
    scene(
      { update, view },
      given(pageOf("SignUp")),
      click(role("button", { name: "GitHub で登録" })),
      Command.expectExact(StartGitHubSignIn),
      Command.resolve(StartGitHubSignIn, Message.SucceededStartGitHubSignIn()),
      expect(role("button", { name: "GitHub で登録" })).toBeDisabled(),
    );
  });
});

const withPasskeyEntry = () =>
  update(pageOf("SignIn"), Message.CompletedLoadPasskeyEntry({ visit: 1, isShown: true })).model;

describe("パスキーでログイン", () => {
  test("入口を出さない答えの前は、「パスキーでログイン」を出さない", () => {
    scene(
      { update, view },
      given(pageOf("SignIn")),
      expect(role("button", { name: "パスキーでログイン" })).toBeAbsent(),
    );
  });

  test("ログインの間はほかの経路を止め、失敗すると理由を区別しない文言を alert に出して、また押せる", () => {
    scene(
      { update, view },
      given(withPasskeyEntry()),
      click(role("button", { name: "パスキーでログイン" })),
      expect(role("button", { name: "パスキーでログイン" })).toBeDisabled(),
      expect(role("button", { name: "Magic Link を送信" })).toBeDisabled(),
      expect(role("button", { name: "GitHub でログイン" })).toBeDisabled(),
      Command.resolve(
        SignInWithPasskey,
        Message.CompletedSignInWithPasskey({
          visit: 1,
          result: PasskeySignIn.Failed({ failure: "Unexpected" }),
        }),
      ),
      expect(role("alert")).toHaveText(PASSKEY_SIGN_IN_FAILURE_TEXTS.Unexpected),
      expect(role("button", { name: "パスキーでログイン" })).toBeEnabled(),
      expect(role("button", { name: "Magic Link を送信" })).toBeEnabled(),
    );
  });

  test("取り消すと alert を出さずに、また押せる", () => {
    scene(
      { update, view },
      given(withPasskeyEntry()),
      click(role("button", { name: "パスキーでログイン" })),
      Command.resolve(
        SignInWithPasskey,
        Message.CompletedSignInWithPasskey({ visit: 1, result: PasskeySignIn.Cancelled() }),
      ),
      expect(role("alert")).toBeAbsent(),
      expect(role("button", { name: "パスキーでログイン" })).toBeEnabled(),
    );
  });
});

const readyPage = () => ({ ...withPasskeyEntry(), email: "user@example.com" });

const MAGIC_LINK_FAILED = "Magic Link の送信に失敗しました";
const GITHUB_FAILED = "GitHub ログインに失敗しました";

const BUTTON_NAMES = {
  magicLink: "Magic Link を送信",
  gitHub: "GitHub でログイン",
  passkey: "パスキーでログイン",
} as const;

const ROUTE_LABELS = { magicLink: "Magic Link", gitHub: "GitHub", passkey: "パスキー" } as const;

type RouteKey = keyof typeof BUTTON_NAMES;

const ROUTE_KEYS = ["magicLink", "gitHub", "passkey"] as const satisfies ReadonlyArray<RouteKey>;

const startOf = {
  magicLink: submit(role("form")),
  gitHub: click(role("button", { name: BUTTON_NAMES.gitHub })),
  passkey: click(role("button", { name: BUTTON_NAMES.passkey })),
};

const failureOf = {
  magicLink: Command.resolve(
    SendMagicLink,
    Message.FailedSendMagicLink({ visit: 1, message: MAGIC_LINK_FAILED }),
  ),
  gitHub: Command.resolve(
    StartGitHubSignIn,
    Message.FailedStartGitHubSignIn({ visit: 1, message: GITHUB_FAILED }),
  ),
  passkey: Command.resolve(
    SignInWithPasskey,
    Message.CompletedSignInWithPasskey({
      visit: 1,
      result: PasskeySignIn.Failed({ failure: "Unexpected" }),
    }),
  ),
};

const FAILED_MESSAGE_OF = {
  magicLink: MAGIC_LINK_FAILED,
  gitHub: GITHUB_FAILED,
  passkey: PASSKEY_SIGN_IN_FAILURE_TEXTS.Unexpected,
} as const;

const spinnerOn = (route: RouteKey) =>
  inside(
    role("button", { name: BUTTON_NAMES[route] }),
    expect(selector("svg.animate-spin")).toExist(),
  );

const noSpinnerOn = (route: RouteKey) =>
  inside(
    role("button", { name: BUTTON_NAMES[route] }),
    expect(selector("svg.animate-spin")).toBeAbsent(),
  );

describe("送信中の表示", () => {
  for (const route of ROUTE_KEYS) {
    test(`${ROUTE_LABELS[route]} の送信中は、そのボタンだけが送信中の表示になり、ほかの 2 つのボタンと入力欄が止まる`, () => {
      const others = ROUTE_KEYS.filter((other) => other !== route);
      scene(
        { update, view },
        given(readyPage()),
        startOf[route],
        spinnerOn(route),
        expect(role("button", { name: BUTTON_NAMES[route] })).toBeDisabled(),
        ...others.flatMap((other) => [
          noSpinnerOn(other),
          expect(role("button", { name: BUTTON_NAMES[other] })).toBeDisabled(),
        ]),
        expect(label("メールアドレス")).toBeDisabled(),
        failureOf[route],
      );
    });
  }

  test("どの経路も動いていない間は、3 つのボタンも入力欄も押せる", () => {
    scene(
      { update, view },
      given(readyPage()),
      ...ROUTE_KEYS.flatMap((route) => [
        noSpinnerOn(route),
        expect(role("button", { name: BUTTON_NAMES[route] })).toBeEnabled(),
      ]),
      expect(label("メールアドレス")).toBeEnabled(),
    );
  });

  test("Magic Link を送り終えたら、入力欄と GitHub とパスキーのボタンを出さず、送信済みの文を出す", () => {
    scene(
      { update, view },
      given(readyPage()),
      startOf.magicLink,
      Command.resolve(SendMagicLink, Message.SucceededSendMagicLink({ visit: 1 })),
      expect(text("user@example.com")).toExist(),
      expect(label("メールアドレス")).toBeAbsent(),
      expect(role("button", { name: BUTTON_NAMES.magicLink })).toBeAbsent(),
      expect(role("button", { name: BUTTON_NAMES.gitHub })).toBeAbsent(),
      expect(role("button", { name: BUTTON_NAMES.passkey })).toBeAbsent(),
    );
  });
});

describe("失敗の文言", () => {
  for (const route of ROUTE_KEYS) {
    test(`${ROUTE_LABELS[route]} が失敗すると、その経路の文言だけを alert に 1 つ出し、3 つのボタンはまた押せる`, () => {
      const otherMessages = ROUTE_KEYS.filter((other) => other !== route).map(
        (other) => FAILED_MESSAGE_OF[other],
      );
      scene(
        { update, view },
        given(readyPage()),
        startOf[route],
        failureOf[route],
        expectAll(all.role("alert")).toHaveCount(1),
        expect(role("alert")).toHaveText(FAILED_MESSAGE_OF[route]),
        ...otherMessages.map((otherMessage) => expect(text(otherMessage)).toBeAbsent()),
        ...ROUTE_KEYS.map((other) =>
          expect(role("button", { name: BUTTON_NAMES[other] })).toBeEnabled(),
        ),
      );
    });

    test(`${ROUTE_LABELS[route]} の失敗の後に、どの経路を始めても、前の文言は消え、次の経路が失敗するとその文言だけが出る`, () => {
      for (const next of ROUTE_KEYS) {
        scene(
          { update, view },
          given(readyPage()),
          startOf[route],
          failureOf[route],
          startOf[next],
          expect(role("alert")).toBeAbsent(),
          failureOf[next],
          expectAll(all.role("alert")).toHaveCount(1),
          expect(role("alert")).toHaveText(FAILED_MESSAGE_OF[next]),
        );
      }
    });

    test(`${ROUTE_LABELS[route]} の失敗の後に、メールアドレスが空の Magic Link の送信が検証で止まっても、前の文言は残る`, () => {
      scene(
        { update, view },
        given(readyPage()),
        startOf[route],
        failureOf[route],
        type(label("メールアドレス"), ""),
        submit(role("form")),
        Command.resolve(FocusMagicLinkField, Message.CompletedFocusField()),
        expect(text("メールアドレスを入力してください。")).toExist(),
        expect(role("alert")).toHaveText(FAILED_MESSAGE_OF[route]),
      );
    });
  }
});

describe("パスキーの入口の出し方", () => {
  test("入口を出す答えが来ると、「パスキーでログイン」が出て押せる。偽の答えでは出ない", () => {
    scene(
      { update, view },
      given(pageOf("SignIn")),
      expect(role("button", { name: BUTTON_NAMES.passkey })).toBeAbsent(),
    );
    scene(
      { update, view },
      given(
        update(pageOf("SignIn"), Message.CompletedLoadPasskeyEntry({ visit: 1, isShown: false }))
          .model,
      ),
      expect(role("button", { name: BUTTON_NAMES.passkey })).toBeAbsent(),
    );
    scene(
      { update, view },
      given(withPasskeyEntry()),
      expect(role("button", { name: BUTTON_NAMES.passkey })).toBeEnabled(),
    );
  });
});
