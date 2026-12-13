import type * as Cloudflare from "@alchemy.run/cloudflare";

export const consumerApiBinding = {
  type: "service",
  name: "AUTH",
  service: "taimei-auth",
  entrypoint: "ConsumerEntrypoint",
} satisfies Cloudflare.Workers.ServiceWorkerBinding;

export const misspelledField = {
  type: "service",
  name: "AUTH",
  service: "taimei-auth",
  // @ts-expect-error
  entryPoint: "ConsumerEntrypoint",
} satisfies Cloudflare.Workers.ServiceWorkerBinding;
