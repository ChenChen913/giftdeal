import { and, count, eq, ilike, inArray, isNull, isNotNull, ne, or, asc, sql } from "drizzle-orm";

import { CONTACT_GROUPS, CONTACT_GROUP_LABELS } from "@/lib/constants";
import { AppError, isUniqueConstraintError } from "@/server/http/errors";
import { contactToDto, emptyContactStats, type ContactDto } from "@/server/mappers/contact.mapper";
import { db } from "@/server/db-drizzle";
import type { LedgerContext } from "@/server/guards/ledger";
import { contact, record } from "@/server/schema";
import type { CreateContactInput, UpdateContactInput } from "@/server/validators/contact";
import { contactStatsMap } from "./stats.service";

function duplicateNameError() {
  return new AppError("CONTACT_NAME_DUPLICATE");
}

/** Prisma 的 @default(cuid()) 是客户端生成，数据库没有默认值，插入时需显式给 id */
function newId(): string {
  return crypto.randomUUID();
}

async function assertNameAvailable(
  ledgerId: string,
  name: string,
  excludeContactId?: string,
): Promise<void> {
  const conditions = [
    eq(contact.ledgerId, ledgerId),
    eq(contact.name, name),
    isNull(contact.deletedAt),
  ];
  if (excludeContactId) conditions.push(ne(contact.id, excludeContactId));

  const existing = await db
    .select({ id: contact.id })
    .from(contact)
    .where(and(...conditions))
    .limit(1);
  if (existing.length > 0) throw duplicateNameError();
}

export async function listContacts(
  ctx: LedgerContext,
  input: {
    q?: string;
    archived?: boolean;
    sort: "recent" | "name";
    page: number;
    pageSize: number;
  },
) {
  const conditions = [
    eq(contact.ledgerId, ctx.ledgerId),
    input.archived ? isNotNull(contact.deletedAt) : isNull(contact.deletedAt),
  ];
  if (input.q) {
    const pattern = "%" + input.q.replace(/[\\%_]/g, "\\\\$&") + "%";
    const keyword = input.q;
    const labels = CONTACT_GROUPS.filter((group) => CONTACT_GROUP_LABELS[group].includes(keyword));
    const match = or(
      ilike(contact.name, pattern),
      ilike(contact.relationTag, pattern),
      labels.length ? inArray(contact.relationTag, labels) : undefined,
    );
    if (match) conditions.push(match);
  }
  const where = and(...conditions);
  const last = db
    .select({
      person: record.contactId,
      day: sql<Date>`max(${record.occurredAt})`.as("last_day"),
    })
    .from(record)
    .where(and(eq(record.ledgerId, ctx.ledgerId), isNull(record.deletedAt)))
    .groupBy(record.contactId)
    .as("last_gift");
  const order =
    input.sort === "recent"
      ? [sql`${last.day} desc nulls last`, asc(contact.name), asc(contact.id)]
      : [asc(contact.name), asc(contact.id)];
  const [totalRows, rows] = await Promise.all([
    db.select({ n: count() }).from(contact).where(where),
    db
      .select({ person: contact })
      .from(contact)
      .leftJoin(last, eq(last.person, contact.id))
      .where(where)
      .orderBy(...order)
      .offset((input.page - 1) * input.pageSize)
      .limit(input.pageSize),
  ]);
  const stats = await contactStatsMap(
    ctx.ledgerId,
    rows.map((row) => row.person.id),
  );
  const items = rows.map(({ person }) =>
    contactToDto(
      input.archived ? { ...person, phone: null, note: null } : person,
      stats.get(person.id) ?? emptyContactStats(),
    ),
  );
  return { items, total: Number(totalRows[0]?.n ?? 0), truncated: false };
}

export async function getContact(ctx: LedgerContext, contactId: string): Promise<ContactDto> {
  const rows = await db
    .select()
    .from(contact)
    .where(
      and(eq(contact.id, contactId), eq(contact.ledgerId, ctx.ledgerId), isNull(contact.deletedAt)),
    )
    .limit(1);
  const row = rows[0];
  if (!row) throw new AppError("NOT_FOUND");

  const statsMap = await contactStatsMap(ctx.ledgerId, [row.id]);
  return contactToDto(row, statsMap.get(row.id) ?? emptyContactStats());
}

export async function createContact(
  ctx: LedgerContext,
  input: CreateContactInput,
): Promise<ContactDto> {
  await assertNameAvailable(ctx.ledgerId, input.name);

  try {
    const inserted = await db
      .insert(contact)
      .values({
        id: newId(),
        ledgerId: ctx.ledgerId,
        name: input.name,
        relationTag: input.relationTag ?? null,
        phone: input.phone ?? null,
        note: input.note ?? null,
      })
      .returning();
    return contactToDto(inserted[0], emptyContactStats());
  } catch (error) {
    // 并发下部分唯一索引兜底
    if (isUniqueConstraintError(error)) throw duplicateNameError();
    throw error;
  }
}

export async function updateContact(
  ctx: LedgerContext,
  contactId: string,
  input: UpdateContactInput,
): Promise<ContactDto> {
  const existing = await db
    .select({ id: contact.id })
    .from(contact)
    .where(
      and(eq(contact.id, contactId), eq(contact.ledgerId, ctx.ledgerId), isNull(contact.deletedAt)),
    )
    .limit(1);
  if (existing.length === 0) throw new AppError("NOT_FOUND");

  if (input.name !== undefined) {
    await assertNameAvailable(ctx.ledgerId, input.name, contactId);
  }

  try {
    const updated = await db
      .update(contact)
      .set({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.relationTag !== undefined ? { relationTag: input.relationTag } : {}),
        ...(input.phone !== undefined ? { phone: input.phone } : {}),
        ...(input.note !== undefined ? { note: input.note } : {}),
        updatedAt: new Date(),
      })
      // 账本与软删条件一起进 WHERE：并发删除后不会被这次更新写回
      .where(
        and(
          eq(contact.id, contactId),
          eq(contact.ledgerId, ctx.ledgerId),
          isNull(contact.deletedAt),
        ),
      )
      .returning();

    const row = updated[0];
    if (!row) throw new AppError("NOT_FOUND");
    const statsMap = await contactStatsMap(ctx.ledgerId, [row.id]);
    return contactToDto(row, statsMap.get(row.id) ?? emptyContactStats());
  } catch (error) {
    if (isUniqueConstraintError(error)) throw duplicateNameError();
    throw error;
  }
}

/** 软删除联系人：其礼金记录全部保留，仍计入账本统计与按人对账 */
export async function deleteContact(ctx: LedgerContext, contactId: string) {
  const existing = await db
    .select({ id: contact.id })
    .from(contact)
    .where(
      and(eq(contact.id, contactId), eq(contact.ledgerId, ctx.ledgerId), isNull(contact.deletedAt)),
    )
    .limit(1);
  if (existing.length === 0) throw new AppError("NOT_FOUND");

  // 同一事务里完成软删与计数，避免读到中间状态
  const counted = await db.transaction(async (tx) => {
    const removed = await tx
      .update(contact)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(
        and(
          eq(contact.id, contactId),
          eq(contact.ledgerId, ctx.ledgerId),
          isNull(contact.deletedAt),
        ),
      )
      .returning({ id: contact.id });
    if (removed.length === 0) throw new AppError("NOT_FOUND");

    return tx
      .select({ n: count() })
      .from(record)
      .where(
        and(
          eq(record.ledgerId, ctx.ledgerId),
          eq(record.contactId, contactId),
          isNull(record.deletedAt),
        ),
      );
  });

  return { deleted: true, recordCount: Number(counted[0]?.n ?? 0) };
}
