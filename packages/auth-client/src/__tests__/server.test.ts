import { describe, expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import {
  createContextValues,
  type Transport,
  type UnaryRequest,
  type UnaryResponse,
} from "@connectrpc/connect";
import {
  AuthService,
  GetSessionRequestSchema,
  GetSessionResponseSchema,
} from "../gen/auth/v1/auth_pb";
import { createAuthClient, createServiceKeyInterceptor } from "../server";

function makeFakeReq(): UnaryRequest {
  return {
    stream: false,
    service: AuthService,
    method: AuthService.method.getSession,
    requestMethod: "POST",
    url: "http://auth.test/rpc/auth.v1.AuthService/GetSession",
    signal: new AbortController().signal,
    header: new Headers(),
    contextValues: createContextValues(),
    message: create(GetSessionRequestSchema),
  };
}

const fakeResponse: UnaryResponse = {
  stream: false,
  service: AuthService,
  method: AuthService.method.getSession,
  header: new Headers(),
  trailer: new Headers(),
  message: create(GetSessionResponseSchema),
};

const unusedTransport: Transport = {
  unary: () => Promise.reject(new Error("unused")),
  stream: () => Promise.reject(new Error("unused")),
};

describe("createServiceKeyInterceptor", () => {
  test("interceptor 経由のリクエストで X-Service-Key header が set される", async () => {
    const interceptor = createServiceKeyInterceptor("secret123");

    const captured = makeFakeReq();
    const wrapped = interceptor(async (_req) => fakeResponse);
    await wrapped(captured);

    expect(captured.header.get("X-Service-Key")).toBe("secret123");
  });

  test("S1.b: interceptor は next(req) の返り値を素通しする", async () => {
    const interceptor = createServiceKeyInterceptor("secret123");

    const wrapped = interceptor(async (_req) => fakeResponse);
    const res = await wrapped(makeFakeReq());

    expect(res).toBe(fakeResponse);
  });
});

describe("createAuthClient", () => {
  test("transport を直接渡せば authService / userService 両方が生える", () => {
    const client = createAuthClient({ transport: unusedTransport });

    expect(client.authService).toBeDefined();
    expect(client.userService).toBeDefined();
  });

  test("companyService.checkMemberships が生える", () => {
    const client = createAuthClient({ transport: unusedTransport });

    expect(typeof client.companyService.checkMemberships).toBe("function");
  });
});
