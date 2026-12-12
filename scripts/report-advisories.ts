import { ok as ensure } from "node:assert";
import { join } from "node:path";
import { stdin } from "node:process";
import { text } from "node:stream/consumers";
import { fieldOf, runReport } from "./ci-script";
import { syncLabeledIssue } from "./github-issue";

const LABEL = "dependency-advisories";
const TITLE = "依存の advisory の一覧 (high 未満と CI で ignore した advisory を含む)";
const ID_LIST = /<!-- advisories: (.*?) -->/;
const SEVERITY_ORDER = ["critical", "high", "moderate", "low"];
const severityRank = (severity: string) =>
  SEVERITY_ORDER.includes(severity) ? SEVERITY_ORDER.indexOf(severity) : SEVERITY_ORDER.length;

type Advisory = Readonly<{
  url: string;
  title: string;
  severity: string;
  vulnerable_versions: string;
}>;

type Row = Advisory & Readonly<{ id: string; packageName: string; key: string }>;

const isAdvisory = (value: unknown): value is Advisory =>
  ["url", "title", "severity", "vulnerable_versions"].every(
    (field) => typeof fieldOf(value, field) === "string",
  );

const advisoryId = ({ url }: Advisory) => url.split("/").at(-1) ?? url;

const parseAudit = (output: string): ReadonlyArray<Row> => {
  const parsed: unknown = JSON.parse(output);
  ensure(
    typeof parsed === "object" && parsed !== null && !Array.isArray(parsed),
    "bun audit --json の出力が object でない",
  );
  return Object.entries(parsed)
    .flatMap(([packageName, advisories]: [string, unknown]) => {
      ensure(Array.isArray(advisories), `bun audit --json の ${packageName} が配列でない`);
      return advisories.map((advisory: unknown) => {
        ensure(isAdvisory(advisory), `bun audit --json の ${packageName} の advisory の形が違う`);
        const id = advisoryId(advisory);
        return { ...advisory, packageName, id, key: `${packageName}:${id}` };
      });
    })
    .sort(
      (a, b) =>
        severityRank(a.severity) - severityRank(b.severity) ||
        a.packageName.localeCompare(b.packageName),
    );
};

const ignoredInCi = async (): Promise<ReadonlySet<string>> => {
  const packageJson: unknown = await Bun.file(join(import.meta.dir, "..", "package.json")).json();
  const audit = fieldOf(fieldOf(packageJson, "scripts"), "audit") ?? "";
  ensure(typeof audit === "string", "package.json の scripts.audit が文字列でない");
  return new Set([...audit.matchAll(/--ignore=(\S+)/g)].map(([, id]) => id ?? ""));
};

const withoutMention = (value: string) => value.replaceAll("@", "@\u200b");

const escapeCell = (value: string) =>
  withoutMention(value).replaceAll("|", "\\|").replaceAll("\n", " ");

const rowLine = (row: Row, ignored: ReadonlySet<string>) =>
  `| ${escapeCell(row.packageName)} | ${row.severity}${ignored.has(row.id) ? " (CI で ignore)" : ""} | [${row.id}](${row.url}) ${escapeCell(row.title)} | ${escapeCell(row.vulnerable_versions)} |`;

const renderBody = (rows: ReadonlyArray<Row>, ignored: ReadonlySet<string>) =>
  [
    `<!-- advisories: ${rows.map(({ key }) => key).join(", ")} -->`,
    "毎日の `bun audit --json` が見つけた advisory の一覧。前の日に無かった advisory が出た日は comment で知らせる (ADR-0009 §H)。",
    "",
    ...(rows.length === 0
      ? ["advisory は無い。"]
      : [
          "| package | severity | advisory | 対象の版 |",
          "|---|---|---|---|",
          ...rows.map((row) => rowLine(row, ignored)),
        ]),
  ].join("\n");

const idsIn = (body: string | null): ReadonlySet<string> =>
  new Set(
    (body?.match(ID_LIST)?.[1] ?? "")
      .split(",")
      .map((id) => id.trim())
      .filter((id) => id !== ""),
  );

const report = async () => {
  const rows = parseAudit(await text(stdin));
  const body = renderBody(rows, await ignoredInCi());
  await syncLabeledIssue({ label: LABEL, title: TITLE }, body, (previousBody) => {
    const known = idsIn(previousBody);
    const added = rows.filter(({ key }) => !known.has(key));
    if (added.length === 0) return undefined;
    return [
      "前の日に無かった advisory:",
      "",
      ...added.map(
        (row) =>
          `- [${row.id}](${row.url}) ${withoutMention(row.packageName)} (${row.severity}) ${withoutMention(row.title)}`,
      ),
    ].join("\n");
  });
};

await runReport(report);
