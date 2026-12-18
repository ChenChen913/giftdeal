/** npm run test:postgres 只接受显式指定的临时测试库，所有数据放入随机 schema。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { Client } from "pg";
import { createLedgerFixture } from "./helpers/fixtures";

const connection = process.env.TEST_POSTGRES_URL;
if (!connection) throw new Error("请指定独立测试库 TEST_POSTGRES_URL");
const schema = "gift_test_" + randomUUID().replaceAll("-", "");
const url = new URL(connection);
url.searchParams.set(
  "options",
  "-c search_path=" + schema + " -c lock_timeout=8000 -c statement_timeout=12000",
);
process.env.DATABASE_URL = url.href;
process.env.DB_POOL_MAX = "5";
const control = new Client({ connectionString: url.href });
const { db } = await import("@/server/db-drizzle");
const { createPlan, completePlan, updatePlan } = await import("@/server/services/plan.service");
const { createRecord } = await import("@/server/services/record.service");
const { deleteContact } = await import("@/server/services/contact.service");
const query = (text: string) => control.query(text);

// 在写入流水前暂停第一个操作，等第二个操作也在等待锁，再按顺序释放。
// 旧行为下后一个操作会直接写入并完成，此时断言失败。
async function race<T, U>(first: () => Promise<T>, second: () => Promise<U>) {
  await query("BEGIN");
  await query("LOCK TABLE record IN SHARE MODE");
  const blocked = async (n: number) => {
    for (let i = 0; i < 200; ++i) {
      const r = await query(`SELECT count(*) FROM pg_locks WHERE NOT granted AND
        pid IN (SELECT pid FROM pg_locks WHERE relation='record'::regclass
          OR relation='gift_plan'::regclass OR relation='contact'::regclass)`);
      if (Number(r.rows[0].count) >= n) return;
      await wait(15);
    }
    assert.fail("写入未按预期等待锁");
  };
  try {
    const a = first();
    void a.catch(() => {});
    await blocked(1);
    const b = second();
    void b.catch(() => {});
    await blocked(2);
    await query("COMMIT");
    return Promise.allSettled([a, b] as const);
  } catch (error) {
    await query("ROLLBACK");
    throw error;
  }
}

await control.connect();
try {
  await query("CREATE SCHEMA " + schema);
  for (const dir of fs
    .readdirSync("prisma/migrations", { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort()) {
    await query(
      fs
        .readFileSync("prisma/migrations/" + dir + "/migration.sql", "utf8")
        .replace('CREATE SCHEMA IF NOT EXISTS "public";', ""),
    );
  }
  const { ctx, contactId } = await createLedgerFixture(db);
  const make = () =>
    createPlan(ctx, {
      contactId,
      direction: "GIVEN",
      scene: "WEDDING",
      expectedAt: "2027-01-01",
      plannedCents: 80000,
    });
  const a = await make();
  const edited = await updatePlan(ctx, a.id, {
    version: a.version,
    plannedCents: 123456,
    direction: "RECEIVED",
    scene: "OTHER",
    note: "新备注",
  });
  assert.notEqual(a.version, edited.version);
  await assert.rejects(completePlan(ctx, a.id, { createRecord: true, version: a.version }), {
    code: "CONFLICT",
  });
  await assert.rejects(updatePlan(ctx, a.id, { version: a.version, note: "旧备注" }), {
    code: "CONFLICT",
  });
  const done = await completePlan(ctx, a.id, { createRecord: true });
  assert.equal(done.record?.amountCents, 123456);
  assert.equal(done.record?.direction, "RECEIVED");
  assert.equal(done.record?.scene, "OTHER");
  assert.equal(done.record?.note, "新备注");
  assert.equal(done.record?.id, done.plan.recordId);
  const b = await make();
  const [completed, lateEdit] = await race(
    () => completePlan(ctx, b.id, { createRecord: true }),
    () => updatePlan(ctx, b.id, { plannedCents: 123456 }),
  );
  assert.equal(completed.status, "fulfilled");
  assert.equal(completed.value.record?.amountCents, 80000);
  assert.equal(lateEdit.status, "rejected");
  assert.equal(lateEdit.reason.code, "CONFLICT");
  const c = await make();
  const twice = await race(
    () => completePlan(ctx, c.id, { createRecord: true }),
    () => completePlan(ctx, c.id, { createRecord: true }),
  );
  assert.deepEqual(
    twice.map((r) => r.status),
    ["fulfilled", "rejected"],
  );
  const add = () =>
    createRecord(ctx, {
      contactId,
      direction: "GIVEN",
      scene: "WEDDING",
      occurredAt: "2026-01-01",
      amountCents: 50000,
    });
  const [created, archived] = await race(add, () => deleteContact(ctx, contactId));
  assert.equal(created.status, "fulfilled");
  assert.equal(archived.status, "fulfilled");
  assert.equal(archived.value.recordCount, 4);
  await assert.rejects(add(), { code: "NOT_FOUND" });
  assert.equal((await query("select count(*) from record")).rows[0].count, "4");
  console.log("PostgreSQL 多连接回归通过，修改、完成、重复提交和归档结果一致");
} finally {
  await db.$client.end();
  await query("DROP SCHEMA IF EXISTS " + schema + " CASCADE");
  await control.end();
}
