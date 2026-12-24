import { Array, Option, String } from "effect";

export type RequiredField = Readonly<{
  id: string;
  label: string;
  value: string;
  isWellFormed?: (value: string) => boolean;
}>;

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+$/;

export const isEmailShaped = (value: string): boolean => EMAIL_SHAPE.test(String.trim(value));

export const isBlank = (value: string): boolean => String.isEmpty(String.trim(value));

export const requiredErrorText = (label: string): string => `${label}を入力してください。`;

const fieldErrorOf = (field: Omit<RequiredField, "id">): Option.Option<string> => {
  if (isBlank(field.value)) {
    return Option.some(requiredErrorText(field.label));
  }
  return field.isWellFormed?.(field.value) === false
    ? Option.some(`${field.label}の形式が正しくありません。`)
    : Option.none();
};

export const maybeFieldError = (
  showsRequiredErrors: boolean,
  field: Omit<RequiredField, "id">,
): Option.Option<string> => (showsRequiredErrors ? fieldErrorOf(field) : Option.none());

export const maybeFirstInvalidField = (
  fields: ReadonlyArray<RequiredField>,
): Option.Option<RequiredField> =>
  Array.findFirst(fields, (field) => Option.isSome(fieldErrorOf(field)));
