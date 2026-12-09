import { probePublicEntrance, probeThroughConsumer } from "./probes";

const root = new URL("..", import.meta.url).pathname;
const wrangler = new URL("../../../node_modules/.bin/wrangler", import.meta.url).pathname;

const AUTH_PORT = 8791;
const CONSUMER_PORT = 8792;
const authPublic = `http://127.0.0.1:${AUTH_PORT}`;
const consumer = `http://127.0.0.1:${CONSUMER_PORT}`;

const dev = (config: string, port: number, inspectorPort: number) =>
  Bun.spawn(
    [
      wrangler,
      "dev",
      "-c",
      config,
      "--port",
      String(port),
      "--ip",
      "127.0.0.1",
      "--inspector-port",
      String(inspectorPort),
      "--persist-to",
      `${root}out/state-${port}`,
    ],
    {
      cwd: root,
      stdout: Bun.file(`${root}out/${config}.log`),
      stderr: Bun.file(`${root}out/${config}.err.log`),
      env: { ...process.env, CI: "1" },
    },
  );

const untilUp = async (url: string) => {
  for (let attempt = 0; attempt < 120; attempt++) {
    const up = await fetch(url).then(
      () => true,
      () => false,
    );
    if (up) return;
    await Bun.sleep(500);
  }
  throw new Error(`起動しない: ${url}`);
};

const untilBound = async () => {
  for (let attempt = 0; attempt < 60; attempt++) {
    const raw = await fetch(`${consumer}/raw`).then(
      (response) => response.json() as Promise<{ servedBy: string | null }>,
      () => ({ servedBy: null }),
    );
    if (raw.servedBy !== null) return;
    await Bun.sleep(500);
  }
  throw new Error("binding がつながらない");
};

const auth = dev("wrangler.auth.jsonc", AUTH_PORT, 9331);
const app = dev("wrangler.consumer.jsonc", CONSUMER_PORT, 9332);
const failures: Array<string> = [];

try {
  await untilUp(authPublic);
  await untilUp(`${consumer}/raw`);
  await untilBound();
  console.log("## M1a 公開の port への probe");
  failures.push(...(await probePublicEntrance(authPublic)));
  failures.push(...(await probeThroughConsumer(consumer)));
} finally {
  auth.kill();
  app.kill();
}

if (failures.length > 0) {
  console.error(failures.join("\n"));
  process.exit(1);
}
