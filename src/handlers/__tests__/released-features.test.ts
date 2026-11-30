import { describe, expect, test } from "bun:test";
import { signedIn, signedOut } from "../../membership/__tests__/test-layers";
import { FEATURE_FLAG_REGISTRY } from "../../feature-flag-registry";
import { JSON_HEADERS } from "../client-facing-error";
import { buildAppWith, freshSessionCookie } from "./helpers";

const RELEASED_FEATURES_PATH = "/api/released-features";

const REGISTERED_FLAGS = Object.keys(FEATURE_FLAG_REGISTRY).sort();

const shapeOf = async (res: Response) => {
  const text = await res.text();
  const body: unknown = res.ok ? JSON.parse(text) : text;
  return typeof body === "object" && body !== null
    ? {
        status: res.status,
        flags: Object.keys(body).sort(),
        everyValueIsBoolean: Object.values(body).every((released) => typeof released === "boolean"),
      }
    : { status: res.status, body };
};

describe("公開中の機能の API の応答", () => {
  test("ログインしていない要求には 200 を返し、registry に登録したどの flag の真偽も含み、ほかの値を含まない", async () => {
    const app = buildAppWith(signedOut());

    const res = await app.request(RELEASED_FEATURES_PATH, { headers: JSON_HEADERS });

    expect(await shapeOf(res)).toEqual({
      status: 200,
      flags: REGISTERED_FLAGS,
      everyValueIsBoolean: true,
    });
  });

  test("ログインした要求には 200 を返し、registry に登録したどの flag の真偽も含み、ほかの値を含まない", async () => {
    const app = buildAppWith(signedIn());

    const res = await app.request(RELEASED_FEATURES_PATH, {
      headers: { ...JSON_HEADERS, ...freshSessionCookie() },
    });

    expect(await shapeOf(res)).toEqual({
      status: 200,
      flags: REGISTERED_FLAGS,
      everyValueIsBoolean: true,
    });
  });
});
