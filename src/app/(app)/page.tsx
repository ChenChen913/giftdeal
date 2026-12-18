"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

import { Icon } from "@/components/icons";
import { ContactFilters, useContactFilter } from "@/components/contact-filters";
import { useLedger, usePrivacy } from "@/components/providers";
import { useRecordDialog } from "@/components/record-dialog";
import { Avatar, Donut, Empty, LoadingBlock } from "@/components/ui";
import { allPages, api } from "@/lib/api";
import { formatDate, netStance, SCENE_COLORS } from "@/lib/format";
import { contactGroupLabel } from "@/lib/constants";
import type { Contact, LifeEvent, PageResult, PendingItem, PendingResult, Plan } from "@/lib/types";

type SortKey = "recent" | "pending" | "net";

/** 首页往来册每次渲染的条数，避免几百位亲友一次性铺开 */
const CONTACTS_PAGE_SIZE = 30;

const SORTS: { key: SortKey; label: string }[] = [
  { key: "recent", label: "最近往来" },
  { key: "pending", label: "待回礼优先" },
  { key: "net", label: "差额排序" },
];

export default function DashboardPage() {
  const { ledgerId, currentLedger, overview } = useLedger();
  const { open: openRecord } = useRecordDialog();
  const { money, person } = usePrivacy();

  const [contacts, setContacts] = useState<Contact[]>([]);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [pending, setPending] = useState<PendingItem[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [events, setEvents] = useState<LifeEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortKey>("recent");
  const [visibleCount, setVisibleCount] = useState(CONTACTS_PAGE_SIZE);

  useEffect(() => {
    if (!ledgerId) return;
    let cancelled = false;
    setLoading(true);
    setFailed(false);

    Promise.all([
      allPages<Contact>("/api/v1/contacts?pageSize=500&sort=recent", { ledgerId }),
      api<PendingResult>("/api/v1/pending-returns?pageSize=2", { ledgerId }),
      api<PageResult<Plan>>("/api/v1/plans?status=PLANNED&pageSize=3", { ledgerId }),
      api<PageResult<LifeEvent>>("/api/v1/events?pageSize=3", { ledgerId }),
    ])
      .then(([contactPage, pendingPage, planPage, eventPage]) => {
        if (cancelled) return;
        setContacts(contactPage.items);
        setPending(pendingPage.items);
        setPlans(planPage.items);
        setEvents(eventPage.items);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [ledgerId, overview, retry]);

  const {
    relation,
    setRelation,
    stance: stanceFilter,
    setStance,
    scene,
    setScene,
    timing,
    setTiming,
    filtered: byFilter,
    counts,
    timingCounts,
  } = useContactFilter(contacts);

  const filtered = useMemo(() => {
    const keyword = query.trim();
    const list = keyword
      ? byFilter.filter(
          (item) =>
            item.name.includes(keyword) ||
            contactGroupLabel(item.relationTag)?.includes(keyword) ||
            (item.relationTag ?? "").includes(keyword),
        )
      : [...byFilter];

    if (sort === "recent") {
      list.sort(
        (a, b) =>
          (b.stats.lastRecordAt ?? "").localeCompare(a.stats.lastRecordAt ?? "") ||
          b.stats.recordCount - a.stats.recordCount,
      );
    } else if (sort === "pending") {
      list.sort(
        (a, b) =>
          b.stats.unsettledReceivedCount - a.stats.unsettledReceivedCount ||
          (b.stats.lastRecordAt ?? "").localeCompare(a.stats.lastRecordAt ?? ""),
      );
    } else {
      list.sort((a, b) => b.stats.netCents - a.stats.netCents);
    }

    return list;
  }, [byFilter, query, sort]);

  // 筛选、搜索或排序变化时回到第一页
  useEffect(() => {
    setVisibleCount(CONTACTS_PAGE_SIZE);
  }, [query, sort, relation, stanceFilter, scene, timing]);

  const stance = overview ? netStance(overview.netCents) : null;
  const donutItems = useMemo(() => {
    const breakdown = overview?.sceneBreakdown ?? [];
    const top = breakdown.map((item) => ({
      label: item.sceneLabel,
      value: item.totalCents,
      color: SCENE_COLORS[item.scene],
      count: item.count,
    }));
    return top;
  }, [overview]);

  return (
    <div className="page home-page">
      <header className="ledger-head">
        <div>
          <h1>{currentLedger?.name ?? "我的礼金账本"}</h1>
          <p className="caption">
            {overview?.contactCount ?? 0} 位亲友　·　{overview?.recordCount ?? 0} 笔往来
          </p>
        </div>
        <button className="btn btn-primary home-add" onClick={() => openRecord()}>
          <Icon name="plus" size={18} />
          记一笔礼金
        </button>
      </header>

      <section className="river-card" aria-label="收送概览">
        <div className="balance">
          <div>人情净差额 {stance && <span>{stance.title}</span>}</div>
          <strong>{overview ? money(overview.netCents) : "—"}</strong>
        </div>
        <div className="flow">
          <div>
            <span>累计收到 · {overview?.receivedCount ?? 0} 笔</span>
            <strong>{overview ? money(overview.receivedTotalCents) : "—"}</strong>
          </div>
          <div>
            <span>累计送出 · {overview?.givenCount ?? 0} 笔</span>
            <strong>{overview ? money(overview.givenTotalCents) : "—"}</strong>
          </div>
        </div>
      </section>

      {failed && (
        <button className="btn btn-ghost" onClick={() => setRetry((v) => v + 1)}>
          明细加载失败，点击重试
        </button>
      )}
      <div className="home-columns">
        <section className="card register">
          <div className="card-head">
            <h2 className="section-title">亲友往来册</h2>
            <span className="caption">{filtered.length} 位</span>
            <Link href="/contacts" className="text-link">
              全部对账 <Icon name="chevronRight" size={14} />
            </Link>
          </div>
          <div style={{ padding: "12px 16px 10px" }}>
            <div className="toolbar">
              <div className="search-box">
                <span className="icon">
                  <Icon name="search" size={16} />
                </span>
                <input
                  className="input"
                  placeholder="搜索亲友姓名、称谓…"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </div>
              <div className="tabs">
                {SORTS.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    className={`tab ${sort === item.key ? "on" : ""}`}
                    onClick={() => setSort(item.key)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div style={{ marginTop: 10 }}>
              <ContactFilters
                relation={relation}
                stance={stanceFilter}
                scene={scene}
                onRelation={setRelation}
                onStance={setStance}
                onScene={setScene}
                timing={timing}
                onTiming={setTiming}
                counts={counts}
                timingCounts={timingCounts}
              />
            </div>
          </div>

          {failed ? null : loading ? (
            <LoadingBlock rows={4} />
          ) : filtered.length === 0 ? (
            <Empty
              icon="users"
              title={query ? "没有匹配的亲友" : "账本里还没有亲友"}
              desc={query ? "换个关键词试试" : "记第一笔往来时顺手建一位亲友即可"}
              action={
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => openRecord()}
                >
                  记一笔
                </button>
              }
            />
          ) : (
            <div>
              {filtered.slice(0, visibleCount).map((contact) => (
                <Link key={contact.id} href={`/contacts/${contact.id}`} className="contact-row">
                  <Avatar name={person(contact.name)} size="md" />
                  <div className="contact-main">
                    <div className="contact-name-line">
                      <span className="contact-name">{person(contact.name)}</span>
                      {contact.relationTag ? (
                        <span className="chip chip-neutral">
                          {contactGroupLabel(contact.relationTag)}
                        </span>
                      ) : null}
                      {contact.stats.unsettledReceivedCount > 0 ? (
                        <span className="chip chip-primary hide-mobile">待回礼</span>
                      ) : null}
                      {contact.stats.planCount > 0 ? (
                        <span className="chip chip-amber hide-mobile">
                          预备 {contact.stats.planCount} 笔
                        </span>
                      ) : null}
                    </div>
                    <div className="contact-meta">
                      {contact.stats.recordCount > 0
                        ? `最近往来 ${formatDate(contact.stats.lastRecordAt)} · 共 ${contact.stats.recordCount} 笔`
                        : "暂无往来记录"}
                    </div>
                  </div>
                  <div className="contact-net">
                    <span
                      className="contact-net-value"
                      style={{
                        color:
                          contact.stats.netCents > 0
                            ? "var(--primary)"
                            : contact.stats.netCents < 0
                              ? "var(--secondary)"
                              : "var(--ink-3)",
                      }}
                    >
                      {money(contact.stats.netCents)}
                    </span>
                    <span className="contact-net-hint">
                      {contact.stats.netCents > 0
                        ? "收多于送"
                        : contact.stats.netCents < 0
                          ? "送多于收"
                          : "往来平衡"}
                    </span>
                  </div>
                  <Icon name="chevronRight" size={16} style={{ color: "var(--ink-4)" }} />
                </Link>
              ))}

              {visibleCount < filtered.length ? (
                <div style={{ padding: "12px 16px 16px", textAlign: "center" }}>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setVisibleCount((count) => count + CONTACTS_PAGE_SIZE)}
                  >
                    显示更多（还有 {filtered.length - visibleCount} 位）
                  </button>
                </div>
              ) : null}
            </div>
          )}
        </section>

        <aside className="home-aside">
          <section className="card actions-card">
            <div className="card-head">
              <h2 className="section-title">待回礼</h2>
              <span className="counter">{overview?.pendingReturnCount ?? 0}</span>
              <Link className="text-link" href="/pending">
                查看清单 <Icon name="chevronRight" size={14} />
              </Link>
            </div>
            {pending.map((r) => (
              <Link href={`/contacts/${r.contactId}`} key={r.id} className="mini-row">
                <Avatar name={person(r.contact.name)} size="sm" />
                <div>
                  <b>{person(r.contact.name)}</b>
                  <small>
                    {r.sceneLabel} · {r.daysSince} 天前
                  </small>
                </div>
                <strong>{money(r.amountCents)}</strong>
              </Link>
            ))}
            {!loading && !failed && !pending.length && (
              <p className="mini-empty">账本里没有待回礼的记录</p>
            )}
          </section>
          <section className="card actions-card">
            <div className="card-head">
              <h2 className="section-title">人情预备</h2>
              <Link className="text-link" href="/plans">
                全部预备 <Icon name="chevronRight" size={14} />
              </Link>
            </div>
            {plans.map((r) => (
              <Link href="/plans" key={r.id} className="mini-row">
                <time dateTime={r.expectedAt}>{r.expectedAt.slice(5).replace("-", "/")}</time>
                <div>
                  <b>{person(r.contact.name)}</b>
                  <small>
                    {r.sceneLabel} ·{" "}
                    {r.daysUntil < 0 ? "已过期" : r.daysUntil ? `还有 ${r.daysUntil} 天` : "今天"}
                  </small>
                </div>
                <strong>{money(r.plannedCents)}</strong>
              </Link>
            ))}
            {!loading && !failed && !plans.length && (
              <Link href="/plans" className="mini-empty">
                提前安排下一笔礼金 →
              </Link>
            )}
          </section>
          {events.length > 0 && (
            <section className="card actions-card">
              <div className="card-head">
                <h2 className="section-title">人生大事</h2>
                <Link className="text-link" href="/events">
                  查看全部 <Icon name="chevronRight" size={14} />
                </Link>
              </div>
              {events.map((r) => (
                <Link key={r.id} className="mini-row" href={`/events/${r.id}`}>
                  <Icon name="calendar" size={17} />
                  <div>
                    <b>{r.title}</b>
                    <small>
                      {formatDate(r.occurredAt)} · {r.summary.participantCount} 位亲友
                    </small>
                  </div>
                  <strong>{money(r.summary.receivedTotalCents)}</strong>
                </Link>
              ))}
            </section>
          )}
          <div className="card card-pad">
            <div className="row between" style={{ marginBottom: 14 }}>
              <h3 className="title-sm">礼俗场景分布</h3>
              <span className="caption">全账簿</span>
            </div>

            {donutItems.length === 0 ? (
              <div className="empty" style={{ padding: "20px 0" }}>
                <span className="empty-desc">还没有记录，分布图会随记账自动生成</span>
              </div>
            ) : (
              <div className="donut-wrap">
                <Donut
                  items={donutItems}
                  centerValue={String(overview?.recordCount ?? 0)}
                  centerLabel="笔往来"
                />
                <div className="legend">
                  {donutItems.map((item) => (
                    <div key={item.label} className="legend-row">
                      <span className="legend-swatch" style={{ background: item.color }} />
                      <span className="legend-name">{item.label}</span>
                      <span className="legend-value">{money(item.value)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
