import { expect, test } from "bun:test";
import { resolveCrossSubDomainCookies } from "../cookie-domain";

test.each([
  [undefined, false, "taimei-code.com"],
  ["", false, "taimei-code.com"],
  ["localhost", false, "localhost"],
  ["taimei-code.local", true, "taimei-code.local"],
  ["taimei-code.com", true, "taimei-code.com"],
])(
  "AUTH_COOKIE_DOMAIN=%p なら、subdomain をまたぐ cookie は %p で domain は %s",
  (input, enabled, domain) => {
    expect(resolveCrossSubDomainCookies(input)).toEqual({ enabled, domain });
  },
);
