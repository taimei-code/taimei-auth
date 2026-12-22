import { Array, Effect, Layer, Option, Schema, String } from "effect";
import { Command, Component, UiSchema, View } from "effect/ui";
import { Html } from "effect/ui/html";

import { AccountGroup } from "@core/account/account-contract";
import { orgCodeLabelJa } from "@core/company/org-code";
import { roleLabelJa } from "@core/membership/role-label";

import { readSession, signInClient } from "../../auth/sign-in-client";
import { focusField } from "../../shared/focus-field";
import { isBlank, maybeFieldError } from "../../shared/required-field";
import { isSubmitting, maybeRejectedMessage, Submission } from "../../shared/submission";
import { maybeAlertTextView } from "../../shared/ui/alert-text-view";
import { buttonView } from "../../shared/ui/button-view";
import { avatarClassNames } from "../../shared/ui/class-names";
import { fileInputView } from "../../shared/ui/file-input-view";
import { formView } from "../../shared/ui/form-view";
import { inputView } from "../../shared/ui/input-view";
import { AccountDeletion } from "../account-deletion";
import { accountPageHeaderView, separatorView } from "../account-page-header-view";
import { maybeCurrentMembership, type Membership } from "../current-company";
import { PageEvents, ProfilePage } from "../page-contracts";

const SignedInUser = Schema.Struct({
  name: Schema.String,
  email: Schema.String,
  maybeImageUrl: Schema.Option(Schema.String),
});

const ProfileState = UiSchema.TaggedEnum({
  Loading: {},
  Absent: {},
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

export const ProfileMessage = UiSchema.TaggedEnum({
  SucceededLoadSession: { maybeUser: Schema.Option(SignedInUser) },
  FailedLoadSession: {},
  UpdatedName: { value: Schema.String },
  SubmittedProfileForm: {},
  SucceededSaveProfile: {},
  FailedSaveProfile: { message: Schema.String },
  SelectedAvatarFiles: { files: Schema.Array(ChosenFile) },
  SucceededUploadAvatar: { imageUrl: Schema.String },
  FailedUploadAvatar: { maybeImageUrl: Schema.Option(Schema.String), message: Schema.String },
  RequiredSignInAccountDeletion: {},
});
type ProfileMessage = typeof ProfileMessage.Type;

const NAME_FIELD = { id: "name", label: "名前" } as const;

const SAVE_FAILED = "保存に失敗しました。";

const UPLOAD_FAILED = "アップロードに失敗しました";

const AVATAR_ACCEPT = "image/png,image/jpeg,image/webp";

export const AVATAR_UPLOAD_TOKEN_PATH = AccountGroup.endpoints.avatarUploadToken.path;

export class LoadSession extends Command.Service<LoadSession>()("account/LoadSession", {
  success: ProfileMessage,
}) {
  static readonly layer = this.toLayer(() =>
    readSession.pipe(
      Effect.map(({ data }) =>
        ProfileMessage.SucceededLoadSession({
          maybeUser: Option.map(Option.fromNullishOr(data?.user), (user) => ({
            name: user.name,
            email: user.email,
            maybeImageUrl: Option.fromNullishOr(user.image).pipe(Option.filter(String.isNonEmpty)),
          })),
        }),
      ),
      Effect.catchTag("UnknownError", () => Effect.succeed(ProfileMessage.FailedLoadSession())),
    ),
  );
}

export class SaveProfile extends Command.Service<SaveProfile>()("account/SaveProfile", {
  args: { name: Schema.String },
  success: ProfileMessage,
}) {
  static readonly layer = this.toLayer(({ name }) =>
    Effect.tryPromise(() => signInClient.updateUser({ name })).pipe(
      Effect.map(({ error }) =>
        error === null
          ? ProfileMessage.SucceededSaveProfile()
          : ProfileMessage.FailedSaveProfile({ message: error.message ?? SAVE_FAILED }),
      ),
      Effect.catchTag("UnknownError", () =>
        Effect.succeed(ProfileMessage.FailedSaveProfile({ message: SAVE_FAILED })),
      ),
    ),
  );
}

const messageOfUnknown = (cause: unknown): string =>
  cause instanceof Error ? cause.message : UPLOAD_FAILED;

const uploadAvatar = Effect.fnUntraced(function* (file: File) {
  const blob = yield* Effect.tryPromise({
    try: () =>
      import("@vercel/blob/client").then(({ upload }) =>
        upload(file.name, file, { access: "public", handleUploadUrl: AVATAR_UPLOAD_TOKEN_PATH }),
      ),
    catch: (cause) =>
      ProfileMessage.FailedUploadAvatar({
        maybeImageUrl: Option.none(),
        message: messageOfUnknown(cause),
      }),
  });
  const maybeImageUrl = Option.some(blob.url);
  const saved = yield* Effect.tryPromise({
    try: () => signInClient.updateUser({ image: blob.url }),
    catch: (cause) =>
      ProfileMessage.FailedUploadAvatar({ maybeImageUrl, message: messageOfUnknown(cause) }),
  });
  return saved.error === null
    ? ProfileMessage.SucceededUploadAvatar({ imageUrl: blob.url })
    : ProfileMessage.FailedUploadAvatar({
        maybeImageUrl,
        message: saved.error.message ?? "画像の保存に失敗しました",
      });
});

export class UploadAvatar extends Command.Service<UploadAvatar>()("account/UploadAvatar", {
  args: { file: ChosenFile },
  success: ProfileMessage,
}) {
  static readonly layer = this.toLayer(({ file }) =>
    uploadAvatar(file).pipe(Effect.catch(Effect.succeed), Effect.uninterruptible),
  );
}

const loadedProfile = (maybeUser: Option.Option<typeof SignedInUser.Type>): ProfileState =>
  Option.match(maybeUser, {
    onNone: () => ProfileState.Absent(),
    onSome: ({ name, email, maybeImageUrl }) =>
      ProfileState.Present({
        loadedName: name,
        nameDraft: name,
        email,
        maybeImageUrl,
        save: Submission.Idle(),
        avatar: Submission.Idle(),
        showsRequiredErrors: false,
      }),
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
        `${company.companyName} (${roleLabelJa(company.role)})`,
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

export const ProfileNoDeps = Html.component({
  name: "Profile",
  props: ProfilePage.props,
  model: ProfileModel,
  message: ProfileMessage,
  events: ProfilePage.events,
}).make({
  init: ($) => $.set({ profile: ProfileState.Loading() }).run(LoadSession.make()),
  update: {
    SucceededLoadSession: ($, { maybeUser }) =>
      whileLoading($.model, () => $.evolve({ profile: loadedProfile(maybeUser) })),
    FailedLoadSession: ($) =>
      whileLoading($.model, () => $.evolve({ profile: ProfileState.Absent() })),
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
    FailedSaveProfile: ($, { message }) =>
      whileSubmitting($.model, "save", (present) =>
        $.evolve(revised(present, { save: Submission.Idle() })).emit(
          PageEvents.Notified({ tone: "Error", text: message }),
        ),
      ),
    SelectedAvatarFiles: ($, { files }) =>
      unlessSubmitting($.model, "avatar", (present) =>
        Option.match(Array.head(files), {
          onNone: () => $.model,
          onSome: (file) =>
            $.evolve(revised(present, { avatar: Submission.Submitting() })).run(
              UploadAvatar.make({ file }),
            ),
        }),
      ),
    SucceededUploadAvatar: ($, { imageUrl }) =>
      whileSubmitting($.model, "avatar", (present) =>
        $.evolve(
          revised(present, { maybeImageUrl: Option.some(imageUrl), avatar: Submission.Idle() }),
        ),
      ),
    FailedUploadAvatar: ($, { maybeImageUrl, message }) =>
      whileSubmitting($.model, "avatar", (present) =>
        $.evolve(
          revised(present, {
            maybeImageUrl: Option.orElse(maybeImageUrl, () => present.maybeImageUrl),
            avatar: Submission.Rejected({ message }),
          }),
        ),
      ),
    RequiredSignInAccountDeletion: ($) => $.emit(PageEvents.RequiredSignIn()),
  },
  view: (h, model) =>
    ProfileState.match(model.profile, {
      Loading: () => h.div(),
      Absent: () => h.div(),
      Present: (present) =>
        View.build(h.div, [
          accountPageHeaderView(h, "プロフィール", "アカウント情報の表示と編集"),
          Option.match(maybeCurrentMembership(h.props.companyMemberships), {
            onNone: () => undefined,
            onSome: (company) => currentCompanyView(h, company),
          }),
          View.build(h.div.class("grid gap-10 md:grid-cols-[1fr_220px]"), [
            profileFormView(h, present),
            avatarView(h, present),
          ]),
          separatorView(h, "my-10"),
          AccountDeletion(h, {
            onEmit: { RequiredSignIn: () => ProfileMessage.RequiredSignInAccountDeletion() },
          }),
        ]),
    }),
});

export const Profile = ProfileNoDeps.pipe(
  Component.provide(Layer.mergeAll(LoadSession.layer, SaveProfile.layer, UploadAvatar.layer)),
);
