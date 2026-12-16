import { Schema } from "effect";

const { RELAY_URL, SERVICE_KEY } = Schema.decodeUnknownSync(
  Schema.Struct({ RELAY_URL: Schema.String, SERVICE_KEY: Schema.String }),
)(process.env);

const health = await fetch(`${RELAY_URL}/health`);
if (health.status !== 200) throw new Error(`別名の先の /health が ${health.status} を返す`);
const rpc = await fetch(`${RELAY_URL}/rpc/auth.v1.UserService/FindUserByEmail`, {
  method: "POST",
  headers: { "Content-Type": "application/json", "X-Service-Key": SERVICE_KEY },
  body: JSON.stringify({ email: "nobody@example.com" }),
});
if (rpc.status !== 200) throw new Error(`別名の先の RPC が ${rpc.status} を返す`);
