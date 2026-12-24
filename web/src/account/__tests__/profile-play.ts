import { Effect, Layer, Option } from "effect";

import { AwaitAvatarUpload, LatestAvatarUpload } from "../avatar-upload";
import type { CompanyMemberships } from "../current-company";
import { ProfilePage } from "../page-contracts";
import { LoadSession, ProfileMessage, ProfileNoDeps, SaveProfile } from "../pages/Profile";
import { uploadAvatarOverGlobalFetch } from "./avatar-upload-answers";
import { SIGNED_IN_USER } from "./better-auth-answers";
import { NO_COMPANY } from "./company-memberships";
import { accountDeletionAnswering } from "./deleting-account";
import { openPage } from "./open-page";

export const USER = { ...SIGNED_IN_USER, maybeImageUrl: Option.none<string>() };

export const succeededLoad = ProfileMessage.SucceededLoadSession({
  user: USER,
  isUploadingAvatar: false,
});

const LOADED_AT_ONCE = LoadSession.toLayer(() => Effect.succeed(succeededLoad));

type ProfileFakes = Readonly<{
  loadSession?: Layer.Layer<LoadSession, never, LatestAvatarUpload>;
  saveProfile?: Layer.Layer<SaveProfile>;
  companyMemberships?: CompanyMemberships;
}>;

export const openProfile = (fakes: ProfileFakes = {}) => {
  const wire = accountDeletionAnswering();
  const commands = Layer.mergeAll(
    fakes.loadSession ?? LOADED_AT_ONCE,
    fakes.saveProfile ?? SaveProfile.layer,
    uploadAvatarOverGlobalFetch,
    AwaitAvatarUpload.layer,
  );
  return Effect.map(
    openPage(
      ProfilePage,
      { companyMemberships: fakes.companyMemberships ?? NO_COMPANY },
      ProfilePage.toLayer(ProfileNoDeps).pipe(
        Layer.provide(
          Layer.provideMerge(commands, Layer.merge(wire.layer, LatestAvatarUpload.layer)),
        ),
      ),
    ),
    (opened) => ({ ...opened, wire }),
  );
};
