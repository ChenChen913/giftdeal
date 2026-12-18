import { expect, test, type Page } from "@playwright/test";
import { login, unlockPrivacy } from "./helpers";

const sizes = [
  [320, 568],
  [360, 640],
  [375, 667],
  [375, 812],
  [390, 844],
  [393, 852],
  [412, 915],
  [430, 932],
  [568, 320],
  [667, 375],
  [844, 390],
  [600, 900],
  [768, 1024],
  [820, 1180],
  [860, 1024],
  [861, 1024],
  [1024, 768],
  [1180, 820],
  [1280, 720],
  [1366, 768],
  [1440, 900],
  [1536, 864],
  [1920, 1080],
  [2560, 1440],
] as const;
const captures = process.env.GIFTDEAL_SCREENSHOTS;

async function check(page: Page, name: string) {
  const errors = await page.evaluate(() => {
    const root = document.documentElement;
    const list: string[] = [];
    if (root.scrollWidth > innerWidth + 1) list.push("页面宽度 " + root.scrollWidth);
    const selectors =
      ".modal-body,.modal-foot,.modal-head,.ledger-head,.ledger-head-actions,.card-head,.stat-card,.person-row,.contact-row,.mini-row,.login-card,.code-row,.river-card,.pending-actions,.bottomnav,.tl-card,.mobile-ledger-menu,.ledger-card,.member-row,.invite-card";
    for (const el of document.querySelectorAll<HTMLElement>(selectors)) {
      if (!el.offsetWidth) continue;
      const rect = el.getBoundingClientRect();
      if (el.scrollWidth > el.clientWidth + 2 || rect.right > innerWidth + 1 || rect.left < -1) {
        list.push(el.className + " " + el.scrollWidth + "/" + el.clientWidth);
      }
    }
    if (!document.querySelector('[role="dialog"], .mobile-ledger-menu')) {
      for (const link of document.querySelectorAll<HTMLElement>(".bottomnav > *")) {
        if (!link.offsetWidth) continue;
        const { x, y, width, height } = link.getBoundingClientRect();
        if (!link.contains(document.elementFromPoint(x + width / 2, y + height / 2))) {
          list.push("底部导航被遮挡 " + (link.textContent || link.ariaLabel));
        }
      }
    }
    return [...new Set(list)];
  });
  const width = page.viewportSize()!.width;
  expect.soft(errors, width + "px " + name).toEqual([]);
  if (captures && [320, 390, 568, 861, 1440].includes(width)) {
    await page.screenshot({
      path: captures + "/" + name + "-" + width + ".png",
      animations: "disabled",
    });
  }
}

test("24 种视口 · 登录、看板、列表、详情、账本切换和记礼弹窗", async ({ page }) => {
  test.setTimeout(240_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const exceptions: string[] = [];
  page.on("pageerror", (e) => exceptions.push(e.message));
  await page.goto("/login");
  await expect(page.getByRole("button", { name: "获取验证码" })).toBeVisible();
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await check(page, "login");
  }
  await login(page);
  await page.locator(".privacy-toggle:not(.compact)").click();
  await expect(page.getByPlaceholder("请输入隐私密码")).toBeVisible();
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await expect(page.getByRole("button", { name: "解锁" })).toBeInViewport();
    await check(page, "privacy");
  }
  await page.keyboard.press("Escape");
  await unlockPrivacy(page);
  const ledgerId = (await (await page.request.get("/api/v1/me")).json()).data.defaultLedgerId;
  const headers = { "X-Ledger-Id": ledgerId };
  async function post(path: string, data: object) {
    const response = await page.request.post("/api/v1/" + path, { headers, data });
    expect(response.ok(), path).toBeTruthy();
    return (await response.json()).data;
  }
  const event = (
    await post("events", { title: "春日婚宴", scene: "WEDDING", occurredAt: "2025-03-21" })
  ).event;
  const names = [
    "周明远",
    "沈兰",
    "叶和风",
    "苏知夏",
    "陈静",
    "很长的亲友名字用来确认多行布局仍然可以正常地查看明细",
  ];
  const ids: string[] = [];
  for (const [i, name] of names.entries()) {
    const { contact } = await post("contacts", {
      name,
      relationTag: i % 2 ? "FRIEND" : "COLLEAGUE",
    });
    ids.push(contact.id);
    await post("records", {
      contactId: contact.id,
      eventId: event.id,
      direction: i % 2 ? "GIVEN" : "RECEIVED",
      amountCents: [80000, 60000, 120000, 36000, 66000, 9999999][i],
      scene: i % 2 ? "OTHER" : "WEDDING",
      occurredAt: "2025-03-2" + (6 - i),
      note: i === 5 ? "长备注".repeat(30) : "家人聚会",
    });
    if (i < 2)
      await post("plans", {
        contactId: contact.id,
        scene: "WEDDING",
        plannedCents: 100000,
        expectedAt: "2027-01-1" + i,
      });
  }
  const routes = [
    ["/", "home", ".register .contact-row"],
    ["/contacts", "contacts", ".person-row"],
    ["/contacts/" + ids[5], "detail", ".detail .tl-card"],
    ["/events", "events", ".tl-card"],
    ["/events/" + event.id, "event", ".tl-card"],
    ["/pending", "pending", ".pending-row"],
    ["/plans", "plans", ".pending-row"],
    ["/ledger", "ledger", ".member-row"],
  ];
  for (const [url, name, ready] of routes) {
    await page.goto(url);
    await expect(page.locator(ready).first()).toBeVisible();
    await expect(page.locator(".privacy-toggle:not(.compact)")).toHaveClass(/\bon\b/);
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      const mobile = width <= 860;
      await expect(page.locator(mobile ? ".bottomnav" : ".sidebar")).toBeVisible();
      await check(page, name);
      if (name !== "home") continue;
      const trigger = page.locator(mobile ? ".mobile-ledger-trigger" : ".ledger-pill");
      await trigger.click();
      await expect(page.getByRole("link", { name: "管理账本与成员" })).toBeVisible();
      await check(page, "menu");
      await trigger.click();
      await page.locator(mobile ? ".bottomnav-fab" : ".sidebar > .btn-primary").click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await expect(page.getByRole("button", { name: "确认入账" })).toBeInViewport();
      await expect(page.locator(".modal select").first()).toBeVisible();
      await check(page, "record");
      await page.locator(".modal-body").evaluate((el) => (el.scrollTop = el.scrollHeight));
      await expect(page.locator(".modal-body input[type=date]")).toBeInViewport();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
    }
  }
  await page.getByRole("button", { name: "生成邀请链接" }).click();
  const invitation = page.getByText(/\/invite\/[0-9a-f]{32}/);
  await expect(invitation).toBeVisible();
  await page.goto((await invitation.innerText()).match(/\/invite\/[0-9a-f]{32}/)![0]);
  await expect(page.getByRole("button", { name: "进入账本" })).toBeVisible();
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await check(page, "invite");
  }
  expect(exceptions).toEqual([]);
});
