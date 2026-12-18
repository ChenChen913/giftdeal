import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import type { PageResult } from "@/lib/types";
import { useLedger } from "./providers";

export function usePagedList<T extends { id: string }, Extra extends object = object>(url: string) {
  const { ledgerId, overview } = useLedger();
  const [result, setResult] = useState<(PageResult<T> & Extra) | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState(false);
  const request = useRef(0);
  const load = useCallback(
    async (page = 1) => {
      if (!ledgerId) return;
      const ticket = ++request.current;
      setBusy(true);
      setError(false);
      try {
        const data = await api<PageResult<T> & Extra>(url + "&page=" + page, { ledgerId });
        if (ticket !== request.current) return;
        setResult((previous) => {
          if (!previous || page === 1) return data;
          const unique = new Map([...previous.items, ...data.items].map((item) => [item.id, item]));
          return { ...data, items: [...unique.values()] };
        });
      } catch {
        if (ticket === request.current) setError(true);
      } finally {
        if (ticket === request.current) setBusy(false);
      }
    },
    [ledgerId, url],
  );
  useEffect(() => {
    setResult(null);
    void load();
    return () => {
      request.current++;
    };
  }, [load, overview]);
  return {
    result,
    items: result?.items ?? [],
    loading: busy && !result,
    busy,
    error,
    more: !!result && result.page * result.pageSize < result.total,
    next: () => void load((result?.page ?? 0) + 1),
  };
}
