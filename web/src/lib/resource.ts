import { useCallback, useEffect, useRef, useState } from 'react';

interface CacheEntry {
  value: unknown;
  at: number;
}

const LIMIT = 60;
const cache = new Map<string, CacheEntry>();

function readCache<T>(key: string | null): { value: T; at: number } | null {
  if (!key) return null;
  const hit = cache.get(key);
  return hit ? { value: hit.value as T, at: hit.at } : null;
}

function writeCache(key: string, value: unknown): void {
  cache.delete(key);
  cache.set(key, { value, at: Date.now() });
  while (cache.size > LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

/** Forget everything, so a retry after an outage does not show old answers. */
export function clearResources(): void {
  cache.clear();
}

interface State<T> {
  key: string | null;
  data: T | null;
  /** The data belongs to an earlier key and is only standing in while the new one loads. */
  isPrevious: boolean;
  loading: boolean;
  error: string | null;
  status: number | null;
}

export interface Resource<T> {
  data: T | null;
  /** True while a request is running, whether or not there is something to show meanwhile. */
  loading: boolean;
  isPrevious: boolean;
  error: string | null;
  /** HTTP status of a failed request, when the hub answered at all. */
  status: number | null;
  retry: () => void;
}

interface Options {
  /** A cached answer younger than this is used without asking the hub again. */
  maxAgeMs?: number;
  /** Keep showing the last answer while the next one loads, for paging and filters. */
  keepPrevious?: boolean;
}

/**
 * Loads one answer from the hub and remembers it, so going back to a page shows it at once.
 * Pass a null key to load nothing.
 */
export function useResource<T>(
  key: string | null,
  load: (signal: AbortSignal) => Promise<T>,
  { maxAgeMs = 60_000, keepPrevious = false }: Options = {},
): Resource<T> {
  const loadRef = useRef(load);
  loadRef.current = load;
  const forced = useRef(false);
  const [attempt, setAttempt] = useState(0);

  const start = (previous: State<T> | null): State<T> => {
    const hit = readCache<T>(key);
    const standIn = !hit && keepPrevious && previous ? previous.data : null;
    return {
      key,
      data: hit ? hit.value : standIn,
      isPrevious: !hit && standIn !== null,
      loading: key !== null && (!hit || Date.now() - hit.at >= maxAgeMs),
      error: null,
      status: null,
    };
  };

  const [state, setState] = useState<State<T>>(() => start(null));
  // When the key changes, answer from the cache in the same render instead of one frame later.
  const current = state.key === key ? state : start(state);

  useEffect(() => {
    const isForced = forced.current;
    forced.current = false;
    const hit = readCache<T>(key);
    const isFresh = Boolean(hit && Date.now() - hit.at < maxAgeMs);
    setState((prev) => {
      if (prev.key !== key) return start(prev);
      return isForced ? { ...prev, loading: true, error: null, status: null } : prev;
    });
    if (key === null || (isFresh && !isForced)) return undefined;
    const controller = new AbortController();
    loadRef.current(controller.signal).then(
      (value) => {
        if (controller.signal.aborted) return;
        writeCache(key, value);
        setState({ key, data: value, isPrevious: false, loading: false, error: null, status: null });
      },
      (err: unknown) => {
        if (controller.signal.aborted) return;
        const status = (err as { status?: unknown } | null)?.status;
        setState((prev) => ({
          ...(prev.key === key ? prev : start(prev)),
          loading: false,
          error: err instanceof Error ? err.message : 'The hub did not answer.',
          status: typeof status === 'number' ? status : null,
        }));
      },
    );
    return () => controller.abort();
    // `start` only reads the key and the options, which are listed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt, maxAgeMs, keepPrevious]);

  const retry = useCallback(() => {
    forced.current = true;
    setAttempt((n) => n + 1);
  }, []);

  return {
    data: current.data,
    loading: current.loading,
    isPrevious: current.isPrevious,
    error: current.error,
    status: current.status,
    retry,
  };
}
