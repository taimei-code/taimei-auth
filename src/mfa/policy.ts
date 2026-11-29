export type MfaRegistrationStateRow = { readonly verifiedAt: Date | null };

export type MfaRegistrationState<Row> =
  | { readonly _tag: "Unregistered" }
  | { readonly _tag: "Unverified"; readonly row: Row }
  | { readonly _tag: "Enabled"; readonly row: Row };

export type UnverifiedMfaRegistrationState<Row> = Extract<
  MfaRegistrationState<Row>,
  { readonly _tag: "Unverified" }
>;

const UNREGISTERED = { _tag: "Unregistered" } as const;

export const parseMfaRegistrationState = <Row extends MfaRegistrationStateRow>(
  row: Row | undefined,
): MfaRegistrationState<Row> =>
  row === undefined
    ? UNREGISTERED
    : row.verifiedAt === null
      ? { _tag: "Unverified", row }
      : { _tag: "Enabled", row };
