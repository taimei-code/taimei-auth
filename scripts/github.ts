import { ok as ensure } from "node:assert";
import { env } from "node:process";
import { fieldOf } from "./ci-script";

const GITHUB_TIMEOUT_MS = 30_000;

const providedValue = (name: string) => {
  const value = env[name];
  ensure(value !== undefined && value !== "", `環境変数 ${name} が無い`);
  return value;
};

export const listOf = (json: unknown, field: string): ReadonlyArray<unknown> => {
  const list = fieldOf(json, field);
  ensure(Array.isArray(list), `GitHub の応答の ${field} が配列でない`);
  return list;
};

export const textOf = (json: unknown, field: string) => {
  const text = fieldOf(json, field);
  ensure(typeof text === "string", `GitHub の応答の ${field} が文字列でない`);
  return text;
};

const send = async (method: string, url: string, body?: unknown) => {
  const response = await fetch(url, {
    method,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${providedValue("GITHUB_TOKEN")}`,
      "X-GitHub-Api-Version": "2022-11-28",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
  });
  ensure(response.ok, `${method} ${new URL(url).pathname} が ${response.status} で失敗した`);
  return response;
};

export const runnerRepository = () => providedValue("GITHUB_REPOSITORY");

const repositoryRoot = (repository = runnerRepository()) =>
  `${providedValue("GITHUB_API_URL")}/repos/${repository}`;

export const githubRepository = (repository?: string) => {
  const root = repositoryRoot(repository);
  return async (method: string, path: string, body?: unknown): Promise<unknown> =>
    (await send(method, `${root}${path}`, body)).json();
};

export const githubJobLog = async (job: number) =>
  (await send("GET", `${repositoryRoot()}/actions/jobs/${job}/logs`)).text();

export const githubGraphql = async (query: string, variables: object): Promise<unknown> => {
  const url = providedValue("GITHUB_GRAPHQL_URL");
  const answer: unknown = await (await send("POST", url, { query, variables })).json();
  const errors = fieldOf(answer, "errors");
  ensure(errors === undefined, `GitHub の GraphQL が失敗した: ${JSON.stringify(errors)}`);
  return fieldOf(answer, "data");
};

export type GitHubRepository = ReturnType<typeof githubRepository>;

export const fileAt = async (github: GitHubRepository, path: string, ref: string) => {
  const file = await github("GET", `/contents/${path}?ref=${ref}`);
  ensure(fieldOf(file, "encoding") === "base64", `${path} の中身を読めない`);
  return Buffer.from(textOf(file, "content"), "base64").toString();
};

export const requiredChecks = async (github: GitHubRepository) => {
  const protection = fieldOf(await github("GET", "/branches/main"), "protection");
  return listOf(fieldOf(protection, "required_status_checks"), "contexts").map((name) => {
    ensure(typeof name === "string", "GitHub の必須 check の名前が文字列でない");
    return name;
  });
};
