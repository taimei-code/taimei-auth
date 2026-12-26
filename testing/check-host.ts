import { connect } from "node:net";
import { requireAuthOnlyDatabase } from "../db/testing/auth-only-database";

const isListenedOn = (host: string, port: number) =>
  new Promise<boolean>((resolve) => {
    const socket = connect({ host, port });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });

const port = process.env.PORT;
for (const loopback of ["127.0.0.1", "::1"]) {
  if (await isListenedOn(loopback, Number(port))) {
    throw new Error(
      `port ${port} を別の process が使っている (${loopback})。localhost への要求がそちらへ届くので、TAIMEI_AUTH_PORT を変える`,
    );
  }
}
await requireAuthOnlyDatabase("drizzle");

process.exit(0);
