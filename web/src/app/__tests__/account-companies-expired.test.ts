import { expect } from "bun:test";

import { it } from "../../shared/__tests__/screen";
import { COMPANIES, openAccountApp, SESSION } from "./account-app";

it("画面を開いた後に session が切れていたら、所属事業所へ移った時に、共通ログイン画面へ移る", function* () {
  const app = yield* openAccountApp("/account/sessions");
  app.api.on(SESSION, () => Response.json(null));

  yield* app.visit(COMPANIES);

  expect(app.left).toEqual([{ _tag: "LeaveToSignIn" }]);
});
