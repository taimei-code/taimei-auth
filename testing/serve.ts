import { startServers } from "./servers";

const servers = await startServers();
console.log(servers.env.AUTH_BASE_URL);
await new Promise((resolve) => {
  process.once("SIGINT", resolve);
  process.once("SIGTERM", resolve);
});
await servers.stop();
process.exit(0);
