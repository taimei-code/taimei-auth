import { describe, test } from "bun:test";
import { Effect } from "effect";
import { HtmlCommand } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import type { SignInPurpose } from "@core/sign-in-params";

import { ENABLED } from "../../shared/__tests__/enabled";
import { PASSKEY_SIGN_IN_FAILURE_TEXTS, PasskeySignIn } from "../../passkey/passkey-sign-in";
import { runScoped } from "../../shared/__tests__/effect-ui-runners";
import { routeHref } from "../../shared/route-href";
import {
  LoadPasskeyEntry,
  OtherPageLink,
  SendMagicLink,
  SignInOrSignUpPageMessage,
  SignInOrSignUpPageNoDeps,
  SignInWithPasskey,
  type SignKind,
  StartGitHubSignIn,
} from "../pages/SignInOrSignUp";

const TARGET = {
  service_name: "accounts",
  redirect_url: "https://auth.taimei-code.com/account",
} as const;
const ORDINARY: SignInPurpose = { type: "Ordinary", target: TARGET };

const offersPasskey = (kind: SignKind, purpose: SignInPurpose) =>
  kind !== "SignUp" && purpose.type === "Ordinary";

const pageOf = (
  kind: SignKind,
  purpose: SignInPurpose = ORDINARY,
  passkeyIsShown = false,
  otherPageLink: OtherPageLink = OtherPageLink.InApp({ href: routeHref({ href: () => "/other" }) }),
) =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(SignInOrSignUpPageNoDeps, {
      kind,
      purpose,
      origin: "https://auth.taimei-code.com",
      canaryTokenId: undefined,
      otherPageLink,
    });
    return offersPasskey(kind, purpose)
      ? s.resolve(
          LoadPasskeyEntry,
          SignInOrSignUpPageMessage.CompletedLoadPasskeyEntry({ isShown: passkeyIsShown }),
        )
      : s;
  });

const email = HtmlLocator.label("メールアドレス");
const name = HtmlLocator.label("お名前");
const form = HtmlLocator.role("form");
const alert = HtmlLocator.role("alert");
const button = (buttonName: string) => HtmlLocator.role("button", { name: buttonName });
const link = (linkName: string) => HtmlLocator.role("link", { name: linkName });

const BLOCKED = { "aria-disabled": "true" } as const;
const AVAILABLE = { "aria-disabled": false } as const;

describe("ログイン画面", () => {
  test("見出し、入力欄、2 つのボタン、新規登録への link を出す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* pageOf("SignIn");
        s.expect(Locator.text("taimei-auth にログイン"))
          .toExist()
          .expect(email)
          .toExist()
          .expect(name)
          .toBeAbsent()
          .expect(button("Magic Link を送信"))
          .toHaveAttributes(AVAILABLE)
          .expect(button("GitHub でログイン"))
          .toHaveAttributes(AVAILABLE)
          .expect(link("新規登録"))
          .toHaveAttribute("href", "/other");
      }),
    );
  });

  test("送信中は入力とボタンを止め、成功で送信済みの文を出す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* pageOf("SignIn");
        s.type(email, "user@example.com")
          .submit(form)
          .expect(email)
          .toBeDisabled()
          .expect(button("Magic Link を送信"))
          .toHaveAttributes(BLOCKED)
          .expect(button("GitHub でログイン"))
          .toHaveAttributes(BLOCKED)
          .resolve(SendMagicLink, SignInOrSignUpPageMessage.SucceededSendMagicLink())
          .expect(Locator.text("user@example.com"))
          .toExist()
          .expect(email)
          .toBeAbsent();
      }),
    );
  });

  test("送信の失敗の文言を出す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* pageOf("SignIn");
        s.type(email, "user@example.com")
          .submit(form)
          .resolve(
            SendMagicLink,
            SignInOrSignUpPageMessage.FailedSendMagicLink({
              message: "Magic Link の送信に失敗しました",
            }),
          )
          .expect(Locator.text("Magic Link の送信に失敗しました"))
          .toExist()
          .expect(button("Magic Link を送信"))
          .toHaveAttributes(AVAILABLE);
      }),
    );
  });

  test("GitHub での認証の間は Magic Link を止め、失敗すると文言を出す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* pageOf("SignIn");
        s.click(button("GitHub でログイン"))
          .expect(button("Magic Link を送信"))
          .toHaveAttributes(BLOCKED)
          .expect(button("GitHub でログイン"))
          .toHaveAttributes(BLOCKED)
          .resolve(
            StartGitHubSignIn,
            SignInOrSignUpPageMessage.FailedStartGitHubSignIn({
              message: "GitHub ログインに失敗しました",
            }),
          )
          .expect(Locator.text("GitHub ログインに失敗しました"))
          .toExist()
          .expect(button("GitHub でログイン"))
          .toHaveAttributes(AVAILABLE);
      }),
    );
  });

  test("招待の token があると GitHub のボタンを出さない", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* pageOf("SignIn", {
          type: "AcceptingInvitation",
          target: TARGET,
          invitation_token: "token-1",
        });
        s.expect(button("GitHub でログイン"))
          .toBeAbsent()
          .expect(
            Locator.text(
              "招待を受諾するには、招待されたメールアドレスで Magic Link をご利用ください。",
            ),
          )
          .toExist();
      }),
    );
  });
});

describe("再認証の入口", () => {
  test("もう一度ログインする見出しと説明、ログインの手段、元の画面へ戻る link を出す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* pageOf(
          "Reauthenticate",
          ORDINARY,
          false,
          OtherPageLink.External({ href: "/other" }),
        );
        s.expect(Locator.text("taimei-auth にもう一度ログイン"))
          .toExist()
          .expect(Locator.text("本人確認のため、もう一度ログインしてください"))
          .toExist()
          .expect(email)
          .toExist()
          .expect(name)
          .toBeAbsent()
          .expect(button("Magic Link を送信"))
          .toHaveAttributes(AVAILABLE)
          .expect(button("GitHub でログイン"))
          .toHaveAttributes(AVAILABLE)
          .expect(link("元の画面へ戻る"))
          .toHaveAttributes({ href: "/other", rel: "external" })
          .expect(link("新規登録"))
          .toBeAbsent();
      }),
    );
  });
});

describe("必須の欄", () => {
  test("ログインで、メールアドレスが空のまま送信のボタンを押すと、「メールアドレスを入力してください。」が出て、入力欄が aria-invalid になる", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* pageOf("SignIn");
        s.click(button("Magic Link を送信"))
          .resolve(HtmlCommand.Focus, { found: true })
          .expect(Locator.text("メールアドレスを入力してください。"))
          .toExist()
          .expect(email)
          .toHaveAttribute("aria-invalid", "true");
      }),
    );
  });

  test("ログインで、空白だけのメールアドレスで送信すると、空と同じ誤りを示す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* pageOf("SignIn");
        s.type(email, "   ")
          .click(button("Magic Link を送信"))
          .resolve(HtmlCommand.Focus, { found: true })
          .expect(Locator.text("メールアドレスを入力してください。"))
          .toExist()
          .expect(email)
          .toHaveAttribute("aria-invalid", "true");
      }),
    );
  });

  test("触る前の入力欄は aria-invalid が false である", async () => {
    await runScoped(
      Effect.gen(function* () {
        (yield* pageOf("SignIn")).expect(email).toHaveAttribute("aria-invalid", "false");
        (yield* pageOf("SignUp"))
          .expect(name)
          .toHaveAttribute("aria-invalid", "false")
          .expect(email)
          .toHaveAttribute("aria-invalid", "false");
      }),
    );
  });

  test("必須の欄は label の隣に印を持ち、form は印が必須を表すことを説明する", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* pageOf("SignIn");
        s.expect(Locator.text("*", { exact: true }))
          .toExist()
          .expect(Locator.text("* は必須の項目です。"))
          .toExist();
      }),
    );
  });
});

describe("新規登録画面", () => {
  test("お名前の欄を出し、お名前が空のまま送ると、お名前の欄に誤りを示す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* pageOf("SignUp");
        s.expect(Locator.text("taimei-auth に登録"))
          .toExist()
          .type(email, "user@example.com")
          .click(button("Magic Link で登録"))
          .resolve(HtmlCommand.Focus, { found: true })
          .expect(Locator.text("お名前を入力してください。"))
          .toExist()
          .expect(name)
          .toHaveAttribute("aria-invalid", "true")
          .expect(email)
          .toHaveAttribute("aria-invalid", "false")
          .expect(link("ログイン"))
          .toHaveAttribute("href", "/other");
      }),
    );
  });

  test("GitHub で登録を押すと GitHub の認証を始める", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* pageOf("SignUp");
        s.click(button("GitHub で登録"))
          .expectExact(StartGitHubSignIn)
          .resolve(StartGitHubSignIn, SignInOrSignUpPageMessage.SucceededStartGitHubSignIn())
          .expect(button("GitHub で登録"))
          .toHaveAttributes(BLOCKED);
      }),
    );
  });
});

describe("パスキーでログイン", () => {
  test("入口を出さない答えの前は、「パスキーでログイン」を出さない", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(SignInOrSignUpPageNoDeps, {
          kind: "SignIn",
          purpose: ORDINARY,
          origin: "https://auth.taimei-code.com",
          canaryTokenId: undefined,
          otherPageLink: OtherPageLink.InApp({ href: routeHref({ href: () => "/other" }) }),
        });
        s.expect(button("パスキーでログイン"))
          .toBeAbsent()
          .resolve(
            LoadPasskeyEntry,
            SignInOrSignUpPageMessage.CompletedLoadPasskeyEntry({ isShown: false }),
          );
      }),
    );
  });

  test("ログインの間はほかの経路を止め、失敗すると理由を区別しない文言を alert に出して、また押せる", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* pageOf("SignIn", ORDINARY, true);
        s.click(button("パスキーでログイン"))
          .expect(button("パスキーでログイン"))
          .toHaveAttributes(BLOCKED)
          .expect(button("Magic Link を送信"))
          .toHaveAttributes(BLOCKED)
          .expect(button("GitHub でログイン"))
          .toHaveAttributes(BLOCKED)
          .resolve(
            SignInWithPasskey,
            SignInOrSignUpPageMessage.CompletedSignInWithPasskey({
              result: PasskeySignIn.Failed({ failure: "Unexpected" }),
            }),
          )
          .expect(alert)
          .toHaveText(PASSKEY_SIGN_IN_FAILURE_TEXTS.Unexpected)
          .expect(button("パスキーでログイン"))
          .toHaveAttributes(AVAILABLE)
          .expect(button("Magic Link を送信"))
          .toHaveAttributes(AVAILABLE);
      }),
    );
  });

  test("取り消すと alert を出さずに、また押せる", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* pageOf("SignIn", ORDINARY, true);
        s.click(button("パスキーでログイン"))
          .resolve(
            SignInWithPasskey,
            SignInOrSignUpPageMessage.CompletedSignInWithPasskey({
              result: PasskeySignIn.Cancelled(),
            }),
          )
          .expect(alert)
          .toBeAbsent()
          .expect(button("パスキーでログイン"))
          .toHaveAttributes(AVAILABLE);
      }),
    );
  });
});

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

type PageScene = Effect.Success<ReturnType<typeof readyPage>>;

const readyPage = () =>
  Effect.gen(function* () {
    const s = yield* pageOf("SignIn", ORDINARY, true);
    return s.type(email, "user@example.com");
  });

const start = (s: PageScene, route: RouteKey) =>
  route === "magicLink" ? s.submit(form) : s.click(button(BUTTON_NAMES[route]));

const fail = (s: PageScene, route: RouteKey) => {
  switch (route) {
    case "magicLink":
      return s.resolve(
        SendMagicLink,
        SignInOrSignUpPageMessage.FailedSendMagicLink({ message: MAGIC_LINK_FAILED }),
      );
    case "gitHub":
      return s.resolve(
        StartGitHubSignIn,
        SignInOrSignUpPageMessage.FailedStartGitHubSignIn({ message: GITHUB_FAILED }),
      );
    case "passkey":
      return s.resolve(
        SignInWithPasskey,
        SignInOrSignUpPageMessage.CompletedSignInWithPasskey({
          result: PasskeySignIn.Failed({ failure: "Unexpected" }),
        }),
      );
  }
};

const FAILED_MESSAGE_OF = {
  magicLink: MAGIC_LINK_FAILED,
  gitHub: GITHUB_FAILED,
  passkey: PASSKEY_SIGN_IN_FAILURE_TEXTS.Unexpected,
} as const;

const spinner = Locator.className("animate-spin");

const spinnerOn = (route: RouteKey) => Locator.inside(button(BUTTON_NAMES[route]), spinner);

describe("送信中の表示", () => {
  for (const route of ROUTE_KEYS) {
    test(`${ROUTE_LABELS[route]} の送信中は、そのボタンだけが送信中の表示になり、ほかの 2 つのボタンと入力欄が止まる`, async () => {
      await runScoped(
        Effect.gen(function* () {
          const s = start(yield* readyPage(), route);
          s.expect(spinnerOn(route))
            .toExist()
            .expect(button(BUTTON_NAMES[route]))
            .toHaveAttributes(BLOCKED)
            .expect(email)
            .toBeDisabled();
          for (const other of ROUTE_KEYS.filter((candidate) => candidate !== route)) {
            s.expect(spinnerOn(other))
              .toBeAbsent()
              .expect(button(BUTTON_NAMES[other]))
              .toHaveAttributes(BLOCKED);
          }
          fail(s, route);
        }),
      );
    });
  }

  test("どの経路も動いていない間は、3 つのボタンも入力欄も押せる", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* readyPage();
        for (const route of ROUTE_KEYS) {
          s.expect(spinnerOn(route))
            .toBeAbsent()
            .expect(button(BUTTON_NAMES[route]))
            .toHaveAttributes(AVAILABLE);
        }
        s.expect(email).toHaveAttributes(ENABLED);
      }),
    );
  });

  test("Magic Link を送り終えたら、入力欄と GitHub とパスキーのボタンを出さず、送信済みの文を出す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = start(yield* readyPage(), "magicLink");
        s.resolve(SendMagicLink, SignInOrSignUpPageMessage.SucceededSendMagicLink())
          .expect(Locator.text("user@example.com"))
          .toExist()
          .expect(email)
          .toBeAbsent()
          .expect(button(BUTTON_NAMES.magicLink))
          .toBeAbsent()
          .expect(button(BUTTON_NAMES.gitHub))
          .toBeAbsent()
          .expect(button(BUTTON_NAMES.passkey))
          .toBeAbsent();
      }),
    );
  });
});

describe("失敗の文言", () => {
  for (const route of ROUTE_KEYS) {
    test(`${ROUTE_LABELS[route]} が失敗すると、その経路の文言だけを alert に 1 つ出し、3 つのボタンはまた押せる`, async () => {
      await runScoped(
        Effect.gen(function* () {
          const s = fail(start(yield* readyPage(), route), route);
          s.expect(alert).toHaveText(FAILED_MESSAGE_OF[route]);
          for (const other of ROUTE_KEYS.filter((candidate) => candidate !== route)) {
            s.expect(Locator.text(FAILED_MESSAGE_OF[other])).toBeAbsent();
          }
          for (const each of ROUTE_KEYS) {
            s.expect(button(BUTTON_NAMES[each])).toHaveAttributes(AVAILABLE);
          }
          s.expect(alert).toHaveCount(1);
        }),
      );
    });

    test(`${ROUTE_LABELS[route]} の失敗の後に、どの経路を始めても、前の文言は消え、次の経路が失敗するとその文言だけが出る`, async () => {
      for (const next of ROUTE_KEYS) {
        await runScoped(
          Effect.gen(function* () {
            const s = start(fail(start(yield* readyPage(), route), route), next);
            s.expect(alert).toBeAbsent();
            fail(s, next)
              .expect(alert)
              .toHaveCount(1)
              .expect(alert)
              .toHaveText(FAILED_MESSAGE_OF[next]);
          }),
        );
      }
    });

    test(`${ROUTE_LABELS[route]} の失敗の後に、メールアドレスが空の Magic Link の送信が検証で止まっても、前の文言は残る`, async () => {
      await runScoped(
        Effect.gen(function* () {
          const s = fail(start(yield* readyPage(), route), route);
          s.type(email, "")
            .submit(form)
            .resolve(HtmlCommand.Focus, { found: true })
            .expect(Locator.text("メールアドレスを入力してください。"))
            .toExist()
            .expect(alert)
            .toHaveText(FAILED_MESSAGE_OF[route]);
        }),
      );
    });
  }
});

describe("パスキーの入口の出し方", () => {
  test("入口を出す答えが来ると、「パスキーでログイン」が出て押せる。偽の答えでは出ない", async () => {
    await runScoped(
      Effect.gen(function* () {
        (yield* pageOf("SignIn", ORDINARY, false))
          .expect(button(BUTTON_NAMES.passkey))
          .toBeAbsent();
        (yield* pageOf("SignIn", ORDINARY, true))
          .expect(button(BUTTON_NAMES.passkey))
          .toHaveAttributes(AVAILABLE);
      }),
    );
  });
});
