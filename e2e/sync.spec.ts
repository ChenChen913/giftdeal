import { expect, test } from "@playwright/test";
import { login, submitLogin, unlockPrivacy, createContact, addRecord, toast } from "./helpers";

test("重登进入默认账本，桌面和手机切换时同步替换金额和名册", async ({ page }) => {
  const phone = await login(page);
  const first = (await (await page.request.get("/api/v1/me")).json()).data.defaultLedgerId;
  const created = await page.request.post("/api/v1/ledgers", { data: { name: "第二本账" } });
  const second = (await created.json()).data.ledger.id;
  for (const [ledgerId, name, amountCents] of [
    [first, "宋一", 60000],
    [second, "沈二", 80000],
  ] as const) {
    const headers = { "X-Ledger-Id": ledgerId };
    const res = await page.request.post("/api/v1/contacts", { headers, data: { name } });
    const contactId = (await res.json()).data.contact.id;
    const record = await page.request.post("/api/v1/records", {
      headers,
      data: {
        contactId,
        amountCents,
        direction: "RECEIVED",
        scene: "WEDDING",
        occurredAt: "2025-03-26",
      },
    });
    expect(record.ok()).toBeTruthy();
  }
  const saved = await page.request.patch("/api/v1/me", { data: { defaultLedgerId: second } });
  expect((await saved.json()).data.defaultLedgerId).toBe(second);
  await page.getByTitle("退出登录").click();
  await expect(page).toHaveURL(/\/login/);
  await submitLogin(page, phone);
  await expect(page.locator("h1")).toHaveText("第二本账");
  await unlockPrivacy(page);
  await page.reload();
  async function check(title: string, amount: string, person: string) {
    await expect(page.locator("h1")).toHaveText(title);
    await expect(page.locator(".balance strong")).toHaveText(amount);
    await expect(page.locator(".register .contact-name")).toHaveText(person);
  }
  await check("第二本账", "¥800", "沈二");
  await page.locator(".ledger-pill").click();
  await page.locator(".desktop-ledger-menu button").filter({ hasText: "我的礼金账本" }).click();
  await check("我的礼金账本", "¥600", "宋一");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator(".mobile-ledger-trigger").click();
  await page.locator(".mobile-ledger-menu button").filter({ hasText: "第二本账" }).click();
  await check("第二本账", "¥800", "沈二");
});

test("结清、撤销、同笔改额及归档后，站内导航无需刷新", async ({ page }) => {
  await login(page);
  await unlockPrivacy(page);
  await createContact(page, "回礼测试");
  await addRecord(page, { amount: 600, contactName: "回礼测试" });
  await expect(toast(page)).toContainText("已记入收礼");
  const badge = page.locator('.sidebar a[href="/pending"] .nav-badge');
  await expect(badge).toHaveText("1");
  await page.locator('.sidebar a[href="/pending"]').click();
  await page.getByRole("button", { name: "标记已还" }).click();
  await expect(page.getByText("人情往来皆已结清")).toBeVisible();
  await expect(badge).toHaveCount(0);
  const home = page.getByRole("link", { name: "首页看板" });
  await home.click();
  await expect(page.getByText("账本里没有待回礼的记录")).toBeVisible();
  const contact = page.locator(".register .contact-row");
  await contact.click();
  await page.getByRole("button", { name: "取消结清" }).click();
  await expect(badge).toHaveText("1");
  await page.getByTitle("编辑这笔礼金").click();
  await page.locator(".modal .amount-input").fill("888");
  await page.getByRole("button", { name: "保存修改" }).click();
  await expect(page.locator(".detail .tl-amount")).toContainText("888");
  await home.click();
  await expect(page.locator(".balance strong")).toHaveText("¥888");
  await expect(page.locator(".home-aside .mini-row").first()).toContainText("888");
  await contact.click();
  await page.getByRole("button", { name: "编辑亲友档案" }).click();
  await page.getByRole("button", { name: "归档亲友" }).click();
  await page.getByRole("button", { name: "确认归档" }).click();
  await expect(page.getByText("已归档 · 只读")).toBeVisible();
  await expect(page.getByTitle("编辑这笔礼金")).toHaveCount(0);
  await expect(page.locator(".person-row")).toHaveCount(0);
  await page.getByRole("button", { name: "查看归档" }).click();
  await expect(page.locator(".person-row")).toContainText("回礼测试");
  await expect(page.locator(".detail .tl-amount")).toContainText("888");
  await page.locator('.sidebar a[href="/pending"]').click();
  await expect(page.getByText("已归档 · 查看往来")).toBeVisible();
  await expect(page.getByText("去记一笔还礼")).toHaveCount(0);
  await page.getByText("已归档 · 查看往来").click();
  await expect(page.locator(".detail .tl-amount")).toContainText("888");
});

test("记礼时新建分组亲友，再按中文分组找到该亲友", async ({ page }) => {
  await login(page);
  await unlockPrivacy(page);
  await page.reload();
  await expect(page.locator(".privacy-toggle:not(.compact)")).toHaveClass(/\bon\b/);
  await page.locator(".home-add").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByPlaceholder("0").fill("200");
  await dialog.getByRole("button", { name: /新增亲友/ }).click();
  await dialog.getByPlaceholder("亲友姓名").fill("林小满");
  await dialog.getByLabel("亲友分组").selectOption({ label: "大学同学" });
  await dialog.getByRole("button", { name: "确认入账" }).click();
  await expect(page.locator(".register .contact-row")).toContainText("大学同学");
  await page.locator(".home-add").click();
  await dialog.getByPlaceholder("搜索亲友姓名、称谓…").fill("大学同学");
  await expect(
    dialog.locator("select").first().locator("option").filter({ hasText: "林小满" }),
  ).toHaveCount(1);
});
