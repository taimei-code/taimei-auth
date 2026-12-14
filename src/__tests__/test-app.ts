import { type AppOptions, buildApp } from "../app";
import { CLIENT_IP_HEADER } from "../client-ip";

const resolveTestClientIp = (headers: Headers): string | null => headers.get(CLIENT_IP_HEADER);

export const buildTestApp = (mountStatic: AppOptions["mountStatic"] = () => {}) =>
  buildApp({ resolveClientIp: resolveTestClientIp, mountStatic });
