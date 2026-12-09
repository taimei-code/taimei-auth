import { describe, expect, test } from "bun:test";
import { CONSUMER_API_PATH } from "@taimei-code/auth-client/consumer-api";
import { consumerApiOverHttp } from "../consumer-api-over-http";

describe("本番以外の入口は、consumer の API 契約を HTTP で受ける", () => {
  test("Cookie の無い session の要求に、契約の NotSignedIn (401) で応える", async () => {
    const response = await consumerApiOverHttp().request(`${CONSUMER_API_PATH}/session`);

    expect({ status: response.status, body: await response.json() }).toEqual({
      status: 401,
      body: { _tag: "NotSignedIn" },
    });
  });
});
