import { and, eq, isNull } from "drizzle-orm";

import type { db } from "@/server/db-drizzle";
import { AppError } from "@/server/http/errors";
import { contact } from "@/server/schema";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** SHARE 与归档 UPDATE 互斥，锁持续到同一事务写入完成。 */
export async function lockActiveContact(tx: Tx, ledgerId: string, id: string) {
  const [active] = await tx.select({ id: contact.id }).from(contact)
    .where(and(eq(contact.id, id), eq(contact.ledgerId, ledgerId), isNull(contact.deletedAt)))
    .for("share");
  if (!active) throw new AppError("NOT_FOUND", undefined, "亲友不存在或已归档，无法新增往来");
}
