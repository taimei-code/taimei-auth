import { inArray } from "drizzle-orm";
import { db } from "../client";
import { company, user } from "../schema";

export const deleteUsersByIds = async (userIds: string[]) => {
  await db.delete(user).where(inArray(user.id, userIds));
};

export const deleteCompaniesByNames = async (names: string[]) => {
  await db.delete(company).where(inArray(company.name, names));
};
