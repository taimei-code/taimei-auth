import { ok as ensure } from "node:assert";
import { env } from "node:process";
import { fieldOf } from "./ci-script";

const GITHUB_TIMEOUT_MS = 30_000;

type Issue = Readonly<{ number: number; body: string | null; pull_request?: unknown }>;

type LabeledIssue = Readonly<{ label: string; title: string; listedKeys: RegExp }>;

const requiredEnv = (name: string) => {
  const value = env[name];
  ensure(value !== undefined && value !== "", `環境変数 ${name} が無い`);
  return value;
};

const issuesOf = (json: unknown): ReadonlyArray<Issue> => {
  ensure(Array.isArray(json), "GitHub の issue の一覧が配列でない");
  return json.map((issue: unknown) => {
    const number = fieldOf(issue, "number");
    const body = fieldOf(issue, "body");
    ensure(typeof number === "number", "GitHub の issue に number が無い");
    ensure(
      typeof body === "string" || body === null,
      `issue #${number} の body が文字列か null でない`,
    );
    return { number, body, pull_request: fieldOf(issue, "pull_request") };
  });
};

const github = ({ label, title }: LabeledIssue) => {
  const apiUrl = requiredEnv("GITHUB_API_URL");
  const repository = requiredEnv("GITHUB_REPOSITORY");
  const token = requiredEnv("GITHUB_TOKEN");
  const call = async (method: string, path: string, body?: unknown): Promise<unknown> => {
    const response = await fetch(`${apiUrl}/repos/${repository}${path}`, {
      method,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "X-GitHub-Api-Version": "2022-11-28",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
    });
    ensure(response.ok, `${method} ${path} が ${response.status} で失敗した`);
    return response.json();
  };
  return {
    openIssues: async () =>
      issuesOf(await call("GET", `/issues?labels=${label}&state=open&per_page=100`)).filter(
        (issue) => issue.pull_request === undefined,
      ),
    create: (body: string) => call("POST", "/issues", { title, body, labels: [label] }),
    update: (number: number, body: string) => call("PATCH", `/issues/${number}`, { body }),
    comment: (number: number, body: string) => call("POST", `/issues/${number}/comments`, { body }),
  };
};

const notListedIn = <Item extends Readonly<{ key: string }>>(
  previousBody: string | null,
  listedKeys: RegExp,
  items: ReadonlyArray<Item>,
) => {
  const listed = new Set(
    previousBody
      ?.match(listedKeys)?.[1]
      ?.split(",")
      .map((key) => key.trim()),
  );
  return items.filter(({ key }) => !listed.has(key));
};

export const syncLabeledIssue = async <Item extends Readonly<{ key: string }>>(
  target: LabeledIssue,
  body: string,
  items: ReadonlyArray<Item>,
  commentOn: (added: ReadonlyArray<Item>) => string,
) => {
  const api = github(target);
  const issues = await api.openIssues();
  ensure(issues.length <= 1, `label ${target.label} の open の issue が ${issues.length} 件ある`);
  const [issue] = issues;
  if (issue === undefined) {
    await api.create(body);
    return;
  }
  const added = notListedIn(issue.body, target.listedKeys, items);
  if (added.length > 0) {
    await api.comment(issue.number, commentOn(added));
  }
  if (issue.body !== body) {
    await api.update(issue.number, body);
  }
};
