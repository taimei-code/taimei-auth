import { describe, expect, test } from "bun:test";
import { durableObjectBackend } from "../ttl-store";
import { betterAuthKeyOf } from "./test-ttl-store";

describe("Durable Object の TTL store", () => {
  test("session の一覧の合わせ込みは、key の名前の Durable Object の中で行う (1 つの呼び出しの中で読んで書く)", async () => {
    const calls: unknown[][] = [];
    const unused = () => Promise.reject(new Error("この試験では呼ばない"));
    const namespace = {
      getByName: (name: string) => ({
        get: unused,
        set: unused,
        delete: unused,
        getAndDelete: unused,
        incrementWindow: unused,
        mergeSessionIndex: async (value: string) => {
          calls.push([name, value]);
        },
      }),
    };

    await durableObjectBackend(namespace).mergeSessionIndex(
      betterAuthKeyOf("active-sessions-user-1"),
      "[]",
    );

    expect(calls).toEqual([["active-sessions-user-1", "[]"]]);
  });
});
