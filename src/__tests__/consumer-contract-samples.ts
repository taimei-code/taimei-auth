import { ConsumerApi } from "@taimei-code/auth-client/consumer-api";
import { type Schema, Struct } from "effect";
import { HttpApi } from "effect/http-api";

export const CONTRACT_ENDPOINTS = ConsumerApi.groups.consumer.endpoints;

export type ContractEndpoint = (typeof CONTRACT_ENDPOINTS)[keyof typeof CONTRACT_ENDPOINTS];

export type ContractEndpointId = ContractEndpoint["identifier"];

export type PerContractEndpoint<A> = { readonly [Id in ContractEndpointId]: A };

type SamplePayloadOf<Endpoint extends ContractEndpoint> = [Endpoint["~Payload"]] extends [never]
  ? undefined
  : Endpoint["~Payload"] extends Schema.toCodecJson<infer Payload>
    ? Payload["Encoded"]
    : never;

const SAMPLE_PAYLOADS: {
  readonly [Id in ContractEndpointId]: SamplePayloadOf<(typeof CONTRACT_ENDPOINTS)[Id]>;
} = {
  session: undefined,
  checkMemberships: { companyId: `cmp_${"x".repeat(24)}`, userIds: [] },
};

const declaredResponsesByEndpoint = new Map<
  string,
  (status: number) => ReadonlyArray<Schema.Top>
>();

HttpApi.reflect(ConsumerApi, {
  onGroup: () => {},
  onEndpoint: ({ endpoint, successes, errors }) => {
    declaredResponsesByEndpoint.set(endpoint.identifier, (status) => [
      ...(successes.get(status) ?? []),
      ...(errors.get(status) ?? []),
    ]);
  },
});

export const declaredResponsesOf = (
  id: ContractEndpointId,
  status: number,
): ReadonlyArray<Schema.Top> => declaredResponsesByEndpoint.get(id)?.(status) ?? [];

export const CONTRACT_ENDPOINT_IDS: ReadonlyArray<ContractEndpointId> =
  Struct.keys(SAMPLE_PAYLOADS);

export const sampleRequestOf = (id: ContractEndpointId, origin: string): Request => {
  const { method, path } = CONTRACT_ENDPOINTS[id];
  const payload = SAMPLE_PAYLOADS[id];
  return new Request(`${origin}${path}`, {
    method,
    ...(payload === undefined
      ? {}
      : { headers: { "content-type": "application/json" }, body: JSON.stringify(payload) }),
  });
};
