import { answer, type Reply, wire } from "../../shared/__tests__/screen";

export const UPLOAD_TOKEN = "POST /api/account/avatar/upload-token";
export const SEND_BLOB = "PUT /api/blob/";
export const UPDATE_USER = "POST /api/auth/update-user";

export const UPLOADED_IMAGE_URL = "https://blob.example/me.png";

const CLIENT_TOKEN = `vercel_blob_client_store_${btoa(`signature.${btoa(JSON.stringify({ pathname: "me.png" }))}`)}`;

export const UPLOADED_BLOB = {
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
    [SEND_BLOB]: answer(UPLOADED_BLOB),
    [UPDATE_USER]: answer({ status: true }),
    ...routes,
  });
