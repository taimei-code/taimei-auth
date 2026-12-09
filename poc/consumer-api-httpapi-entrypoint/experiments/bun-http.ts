import { serveConsumerApiOverHttp } from "../src/bun-server";
import { PROBE_NAMES, runProbe } from "../src/probe";

const server = serveConsumerApiOverHttp(0);
const baseUrl = `http://127.0.0.1:${server.port}`;

console.log("## M4 同じ client を Bun の HTTP に");
for (const name of PROBE_NAMES) {
  const outcome = await runProbe(name, { fetch, baseUrl, redirect: "manual" });
  console.log(JSON.stringify({ probe: name, ...outcome }));
}

console.log("## M4 補足");
console.log(
  JSON.stringify({
    label: "redirect を follow にした時",
    ...(await runProbe("fault-redirect", { fetch, baseUrl, redirect: "follow" })),
  }),
);
await server.stop(true);
console.log(
  JSON.stringify({
    label: "auth が落ちている時 (接続できない)",
    ...(await runProbe("signed-in", { fetch, baseUrl, redirect: "manual" })),
  }),
);
