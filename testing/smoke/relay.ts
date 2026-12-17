import { CONSUMER_API_PATH } from "@taimei-code/auth-client/consumer-api";
import { Schema } from "effect";

const { RELAY_URL } = Schema.decodeUnknownSync(Schema.Struct({ RELAY_URL: Schema.String }))(
  process.env,
);

const health = await fetch(`${RELAY_URL}/health`);
if (health.status !== 200) throw new Error(`別名の先の /health が ${health.status} を返す`);
const session = await fetch(`${RELAY_URL}${CONSUMER_API_PATH}/session`);
if (session.status !== 401)
  throw new Error(`別名の先の consumer の API が ${session.status} を返す`);
