import path from "node:path";
import { type BunPlugin, plugin } from "bun";

const nonProductionRedirectHosts = path.join(import.meta.dir, "redirect-hosts.ts");

export const redirectHostsPlugin: BunPlugin = {
  name: "non-production-redirect-hosts",
  setup(build) {
    build.onLoad({ filter: /\/src\/redirect-hosts\.ts$/ }, async () => ({
      contents: await Bun.file(nonProductionRedirectHosts).text(),
      loader: "ts",
    }));
  },
};

void plugin(redirectHostsPlugin);
