import { Effect, Layer, Option } from "effect";

import type { CompanyMemberships } from "../current-company";
import { ProfilePage } from "../page-contracts";
import {
  LoadSession,
  ProfileMessage,
  ProfileNoDeps,
  SaveProfile,
  UploadAvatar,
} from "../pages/Profile";
import { SIGNED_IN_USER } from "./better-auth-answers";
import { NO_COMPANY } from "./company-memberships";
import { accountDeletionAnswering } from "./deleting-account";
import { openPage } from "./open-page";

export const USER = { ...SIGNED_IN_USER, maybeImageUrl: Option.none<string>() };

export const succeededLoad = ProfileMessage.SucceededLoadSession({ maybeUser: Option.some(USER) });

const LOADED_AT_ONCE = LoadSession.toLayer(() => Effect.succeed(succeededLoad));

type ProfileFakes = Readonly<{
  loadSession?: Layer.Layer<LoadSession>;
  saveProfile?: Layer.Layer<SaveProfile>;
  companyMemberships?: CompanyMemberships;
}>;

export const openProfile = (fakes: ProfileFakes = {}) => {
  const wire = accountDeletionAnswering();
  const commands = Layer.mergeAll(
    fakes.loadSession ?? LOADED_AT_ONCE,
    fakes.saveProfile ?? SaveProfile.layer,
    UploadAvatar.layer,
  );
  return Effect.map(
    openPage(
      ProfilePage,
      { companyMemberships: fakes.companyMemberships ?? NO_COMPANY },
      ProfilePage.toLayer(ProfileNoDeps).pipe(
        Layer.provide(Layer.provideMerge(commands, wire.layer)),
      ),
    ),
    (opened) => ({ ...opened, wire }),
  );
};
