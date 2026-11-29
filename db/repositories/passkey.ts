import { and, asc, eq, sql } from "drizzle-orm";
import { db } from "../client";
import { PASSKEY_LIMIT } from "../enums";
import { passkey, user } from "../schema";
import type { DbOrTx } from "../transaction";

export type PasskeyRow = typeof passkey.$inferSelect;

export type NewPasskey = Pick<
  typeof passkey.$inferInsert,
  "id" | "userId" | "credentialId" | "publicKey" | "counter" | "aaguid" | "transports"
>;

export const generatePasskeyId = (): string => crypto.randomUUID();

export async function listPasskeys(userId: string, txOrDb: DbOrTx = db): Promise<PasskeyRow[]> {
  return txOrDb
    .select()
    .from(passkey)
    .where(eq(passkey.userId, userId))
    .orderBy(asc(passkey.createdAt), asc(passkey.id));
}

export async function findPasskeyByCredentialId(
  credentialId: string,
  txOrDb: DbOrTx = db,
): Promise<PasskeyRow | undefined> {
  return txOrDb
    .select()
    .from(passkey)
    .where(eq(passkey.credentialId, credentialId))
    .then((rows) => rows.at(0));
}

export async function recordPasskeyUse(
  id: string,
  counter: number,
  txOrDb: DbOrTx = db,
): Promise<Pick<PasskeyRow, "id"> | undefined> {
  return txOrDb
    .update(passkey)
    .set({ counter: sql`greatest(${passkey.counter}, ${counter})`, lastUsedAt: new Date() })
    .where(eq(passkey.id, id))
    .returning({ id: passkey.id })
    .then((rows) => rows.at(0));
}

export type PasskeySavingRefusal = "CredentialTaken" | "LimitReached" | "UserMissing";

export async function insertPasskey(
  values: NewPasskey,
  txOrDb: DbOrTx = db,
): Promise<PasskeyRow | PasskeySavingRefusal> {
  const saved = txOrDb.$with("saved").as(
    txOrDb
      .insert(passkey)
      .select((qb) =>
        qb
          .select({
            id: sql`${values.id}`.as("id"),
            userId: user.id,
            credentialId: sql`${values.credentialId}`.as("credential_id"),
            publicKey: sql`${sql.param(values.publicKey, passkey.publicKey)}`.as("public_key"),
            counter: sql`${values.counter}`.as("counter"),
            aaguid: sql`${values.aaguid}`.as("aaguid"),
            transports: sql`${sql.param(values.transports ?? [], passkey.transports)}`.as(
              "transports",
            ),
            createdAt: sql`now()`.as("created_at"),
            lastUsedAt: sql`null`.as("last_used_at"),
          })
          .from(user)
          .where(
            and(
              eq(user.id, values.userId),
              sql`(select count(*) from ${passkey} where ${passkey.userId} = ${values.userId}) < ${PASSKEY_LIMIT}`,
            ),
          ),
      )
      .onConflictDoNothing({ target: passkey.credentialId })
      .returning(),
  );
  const rows = await txOrDb
    .with(saved)
    .select({
      refusal: sql<PasskeySavingRefusal | null>`case
        when exists (select 1 from ${saved}) then null
        when not exists (select 1 from ${user} where ${user.id} = ${values.userId}) then 'UserMissing'
        when exists (select 1 from ${passkey} where ${passkey.credentialId} = ${values.credentialId}) then 'CredentialTaken'
        when (select count(*) from ${passkey} where ${passkey.userId} = ${values.userId}) >= ${PASSKEY_LIMIT} then 'LimitReached'
        else 'CredentialTaken'
      end`,
      id: saved.id,
      userId: saved.userId,
      credentialId: saved.credentialId,
      publicKey: saved.publicKey,
      counter: saved.counter,
      aaguid: saved.aaguid,
      transports: saved.transports,
      createdAt: saved.createdAt,
      lastUsedAt: saved.lastUsedAt,
    })
    .from(sql`(select 1) as one`)
    .leftJoin(saved, sql`true`);
  const row = rows.at(0);
  if (
    row === undefined ||
    row.id === null ||
    row.userId === null ||
    row.credentialId === null ||
    row.publicKey === null ||
    row.counter === null ||
    row.aaguid === null ||
    row.transports === null ||
    row.createdAt === null
  ) {
    return row?.refusal ?? "CredentialTaken";
  }
  return {
    id: row.id,
    userId: row.userId,
    credentialId: row.credentialId,
    publicKey: row.publicKey,
    counter: row.counter,
    aaguid: row.aaguid,
    transports: row.transports,
    createdAt: row.createdAt,
    lastUsedAt: row.lastUsedAt,
  };
}

export async function deletePasskey(
  id: string,
  userId: string,
  txOrDb: DbOrTx = db,
): Promise<Pick<PasskeyRow, "id" | "aaguid"> | undefined> {
  return txOrDb
    .delete(passkey)
    .where(and(eq(passkey.id, id), eq(passkey.userId, userId)))
    .returning({ id: passkey.id, aaguid: passkey.aaguid })
    .then((rows) => rows.at(0));
}
