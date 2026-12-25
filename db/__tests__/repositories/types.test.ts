import { expect, test } from "bun:test";
import { deleteUser, findUserById, type UserRow } from "@/db/repositories/user";

type Assert<T extends true> = T;
type IsExact<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

type _findUserById = Assert<IsExact<Awaited<ReturnType<typeof findUserById>>, UserRow | undefined>>;
type _deleteUser = Assert<IsExact<Awaited<ReturnType<typeof deleteUser>>, UserRow | undefined>>;

test("repository は行が無い時に undefined を返す型を持つ (型の検査は typecheck が行う)", () => {
  expect(true).toBe(true);
});
