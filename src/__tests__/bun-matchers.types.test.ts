import { expect, test } from "bun:test";

const matchersAsStrings = (): string[] => [
  // @ts-expect-error bun の expect.any は unknown を返す (bun-types は any と宣言するので、試験の期待値に入れると型検査が外れる)
  expect.any(String),
  // @ts-expect-error bun の expect.anything は unknown を返す (bun-types は any と宣言する)
  expect.anything(),
  // @ts-expect-error bun の expect.arrayContaining は unknown を返す (bun-types は any と宣言する)
  expect.arrayContaining([1]),
  // @ts-expect-error bun の expect.objectContaining は unknown を返す (bun-types は any と宣言する)
  expect.objectContaining({}),
  // @ts-expect-error bun の expect.stringContaining は unknown を返す (bun-types は any と宣言する)
  expect.stringContaining("a"),
  // @ts-expect-error bun の expect.stringMatching は unknown を返す (bun-types は any と宣言する)
  expect.stringMatching(/a/),
];

test("bun の expect の matcher は unknown を返す (bun-types は any と宣言するので、試験の期待値に入れると型検査が外れる。型の検査は typecheck が行う)", () => {
  expect(matchersAsStrings).toBeFunction();
});
