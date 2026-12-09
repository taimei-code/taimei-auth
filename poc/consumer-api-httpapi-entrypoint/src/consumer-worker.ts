import { SERVED_BY_HEADER } from "./fixtures";
import { isProbeName, runProbe } from "./probe";

type ServiceBinding = { readonly fetch: typeof fetch };

type Env = { readonly AUTH: ServiceBinding; readonly AUTH_DEFAULT: ServiceBinding };

const BINDING_ORIGIN = "https://taimei-auth";

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const binding = url.searchParams.get("binding") === "default" ? env.AUTH_DEFAULT : env.AUTH;
    const sendToAuth: typeof fetch = (input, init) => binding.fetch(input, init);
    if (url.pathname === "/raw") {
      const response = await sendToAuth(`${BINDING_ORIGIN}/consumer-api/session`);
      return Response.json({
        status: response.status,
        servedBy: response.headers.get(SERVED_BY_HEADER),
      });
    }
    const name = url.pathname.slice("/probe/".length);
    if (!isProbeName(name)) return new Response("unknown probe", { status: 404 });
    return Response.json(
      await runProbe(name, {
        fetch: sendToAuth,
        baseUrl: url.searchParams.get("origin") === "none" ? undefined : BINDING_ORIGIN,
        redirect: url.searchParams.get("redirect") === "follow" ? "follow" : "manual",
      }).catch((defect: unknown) => ({ outcome: "defect", message: String(defect) })),
    );
  },
};
