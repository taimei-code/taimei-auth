import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { buildApp } from "../app";

type RegisteredRoute = { readonly method: string; readonly path: string };

const segmentsOf = (path: string): string[] => path.split("/").filter((segment) => segment !== "");

const isParameterSegment = (segment: string): boolean => segment.startsWith(":");

const isStatic = (path: string): boolean =>
  !segmentsOf(path).some((segment) => isParameterSegment(segment) || segment.includes("*"));

const shadows = (earlier: RegisteredRoute, later: RegisteredRoute): boolean => {
  const earlierSegments = segmentsOf(earlier.path);
  const laterSegments = segmentsOf(later.path);
  return (
    (earlier.method === later.method || earlier.method === "ALL") &&
    earlierSegments.some(isParameterSegment) &&
    !earlierSegments.some((segment) => segment.includes("*")) &&
    earlierSegments.length === laterSegments.length &&
    earlierSegments.every(
      (segment, index) => isParameterSegment(segment) || segment === laterSegments[index],
    )
  );
};

const shadowedStaticRoutes = (routes: readonly RegisteredRoute[]): string[] =>
  routes.flatMap((route, index) =>
    isStatic(route.path)
      ? routes
          .slice(0, index)
          .filter((earlier) => shadows(earlier, route))
          .map(
            (earlier) => `${route.method} ${route.path} は先に登録した ${earlier.path} に取られる`,
          )
      : [],
  );

describe("Hono は登録順に route を当てるので、static route は同じ形の parameter route より先に登録する", () => {
  test("app のどの static route も、先に登録した parameter route に取られない", () => {
    expect(shadowedStaticRoutes(buildApp({ mountStatic: () => {} }).routes)).toEqual([]);
  });

  test("parameter route の後に登録した同じ形の static route は、取られる route として報告される", () => {
    const app = new Hono();
    app.get("/companies/:id", (c) => c.text("param"));
    app.get("/companies/current", (c) => c.text("static"));
    expect(shadowedStaticRoutes(app.routes)).toEqual([
      "GET /companies/current は先に登録した /companies/:id に取られる",
    ]);
  });
});
