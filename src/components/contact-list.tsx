"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

import { allPages } from "@/lib/api";
import { contactGroupLabel } from "@/lib/constants";
import { formatDate } from "@/lib/format";
import type { Contact } from "@/lib/types";
import { ContactDialog } from "./contact-dialog";
import { ContactFilters, useContactFilter } from "./contact-filters";
import { useLedger, usePrivacy } from "./providers";
import { Avatar, Empty, LoadingBlock } from "./ui";
import { Icon } from "./icons";

type SortKey = "recent" | "pending" | "net";

const SORTS: { key: SortKey; label: string }[] = [
  { key: "recent", label: "最近往来" },
  { key: "pending", label: "待回礼" },
  { key: "net", label: "差额" },
];

export function ContactList({ activeId }: { activeId?: string }) {
  const { ledgerId, overview, refresh } = useLedger();
  const { money, person } = usePrivacy();
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [archived, setArchived] = useState(false);
  const [error, setError] = useState(false);
  const [visible, setVisible] = useState(60);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortKey>("recent");
  const [createOpen, setCreateOpen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    if (!ledgerId) return;
    let cancelled = false;
    setLoading(true);
    setError(false);
    allPages<Contact>("/api/v1/contacts?pageSize=500&sort=recent&archived=" + archived, {
      ledgerId,
    })
      .then((data) => {
        if (cancelled) return;
        setContacts(data.items);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [ledgerId, overview, refreshKey, archived]);

  const {
    relation,
    setRelation,
    stance,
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
      list.sort((a, b) => b.stats.unsettledReceivedCount - a.stats.unsettledReceivedCount);
    } else {
      list.sort((a, b) => b.stats.netCents - a.stats.netCents);
    }
    return list;
  }, [byFilter, query, sort]);

  return (
    <div className="list-panel">
      <div className="list-panel-head">
        <div className="row between">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            aria-pressed={archived}
            onClick={() => setArchived((v) => !v)}
          >
            {archived ? "已归档 · 返回" : "查看归档"}
          </button>
          <div className="row" style={{ gap: 8 }}>
            <span className="caption">{filtered.length} 位</span>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setCreateOpen(true)}
            >
              <Icon name="plus" size={13} />
              新增
            </button>
          </div>
        </div>
        <div className="search-box">
          <span className="icon">
            <Icon name="search" size={16} />
          </span>
          <input
            className="input"
            placeholder="搜索亲友、称谓…"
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

        <ContactFilters
          relation={relation}
          stance={stance}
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

      <div className="list-scroll">
        {error ? (
          <button className="btn btn-ghost" onClick={() => setRefreshKey((k) => k + 1)}>
            加载失败，重试
          </button>
        ) : loading ? (
          <LoadingBlock rows={6} />
        ) : filtered.length === 0 ? (
          <Empty icon="users" title="没有匹配的亲友" desc="换个关键词，或先记一笔往来" />
        ) : (
          filtered.slice(0, visible).map((contact) => (
            <Link
              key={contact.id}
              href={`/contacts/${contact.id}`}
              className={`person-row ${contact.id === activeId ? "active" : ""}`}
            >
              <Avatar name={person(contact.name)} size="md" />
              <div className="person-main">
                <div className="person-name-line">
                  <span className="person-name">{person(contact.name)}</span>
                  {contact.stats.unsettledReceivedCount > 0 ? (
                    <span className="chip chip-primary chip-xs">待回礼</span>
                  ) : null}
                  {contact.stats.planCount > 0 ? (
                    <span className="chip chip-amber chip-xs">预备 {contact.stats.planCount}</span>
                  ) : null}
                </div>
                <div className="person-sub">
                  {contactGroupLabel(contact.relationTag) ?? "未分组"} ·{" "}
                  {contact.stats.recordCount > 0
                    ? `双向往来 ${contact.stats.recordCount} 笔`
                    : "暂无往来"}
                </div>
                <div className="person-sub">{formatDate(contact.stats.lastRecordAt)}</div>
              </div>
              <div className="person-side">
                <span
                  className="person-amount"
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
                <span className="caption">
                  {contact.stats.netCents > 0
                    ? "收多于送"
                    : contact.stats.netCents < 0
                      ? "送多于收"
                      : "平衡"}
                </span>
              </div>
            </Link>
          ))
        )}
        {!error && !loading && visible < filtered.length && (
          <button className="btn btn-ghost btn-block" onClick={() => setVisible((n) => n + 60)}>
            加载更多亲友
          </button>
        )}
      </div>

      <ContactDialog
        open={createOpen}
        ledgerId={ledgerId ?? ""}
        onClose={() => setCreateOpen(false)}
        onSaved={() => void refresh()}
      />
    </div>
  );
}
