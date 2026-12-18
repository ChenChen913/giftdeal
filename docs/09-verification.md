# 礼金账本重构验收记录

2026-12-18 · [原审查](07-project-review.md) · [规格与自审](08-giftdeal.spec.md) · [接口契约](02-api-contract.md)

本轮基于 e6103bf，在 macOS arm64 使用 Node.js 22.24.0、锁文件依赖、PGlite、PostgreSQL 17.12 和 Playwright Chromium 159.0.8154.6 验证。全部账本使用本地测试或演示数据，短信使用模拟服务。下表是本地结果。

## 可复核的结果

| 检查 | 结果 | 复核方法 |
| --- | --- | --- |
| 首次安装 | 通过 | 从干净副本复制 `.env.example` 为 `.env`，执行 `npm ci`、启动本地库、迁移、写入演示数据、启动开发服务。健康接口返回 `db=up`，登录页 HTTP 200 |
| 静态检查 | 通过 | `npm run typecheck` |
| 单元与服务层 | 117/117，无跳过 | `npm test`，含[账务回归](../tests/ledger-regression.test.ts) |
| 多连接事务 | 通过 | [并发脚本](../tests/postgres-concurrency.ts) 使用独立临时 PostgreSQL 和随机 schema，运行 `npm run test:postgres` |
| 构建与启动 | 生产 4/4，测试 2/2 | 分别构建，再执行 `npm run check:prod-guard` 和 `node scripts/check-prod-guard.mjs test-build` |
| 数据库与接口 | 8 项迁移，差异为空，70/70 | 空库执行 `prisma migrate deploy`，用 `prisma migrate diff` 比对定义，写入演示数据，在测试构建运行 `npm run smoke` |
| 浏览器 | 19/19 | `npm run build:test` 后运行 `npx playwright test`。其中一个用例循环验证全部 24 种视口，计数不重复累加 |

## 逐项验收

- **A　预备入账**　修改先提交时，完成生成收到 1,234.56 元的记录，方向、场景、备注与关联 ID 匹配。旧版本不能再编辑或完成。完成先拿锁时，送出 800 元成功，迟来的编辑返回冲突。两个完成请求只生成一笔。
- **B　归档**　新增流水与归档竞争时，归档回执计数包含先写入的记录。归档后直接新增、经旧预备入账均失败。保留历史对账和原预备，允许仅标完成。待回礼保留历史链接与手动结清入口。
- **C　账本与刷新**　[站内操作测试](../e2e/sync.spec.ts) 使用两本账，分别写入 600 元和 800 元。退出重登、桌面切换、手机切换后核对标题、金额和亲友。另测结清、撤销、同笔改成 888 元、归档及按中文分组检索。
- **D　导出**　JSON v2 回读核对两场事件、参与人数、收送和结清关系。已删除流水的引用置空，归档亲友只保留关联占位。迁移方式见[接口契约](02-api-contract.md)。
- **E　跨页**　服务层用 501 和 2,001 位亲友核对分页、唯一 ID 与查找结果。101 场事件中第 2 页的 600 元计入合计。第 101 笔预备和第 501 笔待回礼均可读取。
- **F　日期与安装**　直接记礼和预备入账按同一日期边界验证，覆盖明年今日、次日、有效和无效闰日。仅标完成不校验无关实际日期。首次安装按上表验证。

## G　界面与视口

[视口矩阵](08-giftdeal.spec.md)与[浏览器用例](../e2e/responsive.spec.ts)共 24 种 CSS 宽高组合，包含 320×568、568×320、860 和 861 像素导航切换边界、2560×1440。每种尺寸验证登录、看板、亲友名录、亲友详情、事件列表、事件详情、待回礼、预备、家庭共享、邀请、隐私弹窗、账本菜单和记礼弹窗，共 312 次布局检查。

使用长姓名、长备注和 99,999.99 元样本，断言页面和关键容器宽度、移动底栏点击位置、菜单打开、弹窗确认按钮、滚动到日期字段及 Esc 关闭。另抽查截图并调整小屏底栏、金额背景对比度和窄屏文字换行。需要复查时，在测试构建后执行以下命令，保存 5 种代表宽度的截图。

```bash
GIFTDEAL_SCREENSHOTS="$PWD/.shots" npx playwright test responsive.spec.ts
```

| 演示账本预览 | 对应操作 |
| --- | --- |
| [桌面首页](screenshots/desktop-dashboard.png) · [手机首页](screenshots/mobile-dashboard.png) | 账本概览、往来册与待办 |
| [登录](screenshots/login.png) · [隐私弹窗](screenshots/privacy-dialog.png) | 登录后默认遮罩，解锁后查看金额与姓名 |
| [亲友对账](screenshots/desktop-reconcile.png) · [待回礼](screenshots/desktop-pending.png) | 核对往来、标记已还或关联还礼 |
| [未来日期记礼](screenshots/record-to-plan.png) · [预备列表](screenshots/desktop-plans.png) | 安排未来礼金，完成入账后计入收支 |

## H　发布边界与建议

本次无需新迁移。发布前应先确认导出消费者可读取 v2。规格及结果随任务分支推送，合并和部署单独处理。回退应用时保留 v2 文件，旧版导出不含事件关联。

- 视口验证只覆盖 Chromium，后续建议在 iOS Safari 与 Android 真机验证软键盘、日期选择器和安全区。
- 多维筛选、金额排序和部分选择器会顺序读取全部分页再渲染。应以目标账本规模测量延迟与内存，必要时下推分组筛选和金额排序。单人对账仍有最近 500 笔的明细限制，JSON 导出上限为 20,000 笔流水。
- 投入长期使用前，应在目标环境验证短信送达、数据库连接池与备份恢复，记录恢复时间和可恢复时间点。此轮没有使用生产环境或真实短信。
