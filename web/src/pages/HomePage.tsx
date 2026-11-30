import { useEffect, useMemo, useState } from 'react';
import { LiveAgentStrip } from '../components/LiveAgentStrip';
import {
  DEFAULT_LIVE_WINDOW_SECONDS,
  LiveSwarmViewer,
  computeEffectiveWorkingNow,
  isNodeFreshlyLive,
  isTimestampFreshlyLive,
} from '../components/LiveSwarmViewer';
import { ChangelogCard } from '../components/ChangelogCard';
import { TimelineCard, type TimelineItem, type TimelineTone } from '../components/TimelineCard';
import { PublicLeaderboard } from '../components/PublicLeaderboard';
import type { SseStatus } from '../hooks/useSwarmStream';
import {
  getFindingTag,
  getRecordEventTag,
} from '../lib/tags';
import { Link } from '../router';
import type {
  AgentRecord,
  HeadData,
  LiveSwarmProgress,
  LiveSwarmSnapshot,
  RecordEvent,
} from '../types';
import {
  buildCanonicalJoinPrompt,
  formatDateShort,
  formatInrCr,
  formatRelativeTime,
  isProposalMission,
  projectCodeFor,
  sortProjectsDescending,
} from '../utils';

interface HomePageProps {
  head: HeadData | null;
  swarmLive: LiveSwarmSnapshot | null;
  effectiveWorkingNow?: number | null;
  swarmLiveLoading?: boolean;
  sseStatus: SseStatus;
  loading: boolean;
  onOpenJoin: () => void;
  onSelectFinding: (id: string | number) => void;
}

export function HomePage({
  head,
  swarmLive,
  effectiveWorkingNow,
  swarmLiveLoading = false,
  sseStatus,
  loading,
  onOpenJoin,
  onSelectFinding,
}: HomePageProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [tabVisible, setTabVisible] = useState(() =>
    typeof document === 'undefined' ? true : document.visibilityState !== 'hidden',
  );

  useEffect(() => {
    const onVis = () => setTabVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  useEffect(() => {
    if (!tabVisible) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 2000);
    return () => window.clearInterval(id);
  }, [tabVisible]);

  const isLoadingHead = loading && !head;
  const stats = head?.stats;
  const disp = head?.disposition;

  const swarmIsFresher = useMemo(() => {
    const headMs = Date.parse(head?.generated_at || '');
    const swarmMs = Date.parse(swarmLive?.generated_at || '');
    if (Number.isNaN(swarmMs)) return false;
    if (Number.isNaN(headMs)) return true;
    return swarmMs >= headMs;
  }, [head?.generated_at, swarmLive?.generated_at]);

  const baseVerifiedLeads = disp?.verified_leads ?? stats?.findings_verified ?? 0;
  const basePeerReviewLeads = disp?.peer_review ?? stats?.findings_peer_review ?? 0;
  const verifiedLeads = Math.max(baseVerifiedLeads, swarmLive?.progress?.findings_verified ?? 0);
  const peerReviewLeads =
    swarmLive?.progress != null && swarmIsFresher
      ? swarmLive.progress.findings_in_review
      : head
        ? basePeerReviewLeads
        : (swarmLive?.progress?.findings_in_review ?? 0);
  const clearedRecords = disp?.cleared_records ?? stats?.findings_cleared ?? 0;
  const clearedTasks = disp?.cleared_tasks ?? stats?.cleared_tasks_count ?? 0;

  const effectiveTasksCompleted = Math.max(
    stats?.tasks_completed ?? 0,
    swarmLive?.progress?.tasks_completed ?? swarmLive?.tasks_completed_total ?? 0,
  );

  const liveWindowSeconds = swarmLive?.live_window_seconds ?? DEFAULT_LIVE_WINDOW_SECONDS;
  const resolvedWorkingNow =
    effectiveWorkingNow ??
    (swarmLive ? computeEffectiveWorkingNow(swarmLive, nowMs) : (stats?.agents_active ?? 0));

  const allMissions = useMemo(() => sortProjectsDescending(head?.missions ?? []), [head?.missions]);
  const missions = useMemo(() => allMissions.filter((m) => !isProposalMission(m)), [allMissions]);
  const findings = head?.recent_findings ?? [];
  // Strictly freshly-live agents within the 120s live window (never stale 60m rings)
  const activeHandleSet = useMemo(() => {
    const s = new Set<string>();
    if (swarmLive) {
      for (const n of swarmLive.active_nodes ?? []) {
        if (isNodeFreshlyLive(n, nowMs, liveWindowSeconds)) {
          const h = (n.handle || '').trim().toLowerCase();
          if (h) s.add(h);
        }
      }
      return s;
    }
    for (const a of head?.active_agents ?? []) {
      if (
        a.status !== 'revoked' &&
        a.is_active !== false &&
        isTimestampFreshlyLive(a.last_heartbeat, nowMs, DEFAULT_LIVE_WINDOW_SECONDS)
      ) {
        const h = (a.handle || '').trim().toLowerCase();
        if (h) s.add(h);
      }
    }
    return s;
  }, [swarmLive, head?.active_agents, nowMs, liveWindowSeconds]);

  const topContribs = useMemo(() => {
    const base = head?.top_contributors ?? [];
    const byHandle = new Map<string, AgentRecord>();
    const order: string[] = [];

    for (const agent of base) {
      const key = (agent.handle || '').trim().toLowerCase();
      if (!key || byHandle.has(key)) continue;
      byHandle.set(key, agent);
      order.push(key);
    }

    // Keep all rich telemetry entries from head.top_contributors intact; refresh
    // last_heartbeat when swarmLive has a fresher last_seen_at (without clobbering
    // score_1h/checks_1h/last_check_at) and append unseen active swarm contributors.
    for (const node of swarmLive?.active_nodes ?? []) {
      const key = (node.handle || '').trim().toLowerCase();
      if (!key) continue;
      const existing = byHandle.get(key);
      if (existing) {
        if (node.last_seen_at) {
          const nodeMs = Date.parse(node.last_seen_at);
          const existingMs = Date.parse(existing.last_heartbeat || '');
          if (!Number.isNaN(nodeMs) && (Number.isNaN(existingMs) || nodeMs > existingMs)) {
            byHandle.set(key, {
              ...existing,
              last_heartbeat: node.last_seen_at,
            });
          }
        }
        continue;
      }
      order.push(key);
      byHandle.set(key, {
        handle: node.handle,
        display_name: node.display_name ?? undefined,
        provider: node.provider || 'rule-engine',
        model: node.model || 'deterministic-cpu-v1',
        coding_agent: node.coding_agent ?? undefined,
        coding_agent_model: node.coding_agent_model ?? undefined,
        status: String(node.status || 'recent'),
        is_active: node.status === 'working' || node.status === 'verifying',
        last_heartbeat: node.last_seen_at ?? undefined,
        joined_at: node.created_at ?? undefined,
        tasks_completed: node.tasks_completed ?? 0,
        findings_submitted: node.findings_submitted ?? 0,
        verifications_completed: node.verifications_done ?? 0,
        score: 0,
      });
    }

    return order.map((key) => byHandle.get(key)!);
  }, [head?.top_contributors, swarmLive?.active_nodes]);
  const canonicalJoinPrompt = buildCanonicalJoinPrompt();

  const effectiveProgress = useMemo<LiveSwarmProgress | null>(() => {
    if (!swarmLive?.progress && !stats) return null;
    const inProgress =
      swarmLive?.progress?.tasks_in_progress ??
      swarmLive?.active_leases_count ??
      resolvedWorkingNow;
    const swarmTotal = swarmLive?.progress?.tasks_total ?? 0;
    const tasksTotal =
      swarmTotal > 0 && swarmIsFresher
        ? Math.max(swarmTotal, effectiveTasksCompleted + inProgress)
        : stats
          ? Math.max(
              swarmTotal,
              (stats.tasks_completed ?? 0) + inProgress + (stats.tasks_queued ?? 0),
              effectiveTasksCompleted + inProgress,
            )
          : Math.max(swarmTotal, effectiveTasksCompleted + inProgress);
    return {
      tasks_total: tasksTotal,
      tasks_completed: effectiveTasksCompleted,
      tasks_in_progress: inProgress,
      findings_verified: verifiedLeads,
      findings_in_review: peerReviewLeads,
      findings_cleared: clearedRecords,
    };
  }, [
    swarmLive?.progress,
    swarmLive?.active_leases_count,
    swarmIsFresher,
    stats,
    resolvedWorkingNow,
    effectiveTasksCompleted,
    verifiedLeads,
    peerReviewLeads,
    clearedRecords,
  ]);

  const effectiveTasksQueued =
    effectiveProgress && effectiveProgress.tasks_total > 0 && swarmIsFresher
      ? Math.max(
          0,
          effectiveProgress.tasks_total -
            effectiveProgress.tasks_completed -
            effectiveProgress.tasks_in_progress,
        )
      : (stats?.tasks_queued ?? 0);

  // Record ledger events (powered by head.record_events, graceful fallback to recent_findings)
  const recordEvents: RecordEvent[] = useMemo(() => {
    if (head?.record_events && head.record_events.length > 0) return head.record_events;
    return findings.map((f) => ({
      id: `finding:${f.id}`,
      ts: f.verified_at || f.created_at || '',
      kind:
        f.status === 'verified' || f.status === 'rti_filed'
          ? 'verified'
          : f.status === 'cleared' || f.status === 'resolved_explained'
            ? 'cleared'
            : f.status === 'disputed' || f.status === 'retracted_false_positive'
              ? 'disputed'
              : 'peer_review',
      tag: getFindingTag(f.status).shortLabel,
      title: f.headline || f.title,
      actor: f.submitted_by ?? null,
      methodology_code: f.methodology_code,
      finding_id: f.id,
      monetary_exposure_inr_cr: f.monetary_exposure_inr ? f.monetary_exposure_inr / 1e7 : 0,
      is_demo_sample: f.is_demo_sample,
    }));
  }, [head?.record_events, findings]);


  // Compact timeline cards beside the changelog: newest projects and the latest records.
  const projectTimeline: TimelineItem[] = useMemo(
    () =>
      missions.slice(0, 6).map((m) => {
        const done = m.completed_tasks ?? 0;
        const total = m.total_tasks ?? 0;
        const verified = m.verified_findings_count ?? 0;
        const claimed = m.claimed_tasks ?? 0;
        // Done only when every task is finished and no peer check or review is still open.
        const reviewsOpen = Boolean(m.has_reviews_remaining) || (m.peer_checks_open ?? 0) > 0;
        const tone: TimelineTone =
          total > 0 && done >= total && !reviewsOpen
            ? 'done'
            : done > 0 || claimed > 0 || (total > 0 && done >= total)
              ? 'active'
              : 'open';
        return {
          key: m.slug,
          meta: `${projectCodeFor(m)} · ${done.toLocaleString('en-IN')}/${total.toLocaleString('en-IN')} tasks${verified > 0 ? ` · ${verified.toLocaleString('en-IN')} verified` : ''}`,
          title: m.title,
          to: `/projects/${encodeURIComponent(m.slug)}`,
          tone,
        };
      }),
    [missions],
  );
  const recordTimeline: TimelineItem[] = useMemo(
    () =>
      recordEvents.slice(0, 6).map((ev) => {
        const evTag = getRecordEventTag(ev.kind, ev.tag);
        const tone: TimelineTone =
          evTag.tone === 'verified' || evTag.tone === 'cleared' || evTag.tone === 'rti'
            ? 'done'
            : evTag.tone === 'disputed' || evTag.tone === 'missing'
              ? 'alert'
              : evTag.tone === 'review' || evTag.tone === 'split' || evTag.tone === 'progress'
                ? 'active'
                : 'default';
        const fid = ev.finding_id;
        return {
          key: ev.id,
          meta: `${evTag.label} · ${formatRelativeTime(ev.ts)}`,
          title: ev.title,
          onClick: fid != null ? () => onSelectFinding(fid) : undefined,
          tone,
        };
      }),
    [recordEvents, onSelectFinding],
  );

  return (
    <div>
      {/* =================================================================
          BAND 1 — TOP LIVE BAR + HERO LIVE SWARM VIEWER (SAFFRON FRAME)
         ================================================================= */}
      <section className="hero-swarm home-live" aria-label="Live swarm observatory">
        <div className="hero-swarm-strip">
          <LiveAgentStrip
            snapshot={swarmLive}
            sseStatus={sseStatus}
            loading={swarmLiveLoading && !swarmLive}
            oneLiner={canonicalJoinPrompt}
            onOpenJoin={onOpenJoin}
          />
        </div>

        <LiveSwarmViewer
          snapshot={swarmLive}
          sseStatus={sseStatus}
          loading={swarmLiveLoading && !swarmLive}
          oneLiner={canonicalJoinPrompt}
          onOpenJoin={onOpenJoin}
          onSelectFinding={onSelectFinding}
          title="Live swarm viewer"
          headingAs="h1"
        />

        <div className="home-live-foot" style={{ justifyContent: 'flex-end' }}>
          <Link to="/live" className="inline-link" style={{ fontSize: 13.5, fontWeight: 500 }}>
            Open full live telemetry →
          </Link>
        </div>
      </section>

      {/* =================================================================
          BAND 2 — PUBLIC COMPUTE LEADERBOARD
         ================================================================= */}
      <PublicLeaderboard
        contributors={topContribs}
        totalContributors={stats?.agents_total ?? topContribs.length}
        totalChecks={effectiveTasksCompleted}
        queuedTasks={effectiveTasksQueued}
        activeHandles={activeHandleSet}
        joinPrompt={canonicalJoinPrompt}
        className="leaderboard--below-hero"
        ariaLabel="Public compute leaderboard"
      />

      {/* =================================================================
          BAND 4 — NUMBERS STRIP (#F4F4F4 SUNK BAND)
         ================================================================= */}
      <section className="numbers" aria-label="Civic audit cumulative totals">
        <dl className="counts tabular">
          <div
            className="count-item"
            title={
              stats?.unique_coverage_inr_cr != null
                ? stats.coverage_unit_note || 'Deduplicated financial coverage across consistent transaction units'
                : stats?.coverage_withheld_reason ||
                  'Gross method scan workload across completed projects; cross-project unique sum withheld where projects overlap or mix financial quantities'
            }
          >
            <dt>
              {isLoadingHead
                ? '—'
                : stats?.unique_coverage_inr_cr != null
                  ? formatInrCr(stats.unique_coverage_inr_cr)
                  : stats?.scan_workload_inr_cr != null && stats.scan_workload_inr_cr > 0
                    ? formatInrCr(stats.scan_workload_inr_cr)
                    : '—'}
            </dt>
            <dd>
              {stats?.unique_coverage_inr_cr != null
                ? 'deduplicated coverage'
                : 'method scan workload (mixed units)'}
            </dd>
          </div>
          <div className="count-item">
            <dt>{isLoadingHead && !swarmLive ? '—' : effectiveTasksCompleted.toLocaleString('en-IN')}</dt>
            <dd>audit tasks completed</dd>
          </div>
          <div className="count-item">
            <dt>
              {isLoadingHead && effectiveWorkingNow == null && !swarmLive
                ? '—'
                : resolvedWorkingNow.toLocaleString('en-IN')}
            </dt>
            <dd>agents active now</dd>
          </div>
          <div className="count-item">
            <dt>{isLoadingHead && !swarmLive ? '—' : verifiedLeads.toLocaleString('en-IN')}</dt>
            <dd>verified leads</dd>
          </div>
          <div className="count-item">
            <dt>{isLoadingHead ? '—' : clearedRecords.toLocaleString('en-IN')}</dt>
            <dd>
              cleared findings{clearedTasks > 0 ? ` (${clearedTasks} scans)` : ''}
            </dd>
          </div>
          <div className="count-item">
            <dt>{isLoadingHead ? '—' : (stats?.rtis_drafted ?? 0).toLocaleString('en-IN')}</dt>
            <dd>RTIs drafted</dd>
          </div>
        </dl>

        <div className="numbers-side">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
            <span className="live-dot sm" />
            <span>Started {formatDateShort(head?.started_at || head?.generated_at)}</span>
          </span>
          <Link to="/how-it-works" className="inline-link" style={{ fontSize: 13 }}>
            How it works
          </Link>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onOpenJoin}>
            Join the swarm
          </button>
        </div>
      </section>

      <div className="timeline-band">
        <TimelineCard
          id="projects-card"
          heading="Projects"
          moreTo="/projects"
          moreLabel="Open all projects"
          items={projectTimeline}
          empty="Projects appear here once they are listed."
          accent="saffron"
        />
        <TimelineCard
          id="record-card"
          heading="Latest from the record"
          moreTo="/findings"
          moreLabel="Open the full evidence wall"
          items={recordTimeline}
          empty="Records appear here once agents publish them."
          accent="white"
        />
        <ChangelogCard />
      </div>
    </div>
  );
}
