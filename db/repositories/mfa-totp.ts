import { and, asc, count, eq, isNotNull, isNull, lt, type SQL } from "drizzle-orm";
import { db } from "../client";
import { mfaRecoveryCode, mfaTotp } from "../schema";
import { type DbOrTx, type DbTx, firstRow } from "../transaction";

export type MfaTotpRow = typeof mfaTotp.$inferSelect;

export const generateEnrollmentId = (): string => crypto.randomUUID();
export const generateRecoveryCodeId = (index: number): string =>
  `${String(index).padStart(2, "0")}-${crypto.randomUUID()}`;

export const findMfaTotp = async (userId: string, txOrDb: DbOrTx = db) =>
  txOrDb.select().from(mfaTotp).where(eq(mfaTotp.userId, userId)).limit(1).then(firstRow);

export const readMfaVerification = async (userId: string) =>
  db
    .select({ verifiedAt: mfaTotp.verifiedAt })
    .from(mfaTotp)
    .where(eq(mfaTotp.userId, userId))
    .limit(1)
    .then(firstRow);

export const readMfaStatusRow = async (userId: string) =>
  db
    .select({ verifiedAt: mfaTotp.verifiedAt, unusedRecoveryCodes: count(mfaRecoveryCode.id) })
    .from(mfaTotp)
    .leftJoin(
      mfaRecoveryCode,
      and(eq(mfaRecoveryCode.userId, mfaTotp.userId), isNull(mfaRecoveryCode.usedAt)),
    )
    .where(eq(mfaTotp.userId, userId))
    .groupBy(mfaTotp.userId, mfaTotp.verifiedAt)
    .then(firstRow);

export type NewMfaTotpEnrollment = Pick<
  typeof mfaTotp.$inferInsert,
  "userId" | "enrollmentId" | "secretCiphertext" | "secretIv" | "keyVersion"
>;

export const insertMfaTotpEnrollment = async (values: NewMfaTotpEnrollment, txOrDb: DbOrTx = db) =>
  txOrDb
    .insert(mfaTotp)
    .values(values)
    .onConflictDoNothing()
    .returning({ userId: mfaTotp.userId })
    .then((rows) => rows.length === 1);

export const activateMfaTotp = async (userId: string, enrollmentId: string, usedTimestep: number) =>
  db
    .update(mfaTotp)
    .set({ verifiedAt: new Date(), lastUsedTimestep: usedTimestep })
    .where(
      and(
        eq(mfaTotp.userId, userId),
        eq(mfaTotp.enrollmentId, enrollmentId),
        isNull(mfaTotp.verifiedAt),
      ),
    )
    .returning({ userId: mfaTotp.userId })
    .then((rows) => rows.length === 1);

export const consumeTotpTimestep = async ({
  userId,
  enrollmentId,
  timestep,
}: {
  userId: string;
  enrollmentId: string;
  timestep: number;
}) =>
  db
    .update(mfaTotp)
    .set({ lastUsedTimestep: timestep })
    .where(
      and(
        eq(mfaTotp.userId, userId),
        eq(mfaTotp.enrollmentId, enrollmentId),
        isNotNull(mfaTotp.verifiedAt),
        lt(mfaTotp.lastUsedTimestep, timestep),
      ),
    )
    .returning({ userId: mfaTotp.userId })
    .then((rows) => rows.length === 1);

const deleteMfaTotpWhere = async (condition: SQL | undefined, txOrDb: DbOrTx) =>
  txOrDb
    .delete(mfaTotp)
    .where(condition)
    .returning({ userId: mfaTotp.userId })
    .then((rows) => rows.length);

export const deleteMfaTotp = async (userId: string, txOrDb: DbOrTx = db) =>
  deleteMfaTotpWhere(eq(mfaTotp.userId, userId), txOrDb);

export const deleteMfaTotpEnrollment = async (
  { userId, enrollmentId }: { userId: string; enrollmentId: string },
  tx: DbTx,
) =>
  deleteMfaTotpWhere(and(eq(mfaTotp.userId, userId), eq(mfaTotp.enrollmentId, enrollmentId)), tx);

export type NewMfaRecoveryCode = Omit<typeof mfaRecoveryCode.$inferInsert, "usedAt">;

export async function insertRecoveryCodes(
  values: NewMfaRecoveryCode[],
  txOrDb: DbOrTx = db,
): Promise<void> {
  if (values.length === 0) return;
  await txOrDb.insert(mfaRecoveryCode).values(values);
}

export const listUnusedRecoveryCodes = async (userId: string, txOrDb: DbOrTx = db) =>
  txOrDb
    .select({
      id: mfaRecoveryCode.id,
      codeCiphertext: mfaRecoveryCode.codeCiphertext,
      codeIv: mfaRecoveryCode.codeIv,
      keyVersion: mfaRecoveryCode.keyVersion,
    })
    .from(mfaRecoveryCode)
    .where(and(eq(mfaRecoveryCode.userId, userId), isNull(mfaRecoveryCode.usedAt)))
    .orderBy(asc(mfaRecoveryCode.id));

export const consumeRecoveryCode = async (userId: string, id: string) =>
  db
    .update(mfaRecoveryCode)
    .set({ usedAt: new Date() })
    .where(
      and(
        eq(mfaRecoveryCode.id, id),
        eq(mfaRecoveryCode.userId, userId),
        isNull(mfaRecoveryCode.usedAt),
      ),
    )
    .returning({ id: mfaRecoveryCode.id })
    .then((rows) => rows.length === 1);

export const deleteRecoveryCodesByUserId = async (userId: string, txOrDb: DbOrTx = db) =>
  txOrDb
    .delete(mfaRecoveryCode)
    .where(eq(mfaRecoveryCode.userId, userId))
    .returning({ id: mfaRecoveryCode.id })
    .then((rows) => rows.length);
