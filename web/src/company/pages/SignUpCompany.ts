import { Array, Effect, Layer, Option, Schema, String } from "effect";
import { Command, Component, UiSchema, UiStruct, View } from "effect/ui";
import { Html } from "effect/ui/html";

import { OrgCodeSchema } from "@core/company/company-contract";

import { authPageCardView } from "../../auth/auth-page-card-view";
import { checkSession } from "../../auth/sign-in-client";
import { SIGN_OUT_FAILED, signOut } from "../../auth/sign-out";
import { transportOutcomeTexts } from "../../shared/failure-message";
import { focusField } from "../../shared/focus-field";
import { isBlank, maybeFieldError } from "../../shared/required-field";
import { contractFailure, messageOnFailure } from "../../shared/spa-contract-failure";
import { SpaHttpClient } from "../../shared/spa-http-client";
import {
  isSubmitting,
  maybeRejectedMessage,
  Submission,
  withoutRejection,
} from "../../shared/submission";
import { maybeAlertTextView } from "../../shared/ui/alert-text-view";
import { buttonView } from "../../shared/ui/button-view";
import { formView } from "../../shared/ui/form-view";
import { fullScreenStatusView } from "../../shared/ui/icon-view";
import { inputView } from "../../shared/ui/input-view";
import { radioFieldsetView } from "../../shared/ui/radio-fieldset-view";
import { orgCodeOptionsIn } from "../org-code-options";

const LoadMembershipsFailure = contractFailure(["Unauthorized"]);

const CreateCompanyFailure = contractFailure(["AlreadyExists", "Unauthorized"]);

const Phase = UiSchema.TaggedEnum({
  Checking: {},
  Editing: {
    name: Schema.String,
    orgCode: OrgCodeSchema,
    creation: Submission,
    signOut: Submission,
    showsRequiredErrors: Schema.Boolean,
  },
});
type Phase = typeof Phase.Type;
type Editing = Extract<Phase, { readonly _tag: "Editing" }>;

export const SignUpCompanyPageMessage = UiSchema.TaggedEnum({
  SucceededCheckSession: { isSignedIn: Schema.Boolean },
  FailedCheckSession: {},
  SucceededLoadMemberships: { isCompanyMember: Schema.Boolean },
  FailedLoadMemberships: { failure: LoadMembershipsFailure },
  UpdatedName: { value: Schema.String },
  SelectedOrgCode: { orgCode: OrgCodeSchema },
  SubmittedCompanyForm: {},
  SucceededCreateCompany: {},
  FailedCreateCompany: { failure: CreateCompanyFailure },
  ClickedSignOut: {},
  SucceededSignOut: {},
  FailedSignOut: {},
});
type Message = typeof SignUpCompanyPageMessage.Type;

export const SignUpCompanyPageEvents = UiSchema.TaggedEnum({
  ConfirmedCompanyMembership: { redirectUrl: Schema.String },
  RequiredSignIn: {},
  SignedOut: {},
});

const NAME_FIELD = { id: "company-name", label: "事業所名" } as const;

const CREATE_FAILED_MESSAGE = "事業所登録に失敗しました";

const CREATE_FAILURE_TEXTS = transportOutcomeTexts(CREATE_FAILED_MESSAGE);

const ORG_CODE_OPTIONS = orgCodeOptionsIn(OrgCodeSchema.literals);

export class CheckSession extends Command.Service<CheckSession>()("company/CheckSession", {
  success: SignUpCompanyPageMessage,
}) {
  static readonly layer = this.toLayer(() =>
    checkSession.pipe(
      Effect.map((isSignedIn) => SignUpCompanyPageMessage.SucceededCheckSession({ isSignedIn })),
      Effect.catchTag("UnknownError", () =>
        Effect.succeed(SignUpCompanyPageMessage.FailedCheckSession()),
      ),
    ),
  );
}

export class LoadMemberships extends Command.Service<LoadMemberships>()("company/LoadMemberships", {
  success: SignUpCompanyPageMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* SpaHttpClient;
      return () =>
        Effect.gen(function* () {
          const { memberships } = yield* client.account.memberships();
          return SignUpCompanyPageMessage.SucceededLoadMemberships({
            isCompanyMember: Array.isReadonlyArrayNonEmpty(memberships),
          });
        }).pipe(
          messageOnFailure({
            failure: LoadMembershipsFailure,
            asUnexpected: [],
            toMessage: (failure) => SignUpCompanyPageMessage.FailedLoadMemberships({ failure }),
          }),
        );
    }),
  );
}

export class CreateCompany extends Command.Service<CreateCompany>()("company/CreateCompany", {
  args: { name: Schema.String, orgCode: OrgCodeSchema },
  success: SignUpCompanyPageMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* SpaHttpClient;
      return ({ name, orgCode }) =>
        Effect.gen(function* () {
          yield* client.company.create({ payload: { name, org_code: orgCode } });
          return SignUpCompanyPageMessage.SucceededCreateCompany();
        }).pipe(
          messageOnFailure({
            failure: CreateCompanyFailure,
            asUnexpected: [],
            toMessage: (failure) => SignUpCompanyPageMessage.FailedCreateCompany({ failure }),
          }),
        );
    }),
  );
}

export class SignOutOfSignup extends Command.Service<SignOutOfSignup>()("company/SignOutOfSignup", {
  success: SignUpCompanyPageMessage,
}) {
  static readonly layer = this.toLayer(() =>
    Effect.promise(() => signOut()).pipe(
      Effect.map((result) =>
        result === "signedOut"
          ? SignUpCompanyPageMessage.SucceededSignOut()
          : SignUpCompanyPageMessage.FailedSignOut(),
      ),
    ),
  );
}

type Model = { readonly phase: Phase };

const startEditing = (): Phase =>
  Phase.Editing({
    name: "",
    orgCode: "PERSONAL",
    creation: Submission.Idle(),
    signOut: Submission.Idle(),
    showsRequiredErrors: false,
  });

const whileChecking = <Next>(model: Model, next: () => Next): Next | Model =>
  Phase.guards.Checking(model.phase) ? next() : model;

const whileEditing = <Next>(model: Model, next: (editing: Editing) => Next): Next | Model =>
  Phase.guards.Editing(model.phase) ? next(model.phase) : model;

const whileEditable = <Next>(model: Model, next: (editing: Editing) => Next): Next | Model =>
  whileEditing(model, (editing) => (isSubmitting(editing.creation) ? model : next(editing)));

const maybeFailureMessageOf = (editing: Editing): Option.Option<string> =>
  Option.orElse(maybeRejectedMessage(editing.creation), () =>
    maybeRejectedMessage(editing.signOut),
  );

const companyFormView = (h: Html.H<Message>, editing: Editing): View.Element<Message> =>
  formView(h, {
    onSubmit: SignUpCompanyPageMessage.SubmittedCompanyForm(),
    layout: "space-y-4",
    ariaLabel: "事業所登録フォーム",
    children: [
      inputView(h, {
        ...NAME_FIELD,
        type: "text",
        value: editing.name,
        onInput: (value) => SignUpCompanyPageMessage.UpdatedName({ value }),
        submission: editing.creation,
        placeholder: "例: 株式会社サンプル / 山田太郎",
        autocomplete: "organization",
        maxLength: 100,
        hint: "法人なら正式社名、個人事業主なら屋号 (なければご自身のお名前)",
        maybeErrorMessage: maybeFieldError(editing.showsRequiredErrors, {
          ...NAME_FIELD,
          value: editing.name,
        }),
        enterKeyHint: "done",
      }),
      radioFieldsetView(h, {
        id: "org-code",
        legend: "事業形態",
        name: "org_code",
        options: ORG_CODE_OPTIONS,
        selected: editing.orgCode,
        onSelect: (orgCode) => SignUpCompanyPageMessage.SelectedOrgCode({ orgCode }),
        isDisabled: isSubmitting(editing.creation),
      }),
      buttonView(h, {
        label: "事業所を作成",
        type: "submit",
        look: "primary",
        submission: editing.creation,
        isBlocked: false,
      }),
      maybeAlertTextView(h, maybeFailureMessageOf(editing)),
    ],
  });

const editingView = (h: Html.H<Message>, editing: Editing): View.Element<Message> =>
  authPageCardView(h, {
    title: "事業所を登録してください",
    description: "taimei では事業所単位で課金 / メンバー管理を行います。",
    width: "md",
    content: [companyFormView(h, editing)],
    outside: [
      buttonView(h, {
        label: "別のアカウントでログインする",
        type: "button",
        look: "smallLink",
        submission: Submission.Idle(),
        isBlocked: false,
        onClick: SignUpCompanyPageMessage.ClickedSignOut(),
      }),
    ],
  });

export const SignUpCompanyPageNoDeps = Html.component({
  name: "SignUpCompanyPage",
  props: Schema.Struct({ redirectUrl: Schema.String }),
  model: Schema.Struct({ phase: Phase }),
  message: SignUpCompanyPageMessage,
  events: SignUpCompanyPageEvents,
}).make({
  init: ($) => $.set({ phase: Phase.Checking() }).run(CheckSession.make()),
  update: {
    SucceededCheckSession: ($, { isSignedIn }) =>
      whileChecking($.model, () =>
        isSignedIn
          ? $.run(LoadMemberships.make())
          : $.emit(SignUpCompanyPageEvents.RequiredSignIn()),
      ),
    FailedCheckSession: ($) => whileChecking($.model, () => $.evolve({ phase: startEditing() })),
    SucceededLoadMemberships: ($, { isCompanyMember }) =>
      whileChecking($.model, () =>
        isCompanyMember
          ? $.emit(
              SignUpCompanyPageEvents.ConfirmedCompanyMembership({
                redirectUrl: $.props.redirectUrl,
              }),
            )
          : $.evolve({ phase: startEditing() }),
      ),
    FailedLoadMemberships: ($, { failure }) =>
      whileChecking($.model, () =>
        failure === "Unauthorized"
          ? $.emit(SignUpCompanyPageEvents.RequiredSignIn())
          : $.evolve({ phase: startEditing() }),
      ),
    UpdatedName: ($, { value }) =>
      whileEditable($.model, (editing) =>
        $.evolve({ phase: UiStruct.evolve(editing, { name: value }) }),
      ),
    SelectedOrgCode: ($, { orgCode }) =>
      whileEditable($.model, (editing) =>
        $.evolve({ phase: UiStruct.evolve(editing, { orgCode }) }),
      ),
    SubmittedCompanyForm: ($) =>
      whileEditable($.model, (editing) => {
        const name = String.trim(editing.name);
        return isBlank(name)
          ? $.evolve({ phase: UiStruct.evolve(editing, { showsRequiredErrors: true }) }).run(
              focusField(NAME_FIELD.id),
            )
          : $.evolve({
              phase: UiStruct.evolve(editing, {
                creation: Submission.Submitting(),
                signOut: withoutRejection,
              }),
            }).run(CreateCompany.make({ name, orgCode: editing.orgCode }));
      }),
    SucceededCreateCompany: ($) =>
      whileEditing($.model, () =>
        $.emit(
          SignUpCompanyPageEvents.ConfirmedCompanyMembership({ redirectUrl: $.props.redirectUrl }),
        ),
      ),
    FailedCreateCompany: ($, { failure }) =>
      whileEditing($.model, (editing) => {
        if (failure === "AlreadyExists") {
          return $.emit(
            SignUpCompanyPageEvents.ConfirmedCompanyMembership({
              redirectUrl: $.props.redirectUrl,
            }),
          );
        }
        if (failure === "Unauthorized") {
          return $.emit(SignUpCompanyPageEvents.RequiredSignIn());
        }
        return $.evolve({
          phase: UiStruct.evolve(editing, {
            creation: Submission.Rejected({ message: CREATE_FAILURE_TEXTS[failure] }),
          }),
        });
      }),
    ClickedSignOut: ($) =>
      whileEditing($.model, (editing) =>
        isSubmitting(editing.signOut)
          ? $.model
          : $.evolve({
              phase: UiStruct.evolve(editing, {
                signOut: Submission.Submitting(),
                creation: withoutRejection,
              }),
            }).run(SignOutOfSignup.make()),
      ),
    SucceededSignOut: ($) =>
      whileEditing($.model, () => $.emit(SignUpCompanyPageEvents.SignedOut())),
    FailedSignOut: ($) =>
      whileEditing($.model, (editing) =>
        $.evolve({
          phase: UiStruct.evolve(editing, {
            signOut: Submission.Rejected({ message: SIGN_OUT_FAILED }),
          }),
        }),
      ),
  },
  view: (h, model) =>
    Phase.match(model.phase, {
      Checking: () => fullScreenStatusView(h, "読み込み中…"),
      Editing: (editing) => editingView(h, editing),
    }),
});

export const SignUpCompanyPage = SignUpCompanyPageNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(
      CheckSession.layer,
      LoadMemberships.layer,
      CreateCompany.layer,
      SignOutOfSignup.layer,
    ),
  ),
);
