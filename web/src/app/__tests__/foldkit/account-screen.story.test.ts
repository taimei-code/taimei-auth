import { describe, expect, test } from "bun:test";
import { Effect, Option } from "effect";
import { fromString } from "foldkit/url";

import { replyingSpaHttpClient } from "../../../shared/__tests__/replying-spa-http-client";
import * as Sessions from "../../../account/pages/foldkit/Sessions";
import * as Members from "../../../membership/pages/foldkit/Members";
import { init, LoadCompanyState, Message, type Model, update } from "../../account/foldkit/main";

const ORIGIN = "https://auth.taimei-code.com";

const wire = replyingSpaHttpClient();

const urlOf = (href: string) =>
  Option.getOrThrowWith(fromString(href), () => new Error(`URL として読めない: ${href}`));

const WIRE_COMPANY = {
  id: "membership-a",
  company_id: "company-a",
  company_name: "事業所A",
  company_org_code: "CORPORATE",
  role: "OWNER",
  joined_at: "2026-01-01T00:00:00.000Z",
};

const loadedMessage = () => {
  wire.answerWith(200, {
    current_company_id: WIRE_COMPANY.company_id,
    memberships: [WIRE_COMPANY],
  });
  return Effect.runPromise(LoadCompanyState().effect.pipe(Effect.provide(wire.layer)));
};

const movedTo = (current: Model, path: string) =>
  update(current, Message.ChangedUrl({ url: urlOf(`${ORIGIN}${path}`) }));

const readyAt = async (path: string): Promise<Model> =>
  update(init(urlOf(`${ORIGIN}${path}`)).model, await loadedMessage()).model;

describe("アカウント管理画面の URL の替わり方", () => {
  test("読み込み中に URL が替わると、読み込みが済んだ時に新しい URL の画面を開く", async () => {
    const { model: loading } = movedTo(init(urlOf(`${ORIGIN}/account`)).model, "/account/sessions");
    const loaded = update(loading, await loadedMessage());
    expect(loaded.commands).toMatchObject([{ name: Sessions.LoadSessions.name }]);
  });

  test("メンバーの画面は、戻り先の query だけが違う URL へ移ると一覧を読み直し、同じ URL へは読み直さない", async () => {
    const withRedirect =
      "/account/members?service_name=taimei&redirect_url=https%3A%2F%2Fexample.com%2Fx";
    const members = await readyAt(withRedirect);
    expect(movedTo(members, withRedirect).commands ?? []).toEqual([]);
    expect(movedTo(members, "/account/members").commands).toContainEqual(
      expect.objectContaining({ name: Members.LoadMembers.name }),
    );
  });

  test("準備ができた後に別の画面へ移ると、訪問の番号を進めて新しい画面の読み込みを始める", async () => {
    const profile = await readyAt("/account");
    const moved = movedTo(profile, "/account/sessions");
    expect(moved.model.pageVisit).toBe(profile.pageVisit + 1);
    expect(moved.commands).toMatchObject([{ name: Sessions.LoadSessions.name }]);
  });
});
