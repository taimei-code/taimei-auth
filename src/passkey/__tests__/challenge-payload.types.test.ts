import { expect, test } from "bun:test";
import { authentication, registration } from "../webauthn";

const entrustingValidPairs = () => [
  registration.entrust("challenge", { userId: "user" }),
  authentication.entrust("challenge", { redirectUrl: "/account" }),
  authentication.entrust("challenge", { redirectUrl: undefined }),
];

const entrustingMismatchedPairs = () => [
  // @ts-expect-error
  registration.entrust("challenge", { redirectUrl: "/account" }),
  // @ts-expect-error
  authentication.entrust("challenge", { userId: "user" }),
];

test("登録の儀式に遷移先を預けるコードと、ログインの儀式に user の id を預けるコードは、型検査で落ちる (typecheck で検査する)", () => {
  expect(entrustingValidPairs).toBeInstanceOf(Function);
  expect(entrustingMismatchedPairs).toBeInstanceOf(Function);
});
