export type Responses = Readonly<Record<string, unknown>>;

export const encodedFile = (value: object) => ({
  encoding: "base64",
  content: Buffer.from(JSON.stringify(value)).toString("base64"),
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
