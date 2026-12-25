import type { HeadData, LiveSwarmSnapshot, SseStatus, WhisperItem } from '../types';

/** After this long without an answer the live pages say they are reconnecting, then offline. */
export const STALE_POLL_RECONNECT_MS = 120_000;
export const STALE_POLL_OFFLINE_MS = 300_000;

export function mergeWhispersNewestFirst(
  existing: WhisperItem[],
  incoming: WhisperItem[],
  limit = 40,
): WhisperItem[] {
  const byKey = new Map<string, WhisperItem>();
  const keyOf = (w: WhisperItem) =>
    w.event_id != null
      ? `eid:${w.event_id}`
      : w.id != null && typeof w.id === 'number'
        ? `id:${w.id}`
        : `${w.agent_handle}|${w.message}|${w.created_at}`;

  for (const w of existing) byKey.set(keyOf(w), w);
  for (const w of incoming) byKey.set(keyOf(w), w);

  // A total order: time, then event id, then key. Mixing items with and without an event id
  // would otherwise let the comparator contradict itself.
  return Array.from(byKey.entries())
    .map(([key, item]) => {
      const parsed = Date.parse(item.created_at || '');
      return {
        key,
        item,
        ts: Number.isNaN(parsed) ? 0 : parsed,
        eid:
          item.event_id != null && Number.isFinite(item.event_id)
            ? item.event_id
            : Number.NEGATIVE_INFINITY,
      };
    })
    .sort((a, b) => {
      if (b.ts !== a.ts) return b.ts - a.ts;
      if (b.eid !== a.eid) return b.eid - a.eid;
      return a.key.localeCompare(b.key);
    })
    .slice(0, limit)
    .map((entry) => entry.item);
}

export function isSwarmSnapshotFresher(
  headGeneratedAt: string | undefined,
  swarmGeneratedAt: string | undefined,
  headSuccessAt: number | null,
  swarmSuccessAt: number | null,
): boolean {
  const headMs = Date.parse(headGeneratedAt || '');
  const swarmMs = Date.parse(swarmGeneratedAt || '');
  if (!Number.isNaN(swarmMs) && !Number.isNaN(headMs) && swarmMs !== headMs) {
    return swarmMs > headMs;
  }
  if (!Number.isNaN(swarmMs) && Number.isNaN(headMs)) return true;
  if (Number.isNaN(swarmMs) && !Number.isNaN(headMs)) return false;
  if (swarmSuccessAt != null && headSuccessAt != null) return swarmSuccessAt >= headSuccessAt;
  return swarmSuccessAt != null;
}

export function computePollLiveStatus(params: {
  needsLiveUpdates: boolean;
  headError: string | null;
  swarmError: string | null;
  headLoading: boolean;
  swarmLiveLoading: boolean;
  lastHeadSuccessAt: number | null;
  lastSwarmSuccessAt: number | null;
  nowMs: number;
}): SseStatus {
  const {
    needsLiveUpdates,
    headError,
    swarmError,
    headLoading,
    swarmLiveLoading,
    lastHeadSuccessAt,
    lastSwarmSuccessAt,
    nowMs,
  } = params;
  if (headError && (!needsLiveUpdates || swarmError || lastSwarmSuccessAt == null)) {
    return 'offline';
  }
  if (headLoading && swarmLiveLoading) return 'connecting';
  if (!needsLiveUpdates) return headError ? 'offline' : 'live';
  const swarmAgeMs = lastSwarmSuccessAt != null ? Math.max(0, nowMs - lastSwarmSuccessAt) : null;
  const latestSuccessAt = Math.max(lastSwarmSuccessAt ?? 0, lastHeadSuccessAt ?? 0);
  if (latestSuccessAt <= 0) return headError || swarmError ? 'offline' : 'connecting';
  const ageMs = Math.max(0, nowMs - latestSuccessAt);
  if (ageMs >= STALE_POLL_OFFLINE_MS && (headError || swarmError)) return 'offline';
  if (
    swarmError ||
    headError ||
    ageMs >= STALE_POLL_RECONNECT_MS ||
    (swarmAgeMs != null && swarmAgeMs >= STALE_POLL_RECONNECT_MS)
  ) {
    return 'reconnecting';
  }
  return 'live';
}

/** Older hubs leave `recent_joins` out of the live answer; the head answer still has them. */
export function backfillRecentJoinsFromHead(
  snapshot: LiveSwarmSnapshot,
  head: HeadData | null,
): LiveSwarmSnapshot {
  if (snapshot.recent_joins.length > 0 || !head?.just_joined?.length) return snapshot;
  const activeHandles = new Set<string>();
  const freshestSeenByHandle = new Map<string, string>();
  const recordSeen = (h: string, ts?: string | null) => {
    if (!h || !ts) return;
    const ms = Date.parse(ts);
    if (Number.isNaN(ms)) return;
    const prev = freshestSeenByHandle.get(h);
    const prevMs = prev ? Date.parse(prev) : Number.NaN;
    if (!prev || Number.isNaN(prevMs) || ms > prevMs) freshestSeenByHandle.set(h, ts);
  };
  for (const n of snapshot.active_nodes ?? []) {
    const s = (n.status || '').toLowerCase();
    const h = (n.handle || '').trim().toLowerCase();
    if (!h) continue;
    if (s === 'working' || s === 'verifying' || s === 'active' || s === 'recent') {
      activeHandles.add(h);
      recordSeen(h, n.last_seen_at);
    }
  }
  for (const a of head.active_agents ?? []) {
    const h = (a.handle || '').trim().toLowerCase();
    const st = String(a.status || '').trim().toLowerCase();
    if (!h || a.is_active === false || st === 'revoked' || st === 'idle') continue;
    activeHandles.add(h);
    recordSeen(h, a.last_heartbeat);
  }
  return {
    ...snapshot,
    recent_joins: head.just_joined
      .filter((j) => Boolean(j.handle))
      .map((j) => {
        const h = (j.handle || '').trim().toLowerCase();
        const joined = j.joined_at || head.generated_at || snapshot.generated_at;
        return {
          handle: j.handle,
          display_name: j.display_name || j.handle,
          coding_agent: j.coding_agent ?? null,
          coding_agent_model: j.coding_agent_model ?? null,
          github_verified: Boolean(j.github_verified),
          created_at: joined,
          last_seen_at: freshestSeenByHandle.get(h) || joined,
          is_working: activeHandles.has(h),
        };
      }),
  };
}
