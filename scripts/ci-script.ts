import { exit } from "node:process";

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
