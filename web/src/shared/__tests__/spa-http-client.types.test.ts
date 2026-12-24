import { expect, test } from "bun:test";

import type { SpaHttpClient, UnannouncedSpaRequests } from "../spa-http-client";

const readAnnouncedRequestsFromScreenClient = (client: SpaHttpClient["Service"]) => {
  // @ts-expect-error 事業所の追加は、画面の client に無い
  void client.company.add;
  // @ts-expect-error 事業所の更新は、画面の client に無い
  void client.company.update;
  // @ts-expect-error 事業所の削除は、画面の client に無い
  void client.company.delete;
  // @ts-expect-error オーナーの委譲は、画面の client に無い
  void client.membership.transferOwnership;
  // @ts-expect-error 所属を消す要求は、画面の client に無い
  void client.membership.remove;
  // @ts-expect-error 退会は、画面の client に無い
  void client.account.deleteAccount;
};

const readScreenRequestsFromUnannounced = (requests: UnannouncedSpaRequests["Service"]) => {
  // @ts-expect-error 知らせを伴わない要求は、知らせを伴う要求の側に無い
  void requests.company.create;
  // @ts-expect-error 読み取りは、知らせを伴う要求の側に無い
  void requests.membership.list;
};

test("知らせを伴う 6 つの要求は画面の client の型に無く、ほかの要求は知らせを伴う側の型に無い (typecheck で検査する)", () => {
  expect([readAnnouncedRequestsFromScreenClient, readScreenRequestsFromUnannounced]).toHaveLength(
    2,
  );
});
