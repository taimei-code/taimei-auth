import { describe, expect, test } from "bun:test";
import { Layer } from "effect";
import { membershipRepoLayer, signedIn } from "../../membership/__tests__/test-layers";
import { spaEndpointTable } from "../../spa-contract-table";
import { JSON_HEADERS } from "../client-facing-error";
import { buildAppWith, SAMPLE_PAYLOADS, SESSION_COOKIE_HEADER } from "./helpers";

const companyScoped = spaEndpointTable().filter(({ path }) => path.includes(":companyId"));

describe("事業所を指す SPA の endpoint は、所属の無い利用者に 403 を返す", () => {
  test.each(companyScoped.map(({ method, path }) => [`${method} ${path}`, method, path] as const))(
    "%s は所属の無い利用者に 403 Forbidden を返す",
    async (key, method, path) => {
      const app = buildAppWith(Layer.mergeAll(signedIn("u_outsider"), membershipRepoLayer([])));
      const payload = SAMPLE_PAYLOADS[key];
      const res = await app.request(
        path.replace(":companyId", "co_none").replace(/:[A-Za-z]+/g, "x_1"),
        {
          method,
          headers: { ...JSON_HEADERS, ...SESSION_COOKIE_HEADER },
          ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
        },
      );
      expect([res.status, await res.json<unknown>()]).toEqual([403, { _tag: "Forbidden" }]);
    },
  );
});
