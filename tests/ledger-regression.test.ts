import assert from "node:assert/strict";
import test from "node:test";
import { todayDateOnly } from "@/lib/date";
import { contact, lifeEvent, giftPlan, record } from "@/server/schema";
import { completePlanSchema } from "@/server/validators/plan";
import { occurredAtSchema } from "@/server/validators/common";
import { createLedgerFixture } from "./helpers/fixtures";
import { startTestDatabase } from "./helpers/test-db";

const database = await startTestDatabase();
const { db } = await import("@/server/db-drizzle");
const { createRecord, deleteRecord } = await import("@/server/services/record.service");
const { createPlan, completePlan, listPlans, getPlan } =
  await import("@/server/services/plan.service");
const { listContacts, deleteContact } = await import("@/server/services/contact.service");
const { createEvent, listEvents } = await import("@/server/services/event.service");
const { listPendingReturns, getContactSettlement } =
  await import("@/server/services/settlement.service");
const { exportLedger } = await import("@/server/services/export.service");
const common = {
  direction: "RECEIVED",
  scene: "WEDDING",
  occurredAt: "2024-02-29",
  amountCents: 60000,
} as const;
const plan = {
  direction: "GIVEN",
  scene: "WEDDING",
  expectedAt: "2026-03-01",
  plannedCents: 30000,
} as const;
test.after(async () => {
  await db.$client.end();
  await database.close();
});

test("已归档亲友保留对账，不能经旧预备新增流水", async () => {
  const { ctx, contactId } = await createLedgerFixture(db);
  const item = await createPlan(ctx, { contactId, ...plan });
  await createRecord(ctx, { contactId, ...common });
  await deleteContact(ctx, contactId);
  await assert.rejects(completePlan(ctx, item.id, { createRecord: true }), { code: "NOT_FOUND" });
  const old = await getPlan(ctx, item.id);
  assert.equal(old.status, "PLANNED");
  assert.equal(old.contactArchived, true);
  const history = await getContactSettlement(ctx, contactId);
  assert.equal(history.archived, true);
  assert.equal(history.summary.recordCount, 1);
  assert.equal((await completePlan(ctx, item.id, { createRecord: false })).record, null);
  assert.equal(
    (await listContacts(ctx, { page: 1, pageSize: 10, sort: "name", archived: true })).total,
    1,
  );
});

test("导出 v2 的活跃事件、历史占位、结清和软删流水可回读", async () => {
  const { ctx, contactId } = await createLedgerFixture(db);
  const event = await createEvent(ctx, { ...common, title: "婚宴" });
  await createEvent(ctx, { ...common, title: "家宴" });
  const received = await createRecord(ctx, { contactId, ...common, eventId: event.id });
  const given = await createRecord(ctx, {
    contactId,
    ...common,
    direction: "GIVEN",
    settlesRecordId: received.record.id,
  });
  const item = await createPlan(ctx, { contactId, ...plan });
  const done = await completePlan(ctx, item.id, { createRecord: true });
  await deleteRecord(ctx, done.record!.id);
  await deleteContact(ctx, contactId);
  const snapshot = await exportLedger(ctx);
  const data: typeof snapshot = JSON.parse(JSON.stringify(snapshot));
  assert.equal(data.formatVersion, 2);
  assert.equal(data.events.length, 2);
  const rows = data.records.filter((r) => r.eventId === event.id);
  assert.equal(new Set(rows.map((r) => r.contactId)).size, 1);
  assert.equal(
    rows.reduce((sum, r) => sum + r.amountCents, 0),
    60000,
  );
  assert.equal(rows[0].settledByRecordId, given.record.id);
  assert.equal(data.plans[0].recordId, null);
  assert.deepEqual(data.archivedContacts, [{ id: contactId, archived: true }]);
});

test("超过首批的亲友、事件、待回礼和预备可查，统计覆盖所有页", async () => {
  const { ctx, contactId, ledgerId, userId } = await createLedgerFixture(db);
  const shared = { ledgerId, contactId, createdById: userId };
  const date = new Date("2025-01-01");
  const many = (n: number) => Array.from({ length: n }, (_, i) => String(i).padStart(4, "0"));
  for (const start of [0, 500, 1000, 1500]) {
    await db.insert(contact).values(
      many(2000)
        .slice(start, start + 500)
        .map((i) => ({ id: "c" + i, ledgerId, name: "测试" + i })),
    );
    if (start === 0)
      assert.equal(
        (await listContacts(ctx, { page: 2, pageSize: 500, sort: "recent" })).items.length,
        1,
      );
  }
  const ids = new Set<string>();
  for (let page = 1; page <= 5; page++) {
    const data = await listContacts(ctx, { page, pageSize: 500, sort: "recent" });
    assert.equal(data.total, 2001);
    data.items.forEach((c) => ids.add(c.id));
  }
  assert.equal(ids.size, 2001);
  assert.equal(
    (await listContacts(ctx, { q: "测试1999", page: 1, pageSize: 20, sort: "name" })).items[0].id,
    "c1999",
  );
  const first = await createEvent(ctx, { ...common, title: "最早一场" });
  await db
    .insert(lifeEvent)
    .values(many(100).map((id) => ({ id, ledgerId, title: id, occurredAt: date })));
  await createRecord(ctx, { contactId, ...common, eventId: first.id });
  const page = await listEvents(ctx, { page: 1, pageSize: 100 });
  assert.equal(page.total, 101);
  assert.deepEqual(page.totals, { received: 60000, records: 1 });
  assert.equal((await listEvents(ctx, { page: 2, pageSize: 100 })).items[0].id, first.id);
  await db
    .insert(giftPlan)
    .values(many(101).map((id) => ({ id, ...shared, plannedCents: 100, expectedAt: date })));
  assert.equal(
    (await listPlans(ctx, { page: 2, pageSize: 100, status: "PLANNED" })).items[0].id,
    "0100",
  );
  await db
    .insert(record)
    .values(many(500).map((id) => ({ id, ...shared, ...common, occurredAt: date })));
  const pending = await listPendingReturns(ctx, { page: 2, pageSize: 500 });
  assert.equal(pending.items.length, 1);
  assert.equal(pending.summary.totalCount, 501);
});

test("预备入账与直接记礼日期一致，未生成流水时忽略实际日期", () => {
  const [y, m, d] = todayDateOnly().split("-").map(Number);
  const date = (extra: number) =>
    new Date(Date.UTC(y + 1, m - 1, d + extra)).toISOString().slice(0, 10);
  for (const [day, expected] of [
    [date(0), true],
    [date(1), false],
    ["2024-02-29", true],
    ["2023-02-29", false],
  ] as const) {
    assert.equal(occurredAtSchema.safeParse(day).success, expected);
    assert.equal(completePlanSchema.safeParse({ occurredAt: day }).success, expected);
  }
  assert.ok(completePlanSchema.safeParse({ createRecord: false, occurredAt: date(1) }).success);
});
