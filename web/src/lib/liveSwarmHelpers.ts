import { normalizeHandle } from '../components/GitHubAvatar';

/* =========================================================================
   Shared Live Swarm Snapshot Types (aligned with GET /api/swarm/live)
   ========================================================================= */

export type LiveSwarmNodeStatus = 'working' | 'verifying' | 'recent' | 'idle';

export type LiveSwarmRole =
  | 'auditor'
  | 'verifier'
  | 'peer_verifier'
  | 'adjudicator'
  | 'discoverer'
  | 'reader'
  | 'synthesizer'
  | string
  | null;

export interface ModelUsageSummary {
  coding_agent?: string | null;
  coding_agent_model?: string | null;
  provider?: string | null;
  model?: string | null;
  checks?: number;
  active?: boolean;
}

export interface LiveSwarmNode {
  instance_id?: string | null;
  agent_id?: string | null;
  worker_index?: number | null;
  active_instances_for_handle?: number | null;
  active_agents_count?: number;
  models_used?: ModelUsageSummary[];
  handle: string;
  display_name?: string | null;
  status: LiveSwarmNodeStatus | string;
  role?: LiveSwarmRole;
  coding_agent?: string | null;
  coding_agent_model?: string | null;
  provider?: string | null;
  model?: string | null;
  current_task_id?: string | number | null;
  current_task_title?: string | null;
  current_project_slug?: string | null;
  current_task_kind?: string | null;
  progress_pct?: number | null;
  latest_whisper?: string | null;
  tasks_completed?: number;
  verifications_done?: number;
  verifications_confirmed?: number;
  findings_submitted?: number;
  score?: number;
  score_10m?: number;
  score_1h?: number;
  score_24h?: number;
  score_today?: number;
  checks_10m?: number;
  checks_1h?: number;
  checks_today?: number;
  github_verified?: boolean;
  github_verified_at?: string | null;
  last_seen_at?: string | null;
  created_at?: string | null;
}

export interface LiveRecentJoin {
  handle: string;
  display_name?: string | null;
  coding_agent?: string | null;
  coding_agent_model?: string | null;
  provider?: string | null;
  model?: string | null;
  github_verified?: boolean;
  created_at: string;
  last_seen_at?: string | null;
  is_working?: boolean;
}

export interface LiveSwarmWhisper {
  id?: string | number;
  event_type?: string | null;
  handle: string;
  instance_id?: string | null;
  coding_agent?: string | null;
  coding_agent_model?: string | null;
  role?: LiveSwarmRole;
  task_id?: string | number | null;
  project_slug?: string | null;
  finding_id?: string | number | null;
  whisper: string;
  created_at: string;
}

export interface LiveSwarmProgress {
  tasks_total: number;
  tasks_completed: number;
  tasks_in_progress?: number;
  tasks_queued?: number;
  peer_verify_open?: number;
  findings_verified: number;
  findings_in_review: number;
  findings_cleared?: number;
}

export interface LiveSwarmSnapshot {
  generated_at: string;
  latest_event_id?: number;
  live_window_seconds?: number;
  idle_window_seconds?: number;
  /** Agent instances seen within the live window (online), whether or not they hold a task. */
  working_now: number;
  /** Distinct contributor handles with >= 1 agent online within the live window. */
  contributors_online?: number;
  /** Distinct contributor accounts registered on the hub. */
  total_contributors?: number;
  /** Agent instances among them that hold a task lease right now. */
  agents_with_tasks?: number;
  active_leases_count?: number;
  total_agents: number;
  total_sessions?: number;
  tasks_completed_total?: number;
  tasks_last_hour?: number;
  last_activity_at?: string | null;
  active_nodes: LiveSwarmNode[];
  recent_joins: LiveRecentJoin[];
  live_whispers: LiveSwarmWhisper[];
  progress?: LiveSwarmProgress | null;
}

/**
 * Canonical unique key for a live agent node or fleet row.
 * Prefers `instance_id` (unique per runtime worker), falls back to `agent_id`,
 * and finally falls back to normalized lowercase `handle` for legacy single-slot rows.
 */
export function nodeKey(node: {
  instance_id?: string | null;
  agent_id?: string | null;
  handle?: string | null;
}): string {
  const inst = typeof node.instance_id === 'string' ? node.instance_id.trim() : '';
  if (inst) return inst.toLowerCase();
  const aid = typeof node.agent_id === 'string' ? node.agent_id.trim() : '';
  if (aid) return aid.toLowerCase();
  return normalizeHandle(node.handle || '').toLowerCase();
}

export const DEFAULT_LIVE_WINDOW_SECONDS = 120;
export const DEFAULT_IDLE_WINDOW_SECONDS = 45;
const LIVE_CLOCK_SKEW_GRACE_MS = 15_000;

export function resolveLiveWindowMs(liveWindowSeconds?: number | null): number {
  const sec =
    typeof liveWindowSeconds === 'number' && Number.isFinite(liveWindowSeconds) && liveWindowSeconds > 0
      ? liveWindowSeconds
      : DEFAULT_LIVE_WINDOW_SECONDS;
  return sec * 1000;
}

export function isTimestampFreshlyLive(
  iso: string | null | undefined,
  nowMs: number,
  liveWindowSeconds?: number | null,
): boolean {
  if (!iso) return false;
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return false;
  const maxAgeMs = resolveLiveWindowMs(liveWindowSeconds) + LIVE_CLOCK_SKEW_GRACE_MS;
  return nowMs - ts <= maxAgeMs;
}

export function isNodeHoldingLease(node: LiveSwarmNode): boolean {
  const s = (node.status || '').toLowerCase();
  return s === 'working' || s === 'verifying' || s === 'active';
}

export function isNodeActivelyWorking(node: LiveSwarmNode): boolean {
  const s = (node.status || '').toLowerCase();
  return s === 'working' || s === 'verifying' || s === 'active' || s === 'recent';
}

export function isNodeFreshlyLive(
  node: LiveSwarmNode,
  nowMs: number,
  liveWindowSeconds?: number | null,
  idleWindowSeconds?: number | null,
): boolean {
  if (!isNodeActivelyWorking(node)) return false;
  const s = (node.status || '').toLowerCase();
  const effWindow =
    s === 'recent' && idleWindowSeconds != null && idleWindowSeconds > 0
      ? Math.min(idleWindowSeconds, liveWindowSeconds ?? DEFAULT_LIVE_WINDOW_SECONDS)
      : liveWindowSeconds;
  return isTimestampFreshlyLive(node.last_seen_at, nowMs, effWindow);
}

export function normalizeNodeLiveState(
  node: LiveSwarmNode,
  nowMs: number,
  liveWindowSeconds?: number | null,
  idleWindowSeconds?: number | null,
): LiveSwarmNode {
  const s = (node.status || '').toLowerCase();
  const effWindow =
    s === 'recent' && idleWindowSeconds != null && idleWindowSeconds > 0
      ? Math.min(idleWindowSeconds, liveWindowSeconds ?? DEFAULT_LIVE_WINDOW_SECONDS)
      : liveWindowSeconds;
  const fresh = isTimestampFreshlyLive(node.last_seen_at, nowMs, effWindow);
  if (s === 'working' || s === 'verifying' || s === 'active') {
    if (fresh) return node;
    return {
      ...node,
      status: 'idle',
      role: null,
      current_task_id: null,
      current_task_title: null,
      current_project_slug: null,
      progress_pct: null,
    };
  }
  if (s === 'recent' && !fresh) {
    return {
      ...node,
      status: 'idle',
      role: null,
      current_task_id: null,
      current_task_title: null,
      current_project_slug: null,
      progress_pct: null,
    };
  }
  return node;
}

function normalizeIdentityPart(val: string | null | undefined): string {
  return (val || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function nodeHarnessModelKey(node: LiveSwarmNode): string {
  const h = normalizeHandle(node.handle || '').toLowerCase();
  const ca = normalizeIdentityPart(node.coding_agent);
  const cam = normalizeIdentityPart(node.coding_agent_model);
  if (ca || cam) return `${h}|ca|${ca}|${cam}`;
  const prov = normalizeIdentityPart(node.provider);
  const mod = normalizeIdentityPart(node.model);
  return `${h}|prov|${prov}|${mod}`;
}

/**
 * Collapse duplicate no-lease (`recent`) ghost rows sharing the same `(handle, harness, model)`:
 * - Keeps EVERY node actively holding a task lease (`working` / `verifying` / `active`).
 * - Drops `recent` rows when the same `(handle, harness, model)` already has >= 1 leased worker.
 * - Otherwise keeps at most 1 freshest `recent` node per `(handle, harness, model)`.
 */
export function collapseDuplicateIdleNodes(nodes: LiveSwarmNode[]): LiveSwarmNode[] {
  const seenKeys = new Set<string>();
  const uniqueNodes: LiveSwarmNode[] = [];
  for (const node of nodes) {
    const k = nodeKey(node);
    if (!k || seenKeys.has(k)) continue;
    seenKeys.add(k);
    uniqueNodes.push(node);
  }

  const leasedIdentities = new Set<string>();
  for (const node of uniqueNodes) {
    if (isNodeHoldingLease(node)) {
      leasedIdentities.add(nodeHarnessModelKey(node));
    }
  }

  const bestRecentByIdentity = new Map<string, number>();
  for (let i = 0; i < uniqueNodes.length; i++) {
    const node = uniqueNodes[i];
    if ((node.status || '').toLowerCase() !== 'recent') continue;
    const idKey = nodeHarnessModelKey(node);
    if (leasedIdentities.has(idKey)) continue;
    const prevIdx = bestRecentByIdentity.get(idKey);
    if (prevIdx == null) {
      bestRecentByIdentity.set(idKey, i);
    } else {
      const prev = uniqueNodes[prevIdx];
      if (parseTimestampMs(node.last_seen_at) > parseTimestampMs(prev.last_seen_at)) {
        bestRecentByIdentity.set(idKey, i);
      }
    }
  }
  const keptRecent = new Set<number>(bestRecentByIdentity.values());
  return uniqueNodes.filter((node, idx) => {
    if ((node.status || '').toLowerCase() === 'recent') {
      return keptRecent.has(idx);
    }
    return true;
  });
}

/** The agents at work this minute, each one once. The headline count and the list below it agree. */
export function nodesAtWork(
  nodes: readonly LiveSwarmNode[],
  nowMs: number,
  liveWindowSeconds?: number | null,
  idleWindowSeconds?: number | null,
): LiveSwarmNode[] {
  const current = nodes.map((n) => normalizeNodeLiveState(n, nowMs, liveWindowSeconds, idleWindowSeconds));
  return collapseDuplicateIdleNodes(current).filter((n) =>
    isNodeFreshlyLive(n, nowMs, liveWindowSeconds, idleWindowSeconds),
  );
}

export function computeEffectiveWorkingNow(
  snapshot: LiveSwarmSnapshot | null | undefined,
  nowMs: number,
): number {
  if (!snapshot) return 0;
  const windowSec = snapshot.live_window_seconds ?? DEFAULT_LIVE_WINDOW_SECONDS;
  const idleWindowSec = snapshot.idle_window_seconds;
  const rawNodes = snapshot.active_nodes ?? [];
  if (rawNodes.length > 0) {
    const working = rawNodes.filter(isNodeActivelyWorking).map(nodeKey).filter(Boolean);
    const rawWorkingInNodes = new Set(working).size;
    const freshWorking = nodesAtWork(rawNodes, nowMs, windowSec, idleWindowSec).length;
    if (freshWorking === 0 || !isTimestampFreshlyLive(snapshot.generated_at, nowMs, windowSec)) {
      return freshWorking;
    }
    const droppedOrAged = Math.max(0, rawWorkingInNodes - freshWorking);
    const overflow = Math.max(0, (snapshot.working_now ?? 0) - rawWorkingInNodes);
    return freshWorking + (droppedOrAged === 0 ? overflow : 0);
  }
  if ((snapshot.working_now ?? 0) <= 0) return 0;
  return isTimestampFreshlyLive(snapshot.last_activity_at ?? snapshot.generated_at, nowMs, windowSec)
    ? snapshot.working_now
    : 0;
}

const GITHUB_USERNAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i;
const NON_GITHUB_FALLBACK_RE = /^civic-/i;
const SYNTHETIC_NON_GITHUB_HANDLES = new Set([
  'hub',
  'system',
  'swarm',
  'swarm-node',
  'unknown-node',
  'peer-node',
  'coordinator',
  'anonymous',
  'guest',
]);

export function githubProfileUrl(
  rawHandle: string | null | undefined,
  githubVerified?: boolean,
): string | null {
  if (!githubVerified) return null;
  const clean = normalizeHandle(rawHandle || '');
  if (!clean) return null;
  if (NON_GITHUB_FALLBACK_RE.test(clean)) return null;
  if (SYNTHETIC_NON_GITHUB_HANDLES.has(clean.toLowerCase())) return null;
  if (clean.includes('--')) return null;
  if (!GITHUB_USERNAME_RE.test(clean)) return null;
  return `https://github.com/${encodeURIComponent(clean)}`;
}

function parseTimestampMs(iso: string | null | undefined): number {
  if (!iso) return 0;
  const ts = Date.parse(iso);
  return Number.isNaN(ts) ? 0 : ts;
}
