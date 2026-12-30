export type Responses = Readonly<Record<string, unknown>>;

export const encodedFile = (value: object) => ({
  encoding: "base64",
  content: Buffer.from(JSON.stringify(value)).toString("base64"),
});

export const commentsAt = (number: number, page = 1) =>
  `/issues/${number}/comments?per_page=100&page=${page}`;

export const commitSignedBy = (login: string, sha = `commit-of-${login}`) => ({
  sha,
  author: { login },
  committer: { login: "web-flow" },
  commit: { verification: { verified: true } },
});

export const fakeGitHub = (responses: Responses) => {
  const writes: Array<readonly [string, unknown]> = [];
  const call = (method: string, path: string, body?: unknown): Promise<unknown> => {
    const isRead = method === "GET";
    if (!isRead) writes.push([`${method} ${path}`, body]);
    const response = responses[isRead ? path : `${method} ${path}`];
    return response === undefined && isRead
      ? Promise.reject(new Error(`GET ${path} が 404 で失敗した`))
      : Promise.resolve(response ?? {});
  };
  return { call, writes };
};
