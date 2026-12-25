import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, deriveLiveSwarmSnapshot, mergeSseWhispersIntoSnapshot } from '../api/client';
import {
  backfillRecentJoinsFromHead,
  computePollLiveStatus,
  isSwarmSnapshotFresher,
  mergeWhispersNewestFirst,
} from '../lib/hubStatus';
import { computeEffectiveWorkingNow } from '../lib/liveSwarmHelpers';
import { clearResources } from '../lib/resource';
import type { HeadData, LiveSwarmSnapshot, SseStatus, WhisperItem } from '../types';

const POLL_MS = 45_000;

export interface Hub {
  head: HeadData | null;
  headLoading: boolean;
  headError: string | null;
  /** Live activity, taken from whichever of the two endpoints answered last. */
  live: LiveSwarmSnapshot | null;
  liveLoading: boolean;
  whispers: WhisperItem[];
  /** Agents working right now, or null until the hub has answered. */
  workingNow: number | null;
  verifiedCount: number | null;
  status: SseStatus;
  /** Goes up each time the reader asks for everything again. */
  refreshTick: number;
  refresh: () => void;
}

/**
 * The hub's summary and live activity. The summary loads once for every page. The homepage and the
 * live page also poll, but only while the tab is visible.
 */
export function useHub(isLiveRoute: boolean, routeKey: string): Hub {
  const [head, setHead] = useState<HeadData | null>(null);
  const [headLoading, setHeadLoading] = useState(true);
  const [headError, setHeadError] = useState<string | null>(null);
  const [lastHeadSuccessAt, setLastHeadSuccessAt] = useState<number | null>(null);

  const [swarm, setSwarm] = useState<LiveSwarmSnapshot | null>(null);
  const [swarmLoading, setSwarmLoading] = useState(true);
  const [swarmError, setSwarmError] = useState<string | null>(null);
  const [lastSwarmSuccessAt, setLastSwarmSuccessAt] = useState<number | null>(null);

  const [whispers, setWhispers] = useState<WhisperItem[]>([]);
  const [refreshTick, setRefreshTick] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [tabVisible, setTabVisible] = useState(() =>
    typeof document === 'undefined' ? true : document.visibilityState !== 'hidden',
  );

  // Only the newest request of each kind may write its answer.
  const headSeq = useRef(0);
  const swarmSeq = useRef(0);
  const headAbort = useRef<AbortController | null>(null);
  const swarmAbort = useRef<AbortController | null>(null);
  const headSuccessAt = useRef<number | null>(null);
  const swarmSuccessAt = useRef<number | null>(null);
  const headAttemptAt = useRef<number | null>(null);
  const swarmAttemptAt = useRef<number | null>(null);

  const fetchHead = useCallback(async () => {
    const seq = ++headSeq.current;
    headAbort.current?.abort();
    const controller = new AbortController();
    headAbort.current = controller;
    headAttemptAt.current = Date.now();
    const isCurrent = () => seq === headSeq.current && !controller.signal.aborted;
    try {
      const data = await api.getHead({ signal: controller.signal });
      if (!isCurrent()) return;
      const now = Date.now();
      headSuccessAt.current = now;
      setHead(data);
      setHeadError(null);
      setLastHeadSuccessAt(now);
      setWhispers((prev) => mergeWhispersNewestFirst(prev, data.whispers, 40));
    } catch (err) {
      if (isCurrent()) setHeadError(err instanceof Error ? err.message : 'The hub did not answer.');
    } finally {
      if (isCurrent()) setHeadLoading(false);
    }
  }, []);

  const fetchSwarm = useCallback(async () => {
    const seq = ++swarmSeq.current;
    swarmAbort.current?.abort();
    const controller = new AbortController();
    swarmAbort.current = controller;
    swarmAttemptAt.current = Date.now();
    const isCurrent = () => seq === swarmSeq.current && !controller.signal.aborted;
    try {
      const snapshot = await api.getSwarmLive({ signal: controller.signal });
      if (!isCurrent()) return;
      const now = Date.now();
      swarmSuccessAt.current = now;
      setSwarm(snapshot);
      setSwarmError(null);
      setLastSwarmSuccessAt(now);
    } catch (err) {
      if (isCurrent()) setSwarmError(err instanceof Error ? err.message : 'Live activity did not load.');
    } finally {
      if (isCurrent()) setSwarmLoading(false);
    }
  }, []);

  useEffect(() => {
    const onVisibility = () => setTabVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  useEffect(
    () => () => {
      headAbort.current?.abort();
      swarmAbort.current?.abort();
    },
    [],
  );

  useEffect(() => {
    void fetchHead();
  }, [fetchHead]);

  useEffect(() => {
    if (isLiveRoute && swarmAttemptAt.current == null) void fetchSwarm();
  }, [isLiveRoute, fetchSwarm]);

  // Poll while a live page is on screen, and catch up at once when the reader comes back to it.
  useEffect(() => {
    if (!isLiveRoute || !tabVisible) return;
    const now = Date.now();
    const swarmAt = swarmSuccessAt.current ?? swarmAttemptAt.current;
    if (swarmAt != null && now - swarmAt >= POLL_MS) void fetchSwarm();
    const headAt = headSuccessAt.current ?? headAttemptAt.current;
    const headMaxAge = headSuccessAt.current != null ? POLL_MS * 2 : POLL_MS;
    if (headAt != null && now - headAt >= headMaxAge) void fetchHead();
    let ticks = 0;
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      ticks += 1;
      void fetchSwarm();
      if (ticks % 2 === 0) void fetchHead();
    }, POLL_MS);
    return () => window.clearInterval(interval);
  }, [isLiveRoute, tabVisible, fetchSwarm, fetchHead]);

  const swarmIsFresher = useMemo(
    () =>
      isSwarmSnapshotFresher(head?.generated_at, swarm?.generated_at, lastHeadSuccessAt, lastSwarmSuccessAt),
    [head?.generated_at, swarm?.generated_at, lastHeadSuccessAt, lastSwarmSuccessAt],
  );

  const live = useMemo<LiveSwarmSnapshot | null>(() => {
    const fromSwarm = () =>
      swarm ? backfillRecentJoinsFromHead(mergeSseWhispersIntoSnapshot(swarm, whispers), head) : null;
    if (swarm && (!swarmError || !head || swarmIsFresher)) return fromSwarm();
    return head ? deriveLiveSwarmSnapshot(head, whispers) : fromSwarm();
  }, [swarm, swarmError, swarmIsFresher, head, whispers]);

  const workingNow = useMemo<number | null>(() => {
    if (live) return computeEffectiveWorkingNow(live, nowMs);
    return head ? head.stats.agents_active : null;
  }, [live, head, nowMs]);

  // "Working now" expires by the clock, so keep the clock moving while the number is on screen.
  const needsClock = tabVisible && (isLiveRoute || (workingNow ?? 0) > 0);
  useEffect(() => {
    if (!tabVisible) return;
    setNowMs(Date.now());
  }, [routeKey, tabVisible]);
  useEffect(() => {
    if (!needsClock) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 10_000);
    return () => window.clearInterval(id);
  }, [needsClock]);

  const headVerified = head?.stats.findings_verified ?? null;
  // A live answer without this count arrives as 0. The summary knows better.
  const swarmVerified = live?.progress?.findings_verified || null;
  const verifiedCount =
    headVerified != null && swarmVerified != null
      ? swarmIsFresher && !swarmError
        ? swarmVerified
        : headVerified
      : (swarmVerified ?? headVerified);

  const refresh = useCallback(() => {
    clearResources();
    void fetchHead();
    void fetchSwarm();
    setRefreshTick((n) => n + 1);
  }, [fetchHead, fetchSwarm]);

  return {
    head,
    headLoading,
    headError,
    live,
    liveLoading: swarmLoading && !live,
    whispers,
    workingNow,
    verifiedCount,
    status: computePollLiveStatus({
      needsLiveUpdates: isLiveRoute,
      headError,
      swarmError,
      headLoading,
      swarmLiveLoading: swarmLoading,
      lastHeadSuccessAt,
      lastSwarmSuccessAt,
      nowMs,
    }),
    refreshTick,
    refresh,
  };
}
