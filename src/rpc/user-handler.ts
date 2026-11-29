import type { ConnectRouter } from "@connectrpc/connect";
import { Effect } from "effect";
import { UserRepo } from "../account/ports";
import { UserService } from "../gen/auth/v1/auth_pb";
import { currentCompanyOf } from "../membership/current-company";
import { toProtoUser } from "./mappers";
import { runRpc } from "./run-rpc";

export function registerUserService(router: ConnectRouter) {
  router.service(UserService, {
    findUserByEmail: (req) =>
      runRpc(
        Effect.gen(function* () {
          const row = yield* UserRepo.use((users) => users.findUserByEmail(req.email));
          if (!row) return { user: undefined };
          return { user: toProtoUser(row, yield* currentCompanyOf(row)) };
        }),
      ),
  });
}
