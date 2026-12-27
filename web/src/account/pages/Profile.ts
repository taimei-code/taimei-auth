import { Array, Effect, Layer, Option, Schema, String } from "effect";
import { Command, Component, UiSchema, View } from "effect/ui";
import { Html } from "effect/ui/html";

import { orgCodeLabelJa } from "@core/company/org-code";
import { roleLabelJa } from "@core/membership/role-label";

import { readSession, updateSignedInUser } from "../../auth/sign-in-client";
import { SessionExpiry } from "../../shared/session-expiry";
import { ChangesInFlight } from "../../shared/changes-in-flight";
import { transportOutcomeTexts } from "../../shared/failure-message";
import { UndistinguishedFailure } from "../../shared/spa-contract-failure";
import { SPA_RESPONSE_LIMIT } from "../../shared/spa-http-client";
import { focusField } from "../../shared/focus-field";
import { isBlank, maybeFieldError } from "../../shared/required-field";
import {
  isSubmitting,
  maybeRejectedMessage,
  Submission,
  submissionWhile,
} from "../../shared/submission";
import { alertTextView, maybeAlertTextView } from "../../shared/ui/alert-text-view";
import { buttonView } from "../../shared/ui/button-view";
import { avatarClassNames } from "../../shared/ui/class-names";
import { fileInputView } from "../../shared/ui/file-input-view";
import { formView } from "../../shared/ui/form-view";
import { listLoadingStatusView } from "../../shared/ui/icon-view";
import { inputView } from "../../shared/ui/input-view";
import { AccountDeletion } from "../account-deletion";
import { accountPageHeaderView, separatorView } from "../account-page-header-view";
import {
  AvatarUploadOutcome,
  AwaitAvatarUpload,
  LatestAvatarUpload,
  UploadAvatar,
} from "../avatar-upload";
import { maybeCurrentMembership, type Membership } from "../current-company";
import { PageEvents, ProfilePage } from "../page-contracts";

const SignedInUser = Schema.Struct({
  name: Schema.String,
  email: Schema.String,
  maybeImageUrl: Schema.Option(Schema.String),
});

const ProfileState = UiSchema.TaggedEnum({
  Loading: {},
  Unavailable: {},
  Present: {
    loadedName: Schema.String,
    nameDraft: Schema.String,
    email: Schema.String,
    maybeImageUrl: Schema.Option(Schema.String),
    save: Submission,
    avatar: Submission,
    showsRequiredErrors: Schema.Boolean,
  },
});
type ProfileState = typeof ProfileState.Type;
type Present = Extract<ProfileState, { readonly _tag: "Present" }>;

const ChosenFile = Schema.instanceOf(File);

const ProfileMessage = UiSchema.TaggedEnum({
  SucceededLoadSession: {
    user: SignedInUser,
    isUploadingAvatar: Schema.Boolean,
  },
  FailedLoadSession: {},
  UpdatedName: { value: Schema.String },
  SubmittedProfileForm: {},
  SucceededSaveProfile: {},
  FailedSaveProfile: { failure: UndistinguishedFailure },
  SelectedAvatarFiles: { files: Schema.Array(ChosenFile) },
  SettledUploadAvatar: { outcome: AvatarUploadOutcome },
});
type ProfileMessage = typeof ProfileMessage.Type;

const NAME_FIELD = { id: "name", label: "名前" } as const;

const PAGE_TITLE = ["プロフィール", "アカウント情報の表示と編集"] as const;

const PROFILE_UNAVAILABLE = "プロフィールを取得できませんでした。";

const SAVE_FAILURE_TEXTS = transportOutcomeTexts("保存に失敗しました。");

const UPLOAD_FAILED = "アップロードに失敗しました";

const IMAGE_NOT_SAVED = "画像の保存に失敗しました";

const AVATAR_ACCEPT = "image/png,image/jpeg,image/webp";

class LoadSession extends Command.Service<LoadSession>()("account/LoadSession", {
  success: ProfileMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const latestUpload = yield* LatestAvatarUpload;
      const sessionExpiry = yield* SessionExpiry;
      const inFlight = yield* ChangesInFlight;
      const readSessionAfterUploadState = Effect.gen(function* () {
        yield* inFlight.settled;
        const isUploadingAvatar = yield* latestUpload.isRunning;
        const { user } = yield* readSession(sessionExpiry);
        const { name, email, image } = user;
        const maybeImageUrl = Option.fromNullishOr(image).pipe(Option.filter(String.isNonEmpty));
        return ProfileMessage.SucceededLoadSession({
          user: { name, email, maybeImageUrl },
          isUploadingAvatar,
        });
      });
      return () =>
        readSessionAfterUploadState.pipe(
          Effect.catchTag("AuthClientFailed", () =>
            Effect.succeed(ProfileMessage.FailedLoadSession()),
          ),
        );
    }),
  );
}

class SaveProfile extends Command.Service<SaveProfile>()("account/SaveProfile", {
  args: { name: Schema.String },
  success: ProfileMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const sessionExpiry = yield* SessionExpiry;
      const inFlight = yield* ChangesInFlight;
      return ({ name }) =>
        updateSignedInUser({ name })(sessionExpiry).pipe(
          Effect.timeout(SPA_RESPONSE_LIMIT),
          inFlight.during,
          Effect.as(ProfileMessage.SucceededSaveProfile()),
          Effect.catchTags({
            AuthClientFailed: () =>
              Effect.succeed(ProfileMessage.FailedSaveProfile({ failure: "Unexpected" })),
            TimeoutError: () =>
              Effect.succeed(ProfileMessage.FailedSaveProfile({ failure: "TimedOut" })),
          }),
        );
    }),
  );
}

const settledUpload = Command.map((outcome: AvatarUploadOutcome) =>
  ProfileMessage.SettledUploadAvatar({ outcome }),
);

const awaitAvatarUpload = AwaitAvatarUpload.make().pipe(settledUpload);

const loadedProfile = (
  { name, email, maybeImageUrl }: typeof SignedInUser.Type,
  isUploadingAvatar: boolean,
): ProfileState =>
  ProfileState.Present({
    loadedName: name,
    nameDraft: name,
    email,
    maybeImageUrl,
    save: Submission.Idle(),
    avatar: submissionWhile(isUploadingAvatar),
    showsRequiredErrors: false,
  });

const ProfileModel = Schema.Struct({ profile: ProfileState });
type ProfileModel = typeof ProfileModel.Type;

const whileLoading = <Next>(model: ProfileModel, next: () => Next): Next | ProfileModel =>
  ProfileState.guards.Loading(model.profile) ? next() : model;

const whilePresent = <Next>(
  model: ProfileModel,
  next: (present: Present) => Next,
): Next | ProfileModel =>
  ProfileState.guards.Present(model.profile) ? next(model.profile) : model;

const whileSubmitting = <Next>(
  model: ProfileModel,
  operation: "save" | "avatar",
  next: (present: Present) => Next,
): Next | ProfileModel =>
  whilePresent(model, (present) => (isSubmitting(present[operation]) ? next(present) : model));

const unlessSubmitting = <Next>(
  model: ProfileModel,
  operation: "save" | "avatar",
  next: (present: Present) => Next,
): Next | ProfileModel =>
  whilePresent(model, (present) => (isSubmitting(present[operation]) ? model : next(present)));

const revised = (present: Present, changes: Partial<Omit<Present, "_tag">>): ProfileModel => ({
  profile: ProfileState.Present({ ...present, ...changes }),
});

const currentCompanyView = <M>(h: Html.H<M>, company: Membership): View.Element<M> =>
  View.build(h.div.class("mb-8 rounded-md border border-border bg-muted/40 p-4 text-sm"), [
    h.p.class("font-medium text-foreground").children("現在の事業所"),
    h.p
      .class("mt-1 text-muted-foreground")
      .children(
        `${company.companyLabel} (${roleLabelJa(company.role)})`,
        h.span.class("ml-2 text-xs").children(orgCodeLabelJa(company.orgCode)),
      ),
  ]);

const profileFormView = (
  h: Html.H<ProfileMessage>,
  present: Present,
): View.Element<ProfileMessage> =>
  formView(h, {
    onSubmit: ProfileMessage.SubmittedProfileForm(),
    layout: "space-y-5",
    children: [
      inputView(h, {
        id: "email",
        label: "メールアドレス",
        type: "email",
        value: present.email,
        submission: Submission.Idle(),
        placeholder: "",
        autocomplete: "email",
        enterKeyHint: "next",
        maybeErrorMessage: Option.none(),
        isDisabled: true,
      }),
      inputView(h, {
        ...NAME_FIELD,
        type: "text",
        value: present.nameDraft,
        onInput: (value) => ProfileMessage.UpdatedName({ value }),
        submission: present.save,
        placeholder: "",
        autocomplete: "name",
        hint: "アプリケーション内で表示される名前です",
        maybeErrorMessage: maybeFieldError(present.showsRequiredErrors, {
          label: NAME_FIELD.label,
          value: present.nameDraft,
        }),
        enterKeyHint: "done",
      }),
      buttonView(h, {
        label: "保存",
        submittingLabel: "保存中…",
        type: "submit",
        look: "primaryInline",
        submission: present.save,
        isBlocked: false,
      }),
    ],
  });

const avatarView = (h: Html.H<ProfileMessage>, present: Present): View.Element<ProfileMessage> =>
  View.build(h.div.class("space-y-3"), [
    h.div.class("text-sm font-medium").children("プロフィール写真"),
    View.build(h.span.class(`${avatarClassNames.root} size-32`), [
      Option.match(present.maybeImageUrl, {
        onNone: () =>
          h.span
            .class(`${avatarClassNames.fallback} text-3xl`)
            .children(present.loadedName.charAt(0).toUpperCase() || "?"),
        onSome: (imageUrl) =>
          View.build(
            h.img
              .attrs({ src: imageUrl, alt: present.loadedName, referrerpolicy: "no-referrer" })
              .class(avatarClassNames.image),
            [],
          ),
      }),
    ]),
    fileInputView(h, {
      id: "avatar-upload",
      label: "画像を変更",
      submittingLabel: "アップロード中…",
      accept: AVATAR_ACCEPT,
      describedBy: "avatar-help",
      submission: present.avatar,
      onSelect: (files) => ProfileMessage.SelectedAvatarFiles({ files }),
    }),
    h.p
      .id("avatar-help")
      .class("text-xs text-muted-foreground")
      .children("PNG / JPEG / WebP, 5\u00a0MB\u00a0まで"),
    maybeAlertTextView(h, maybeRejectedMessage(present.avatar)),
  ]);

const ProfileNoDeps = Html.component({
  name: "Profile",
  props: ProfilePage.props,
  model: ProfileModel,
  message: ProfileMessage,
  events: ProfilePage.events,
}).make({
  init: ($) => $.set({ profile: ProfileState.Loading() }).run(LoadSession.make()),
  update: {
    SucceededLoadSession: ($, { user, isUploadingAvatar }) =>
      whileLoading($.model, () =>
        $.evolve({ profile: loadedProfile(user, isUploadingAvatar) }).run(
          ...(isUploadingAvatar ? [awaitAvatarUpload] : []),
        ),
      ),
    FailedLoadSession: ($) =>
      whileLoading($.model, () => $.evolve({ profile: ProfileState.Unavailable() })),
    UpdatedName: ($, { value }) =>
      unlessSubmitting($.model, "save", (present) =>
        $.evolve(revised(present, { nameDraft: value })),
      ),
    SubmittedProfileForm: ($) =>
      unlessSubmitting($.model, "save", (present) =>
        isBlank(present.nameDraft)
          ? $.evolve(revised(present, { showsRequiredErrors: true })).run(focusField(NAME_FIELD.id))
          : $.evolve(
              revised(present, { save: Submission.Submitting(), showsRequiredErrors: false }),
            ).run(SaveProfile.make({ name: present.nameDraft })),
      ),
    SucceededSaveProfile: ($) =>
      whileSubmitting($.model, "save", (present) =>
        $.evolve(revised(present, { save: Submission.Idle(), loadedName: present.nameDraft })).emit(
          PageEvents.Notified({ tone: "Success", text: "保存しました。" }),
        ),
      ),
    FailedSaveProfile: ($, { failure }) =>
      whileSubmitting($.model, "save", (present) =>
        $.evolve(revised(present, { save: Submission.Idle() })).emit(
          PageEvents.Notified({ tone: "Error", text: SAVE_FAILURE_TEXTS[failure] }),
        ),
      ),
    SelectedAvatarFiles: ($, { files }) =>
      unlessSubmitting($.model, "avatar", (present) =>
        Option.match(Array.head(files), {
          onNone: () => $.model,
          onSome: (file) =>
            $.evolve(revised(present, { avatar: Submission.Submitting() })).run(
              UploadAvatar.make({ file }).pipe(settledUpload),
            ),
        }),
      ),
    SettledUploadAvatar: ($, { outcome }) =>
      whileSubmitting($.model, "avatar", (present) =>
        AvatarUploadOutcome.match(outcome, {
          Saved: ({ imageUrl }) =>
            $.evolve(
              revised(present, { maybeImageUrl: Option.some(imageUrl), avatar: Submission.Idle() }),
            ),
          SentButNotSaved: ({ imageUrl }) =>
            $.evolve(
              revised(present, {
                maybeImageUrl: Option.some(imageUrl),
                avatar: Submission.Rejected({ message: IMAGE_NOT_SAVED }),
              }),
            ),
          NotSent: () =>
            $.evolve(revised(present, { avatar: Submission.Rejected({ message: UPLOAD_FAILED }) })),
        }),
      ),
  },
  view: (h, model) =>
    ProfileState.match(model.profile, {
      Loading: () =>
        View.build(h.div, [
          accountPageHeaderView(h, ...PAGE_TITLE),
          listLoadingStatusView(h, "読み込み中…"),
        ]),
      Unavailable: () =>
        View.build(h.div, [
          accountPageHeaderView(h, ...PAGE_TITLE),
          alertTextView(h, PROFILE_UNAVAILABLE),
        ]),
      Present: (present) =>
        View.build(h.div, [
          accountPageHeaderView(h, ...PAGE_TITLE),
          Option.match(maybeCurrentMembership(h.props.companyMemberships), {
            onNone: () => undefined,
            onSome: (company) => currentCompanyView(h, company),
          }),
          View.build(h.div.class("grid gap-10 md:grid-cols-[1fr_220px]"), [
            profileFormView(h, present),
            avatarView(h, present),
          ]),
          separatorView(h, "my-10"),
          AccountDeletion(h, {}),
        ]),
    }),
});

export const Profile = ProfileNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(
      LoadSession.layer,
      SaveProfile.layer,
      UploadAvatar.layer,
      AwaitAvatarUpload.layer,
    ),
  ),
);
