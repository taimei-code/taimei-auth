import { Effect } from "effect";

import { runScoped } from "../../shared/__tests__/effect-ui-runners";
import { answeringFetchWith } from "../../shared/__tests__/replying-spa-http-client";

export const UPLOADED_IMAGE_URL = "https://blob.example/me.png";

const CLIENT_TOKEN = `vercel_blob_client_store_${btoa(`signature.${btoa(JSON.stringify({ pathname: "me.png" }))}`)}`;

const UPLOADED_BLOB = {
  url: UPLOADED_IMAGE_URL,
  downloadUrl: UPLOADED_IMAGE_URL,
  pathname: "me.png",
  contentType: "image/png",
  contentDisposition: "inline",
  etag: "etag",
};

type AvatarUploadAnswers = Readonly<{
  uploadToken?: () => Promise<Response>;
  updateUser?: () => Promise<Response>;
}>;

export const uploadTokenAnswer = async () =>
  Response.json({ type: "blob.generate-client-token", clientToken: CLIENT_TOKEN });

const blobServer = (requests: Array<string>, uploadToken: () => Promise<Response>) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const server = Bun.serve({
        port: 0,
        fetch: ({ method, url }) => {
          const { pathname } = new URL(url);
          requests.push(`${method} ${pathname}`);
          return method === "PUT" ? Response.json(UPLOADED_BLOB) : uploadToken();
        },
      });
      const originalApiUrl = process.env["VERCEL_BLOB_API_URL"];
      process.env["VERCEL_BLOB_API_URL"] = `${server.url.origin}/blob`;
      Object.defineProperty(globalThis, "location", {
        configurable: true,
        value: { href: `${server.url.origin}/account` },
      });
      return { server, originalApiUrl };
    }),
    ({ server, originalApiUrl }) =>
      Effect.promise(async () => {
        Reflect.deleteProperty(globalThis, "location");
        if (originalApiUrl === undefined) {
          delete process.env["VERCEL_BLOB_API_URL"];
        } else {
          process.env["VERCEL_BLOB_API_URL"] = originalApiUrl;
        }
        await server.stop(true);
      }),
  );

export const whileAvatarUploadAnswers = <A>(
  answers: AvatarUploadAnswers,
  run: (requests: ReadonlyArray<string>) => Promise<A>,
): Promise<A> => {
  const requests: Array<string> = [];
  return runScoped(
    blobServer(requests, answers.uploadToken ?? uploadTokenAnswer).pipe(
      Effect.andThen(
        answeringFetchWith(({ url, body }) => {
          requests.push(`${url} ${body}`);
          return answers.updateUser?.() ?? Promise.resolve(Response.json({ status: true }));
        }),
      ),
      Effect.andThen(Effect.promise(() => run(requests))),
    ),
  );
};
