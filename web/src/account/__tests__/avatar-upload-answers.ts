import { Effect } from "effect";

import { answer, type Reply, wire } from "../../shared/__tests__/screen";

export const UPLOAD_TOKEN = "POST /api/account/avatar/upload-token";
export const UPDATE_USER = "POST /api/auth/update-user";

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

export const UPLOAD_TOKEN_BODY = { type: "blob.generate-client-token", clientToken: CLIENT_TOKEN };

export const pngOf = (name: string) => new File(["x"], name, { type: "image/png" });

export const uploadingWire = (routes: Readonly<Record<string, Reply>> = {}) =>
  wire({
    [UPLOAD_TOKEN]: answer(UPLOAD_TOKEN_BODY),
    [UPDATE_USER]: answer({ status: true }),
    ...routes,
  });

export const blobStore = (reply: () => Response | Promise<Response> = answer(UPLOADED_BLOB)) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const first = Promise.withResolvers<void>();
      const server = Bun.serve({
        port: 0,
        fetch: () => {
          first.resolve();
          return reply();
        },
      });
      const originalApiUrl = process.env["VERCEL_BLOB_API_URL"];
      process.env["VERCEL_BLOB_API_URL"] = `${server.url.origin}/blob`;
      return { requested: Effect.promise(() => first.promise), server, originalApiUrl };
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
