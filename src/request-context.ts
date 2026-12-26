import { isIP } from "node:net";
import { type AuditedUserAgent, auditedUserAgent } from "@/db/audited-user-agent";
import { CLIENT_IP_HEADER } from "./client-ip";

export type ClientContext = { ip: string; userAgent: AuditedUserAgent };

const UNKNOWN = "unknown";

export type ProxyTrust =
  | { readonly _tag: "Unconfigured" }
  | { readonly _tag: "Direct" }
  | { readonly _tag: "BehindProxy"; readonly hops: number };

const UNCONFIGURED: ProxyTrust = { _tag: "Unconfigured" };
const DIRECT: ProxyTrust = { _tag: "Direct" };

const NON_NEGATIVE_INTEGER = /^\d+$/;
const BRACKETED_IPV6_WITH_OPTIONAL_PORT = /^\[([^\]]+)\](?::\d+)?$/;

const isIpLiteralWithoutZoneId = (value: string): boolean =>
  isIP(value) !== 0 && !value.includes("%");

function stripIpv4Port(value: string): string {
  const parts = value.split(":");
  return parts.length === 2 && NON_NEGATIVE_INTEGER.test(parts[1]) ? parts[0] : value;
}

function parseIpLiteral(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  const bracketed = BRACKETED_IPV6_WITH_OPTIONAL_PORT.exec(trimmed);
  const candidate = bracketed ? bracketed[1] : stripIpv4Port(trimmed);
  return isIpLiteralWithoutZoneId(candidate) ? candidate : null;
}

export function parseProxyTrust(raw: string | undefined): ProxyTrust {
  if (raw === undefined) return UNCONFIGURED;
  const trimmed = raw.trim();
  if (!NON_NEGATIVE_INTEGER.test(trimmed)) return UNCONFIGURED;
  const hops = Number(trimmed);
  if (!Number.isSafeInteger(hops)) return UNCONFIGURED;
  return hops === 0 ? DIRECT : { _tag: "BehindProxy", hops };
}

export function resolveBunClientIp(
  headers: Headers,
  peerAddress: string | null,
  trust: Exclude<ProxyTrust, { readonly _tag: "Unconfigured" }>,
): string | null {
  if (trust._tag === "Direct") return parseIpLiteral(peerAddress);

  const realIp = trust.hops === 1 ? parseIpLiteral(headers.get("x-real-ip")) : null;

  const forwardedHeader = headers.get("x-forwarded-for");
  if (forwardedHeader === null) return realIp;

  const chain = forwardedHeader.split(",");
  const hopIndex = chain.length - trust.hops;
  const forwardedIp = hopIndex >= 0 ? parseIpLiteral(chain[hopIndex]) : null;
  if (!forwardedIp) return null;

  if (realIp && realIp !== forwardedIp) return null;
  return forwardedIp;
}

export function resolveCloudflareClientIp(headers: Headers): string | null {
  return parseIpLiteral(headers.get("cf-connecting-ip"));
}

export function proxyTrustFromEnv(): ProxyTrust {
  return parseProxyTrust(process.env.AUTH_TRUSTED_PROXY_HOPS);
}

export function getClientContext(headers: Headers | null | undefined): ClientContext {
  const userAgent = auditedUserAgent(headers?.get("user-agent") || UNKNOWN);
  const ip = parseIpLiteral(headers?.get(CLIENT_IP_HEADER)) ?? UNKNOWN;
  return { ip, userAgent };
}
