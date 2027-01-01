import { ok as ensure } from "node:assert";
import { env, exit } from "node:process";

export const fieldOf = (value: unknown, field: string): unknown =>
  typeof value === "object" && value !== null
    ? Object.getOwnPropertyDescriptor(value, field)?.value
    : undefined;

export const asInlineCode = (value: string, maxLength: number) =>
  `\`${value.replaceAll("`", "'").replaceAll(/\s+/g, " ").trim().slice(0, maxLength)}\``;

export const annotate = (message: string) =>
  `::error::${message.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A")}`;

export const runReport = (report: () => Promise<void>) =>
  report().catch((error: unknown) => {
    console.log(annotate(String(error)));
    exit(1);
  });

type Presence = "required" | "mayBeEmpty";

type KeysOfEach<Union> = Union extends unknown ? keyof Union : never;

type Declared<Output, Returned extends string> = Output &
  Readonly<Record<Returned, string | undefined>> &
  Readonly<Record<Exclude<KeysOfEach<Output>, Returned>, never>>;

const holdsEvery = <Name extends string>(
  values: Readonly<Record<string, string>>,
  names: ReadonlyArray<string>,
): values is Readonly<Record<Name, string>> => names.every((name) => Object.hasOwn(values, name));

const receivedFromWorkflow = <Name extends string>(
  receives: Readonly<Record<Name, Presence>>,
): Readonly<Record<Name, string>> => {
  const declared = Object.entries<Presence>(receives);
  const values = Object.fromEntries(
    declared.map(([name, presence]) => {
      const value = env[name];
      ensure(value !== undefined, `環境変数 ${name} が渡されていない`);
      ensure(presence === "mayBeEmpty" || value !== "", `環境変数 ${name} が空`);
      return [name, value];
    }),
  );
  ensure(holdsEvery<Name>(values, Object.keys(receives)));
  return values;
};

export const ciStep = <Name extends string, const Returned extends string>({
  receives,
  returns,
}: Readonly<{
  receives: Readonly<Record<Name, Presence>>;
  returns: ReadonlyArray<Returned>;
}>) => ({
  receives,
  returns,
  run: <Output>(
    body: (received: Readonly<Record<Name, string>>) => Promise<Declared<Output, Returned>>,
  ) =>
    runReport(async () => {
      const output: Readonly<Record<Returned, string | undefined>> = await body(
        receivedFromWorkflow(receives),
      );
      const lines = returns.flatMap((key) => {
        const value = output[key];
        ensure(!/[\r\n]/.test(value ?? ""), `返す値 ${key} に改行がある`);
        return value === undefined ? [] : [`${key}=${value}`];
      });
      lines.forEach((line) => console.log(line));
    }),
});
