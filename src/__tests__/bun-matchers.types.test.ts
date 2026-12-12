import { expect, test } from "bun:test";

const anyMatcherAsString = () => {
  // @ts-expect-error bun の expect.any は unknown を返す (bun-types は any と宣言するので、試験の期待値に入れると型検査が外れる)
  const value: string = expect.any(String);
  return value;
};

const anythingAsString = () => {
  // @ts-expect-error bun の expect.anything は unknown を返す (bun-types は any と宣言する)
  const value: string = expect.anything();
  return value;
};

const arrayContainingAsString = () => {
  // @ts-expect-error bun の expect.arrayContaining は unknown を返す (bun-types は any と宣言する)
  const value: string = expect.arrayContaining([1]);
  return value;
};

const objectContainingAsString = () => {
  // @ts-expect-error bun の expect.objectContaining は unknown を返す (bun-types は any と宣言する)
  const value: string = expect.objectContaining({});
  return value;
};

const stringContainingAsString = () => {
  // @ts-expect-error bun の expect.stringContaining は unknown を返す (bun-types は any と宣言する)
  const value: string = expect.stringContaining("a");
  return value;
};

const stringMatchingAsString = () => {
  // @ts-expect-error bun の expect.stringMatching は unknown を返す (bun-types は any と宣言する)
  const value: string = expect.stringMatching(/a/);
  return value;
};

test("bun の expect の matcher は unknown を返す (bun-types は any と宣言するので、試験の期待値に入れると型検査が外れる。型の検査は typecheck が行う)", () => {
  expect([
    anyMatcherAsString,
    anythingAsString,
    arrayContainingAsString,
    objectContainingAsString,
    stringContainingAsString,
    stringMatchingAsString,
  ]).toBeArray();
});
