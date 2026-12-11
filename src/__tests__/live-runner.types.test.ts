import { expect, test } from "bun:test";
import type { UserRow } from "@/db/repositories/user";
import type { Session } from "../auth";
import { partial } from "./live-runner";

// @ts-expect-error 欠けた field を関数で埋める partial では、user 行を作れない
const _userRow = partial<UserRow>({ id: "u1" });

// @ts-expect-error 型を推論させても、partial では session を作れない
const _session: Session = partial({});

test("partial は関数だけを持つ service を作り、Session・UserRow のような値は作れない (型の検査は typecheck が行う)", () => {
  expect(typeof partial).toBe("function");
});
