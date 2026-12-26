declare const auditedUserAgentBrand: unique symbol;

export type AuditedUserAgent = string & { readonly [auditedUserAgentBrand]: "AuditedUserAgent" };

const MAX_LENGTH = 512;
const HALF_OF_A_SURROGATE_PAIR_AT_THE_END = /[\uD800-\uDBFF]$/;

export const auditedUserAgent = (raw: string): AuditedUserAgent =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 印は、長さを切った値にだけここで付ける
  raw.slice(0, MAX_LENGTH).replace(HALF_OF_A_SURROGATE_PAIR_AT_THE_END, "") as AuditedUserAgent;
