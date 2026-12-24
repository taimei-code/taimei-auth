import { Effect, Layer } from "effect";

import { runScoped } from "../../shared/__tests__/effect-ui-runners";
import {
  answeringFetchWith,
  fetchStub,
  spaHttpClientOver,
} from "../../shared/__tests__/replying-spa-http-client";
import { UploadAvatar } from "../avatar-upload";
import { SIGNED_IN } from "./better-auth-answers";

export const UPLOADED_IMAGE_URL = "https://blob.example/me.png";

export const UPLOAD_TOKEN_PATH = "/api/account/avatar/upload-token";

const CLIENT_TOKEN = `vercel_blob_client_store_${btoa(`signature.${btoa(JSON.stringify({ pathname: "me.png" }))}`)}`;

const UPLOADED_BLOB = {
  url: UPLOADED_IMAGE_URL,
  downloadUrl: UPLOADED_IMAGE_URL,
  pathname: "me.png",
  contentType: "image/png",
  contentDisposition: "inline",
  etag: "etag",
};

export const pngOf = (name: string) => new File(["x"], name, { type: "image/png" });

type AvatarUploadAnswers = Readonly<{
  uploadToken?: () => Promise<Response>;
  sendBlob?: () => Response | Promise<Response>;
  updateUser?: () => Promise<Response>;
}>;

export const uploadTokenAnswer = async () =>
  Response.json({ type: "blob.generate-client-token", clientToken: CLIENT_TOKEN });

export const uploadAvatarOverGlobalFetch = UploadAvatar.layer.pipe(
  Layer.provide(
    Layer.fresh(spaHttpClientOver(fetchStub((input, init) => globalThis.fetch(input, init)))),
  ),
);

const blobServer = (requests: Array<string>, sendBlob: () => Response | Promise<Response>) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const server = Bun.serve({
        port: 0,
        fetch: ({ method, url }) => {
          requests.push(`${method} ${new URL(url).pathname}`);
          return sendBlob();
        },
      });
      const originalApiUrl = process.env["VERCEL_BLOB_API_URL"];
      process.env["VERCEL_BLOB_API_URL"] = `${server.url.origin}/blob`;
      return { server, originalApiUrl };
    }),
    ({ server, originalApiUrl }) =>
      Effect.promise(async () => {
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
    blobServer(requests, answers.sendBlob ?? (() => Response.json(UPLOADED_BLOB))).pipe(
      Effect.andThen(
        answeringFetchWith(({ url, body }) => {
          if (url.endsWith("/get-session")) {
            return Promise.resolve(Response.json(SIGNED_IN.body));
          }
          const isTokenRequest = url.endsWith(UPLOAD_TOKEN_PATH);
          requests.push(isTokenRequest ? UPLOAD_TOKEN_PATH : `${url} ${body}`);
          return isTokenRequest
            ? (answers.uploadToken ?? uploadTokenAnswer)()
            : (answers.updateUser?.() ?? Promise.resolve(Response.json({ status: true })));
        }),
      ),
      Effect.andThen(Effect.promise(() => run(requests))),
    ),
  );
};
