import { useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { api } from "./api";
import { useSession } from "./session";

/**
 * Loads a workspace endpoint when the screen comes into view, with pull-to-refresh. Errors are
 * kept for the screen to show; nothing is cached across screens (online only, D14).
 */
export function useTenantApi<T>(path: string | null) {
  const { slug } = useSession();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const seq = useRef(0);

  const load = useCallback(
    async (pull = false) => {
      if (!path || !slug) return;
      const n = ++seq.current;
      if (pull) setRefreshing(true);
      try {
        const result = await api<T>(path, { tenant: slug });
        if (n === seq.current) {
          setData(result);
          setError(null);
        }
      } catch (e) {
        if (n === seq.current) setError(e);
      } finally {
        if (n === seq.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [path, slug],
  );

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  return { data, error, loading, refreshing, reload: () => load(true) };
}

/** Sends a workspace request and tracks its progress and error: `{ data }` on success, null on failure. */
export function useTenantAction() {
  const { slug } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const run = useCallback(
    async <T,>(path: string, method: "POST" | "PUT" | "DELETE", body?: unknown): Promise<{ data: T } | null> => {
      if (!slug) return null;
      setBusy(true);
      setError(null);
      try {
        return { data: await api<T>(path, { tenant: slug, method, body }) };
      } catch (e) {
        setError(e);
        return null;
      } finally {
        setBusy(false);
      }
    },
    [slug],
  );
  return { run, busy, error, setError };
}
