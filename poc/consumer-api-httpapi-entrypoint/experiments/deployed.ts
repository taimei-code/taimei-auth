import { probePublicEntrance, probeThroughConsumer } from "./probes";

const [consumer, ...authEntrances] = process.argv.slice(2);
if (consumer === undefined || authEntrances.length === 0) {
  console.error("usage: bun experiments/deployed.ts <consumer の URL> <auth の公開の URL>...");
  process.exit(2);
}

const failures: Array<string> = [];
for (const entrance of authEntrances) {
  console.log(`## M1b 公開の入口への probe: ${entrance}`);
  failures.push(...(await probePublicEntrance(entrance)));
}
failures.push(...(await probeThroughConsumer(consumer)));

if (failures.length > 0) {
  console.error(failures.join("\n"));
  process.exit(1);
}
