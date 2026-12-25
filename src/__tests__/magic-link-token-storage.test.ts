import { describe, expect } from "bun:test";
import { magicLinkUrlFor } from "../../testing/sent-links";
import { dbSuite, world } from "./scenario";
import { followMagicLink } from "./session-helpers";
import { betterAuthKeyOf, testKvStore } from "./test-ttl-store";

const { it } = dbSuite("magic-link-token-storage-");
const CALLBACK = "https://app.example.com/dashboard";

describe("Magic Link の token は hash した key で TTL store に置く", () => {
  it("送った Magic Link の token は、平文の key では TTL store に無く、link を開くとログインできる", function* () {
    const { owner } = yield* world("hashed");

    const link = yield* magicLinkUrlFor(owner.email, CALLBACK);
    const token = new URL(link).searchParams.get("token");

    expect(token).not.toBeNull();
    expect(testKvStore.get(betterAuthKeyOf(`verification:${token}`))).toBeNull();

    const login = yield* followMagicLink(link);
    expect(login.location?.toString()).toBe(CALLBACK);
  });
});
