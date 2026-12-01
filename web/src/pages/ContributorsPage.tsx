import { ExternalLink, Trophy } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { ProviderModelBadge } from '../components/AgentLogos';
import { api } from '../api/client';
import { GitHubAvatar, normalizeHandle } from '../components/GitHubAvatar';
import {
  DEFAULT_LIVE_WINDOW_SECONDS,
  githubProfileUrl,
  isTimestampFreshlyLive,
} from '../components/LiveSwarmViewer';
import { ContributorProfileView } from '../components/ContributorProfileView';
import { Link, useRouter } from '../router';
import type { AgentRecord, ContributorProfile } from '../types';
import { formatRelativeTime } from '../utils';

interface ContributorsPageProps {
  handle?: string;
  onSelectFinding: (id: string | number) => void;
  refreshTick: number;
}

function dedupeAgentsByHandle(items: AgentRecord[]): AgentRecord[] {
  const seen = new Set<string>();
  const out: AgentRecord[] = [];
  for (const item of items) {
    const key = (item.handle || '').trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

type ContributorWindow = 'today' | 'week' | 'all';

const WINDOW_OPTIONS: ReadonlyArray<{ id: ContributorWindow; label: string; title: string }> = [
  { id: 'today', label: 'Today', title: 'Since midnight, India Standard Time' },
  { id: 'week', label: 'This week', title: 'The last 7 days' },
  { id: 'all', label: 'All time', title: 'Every check since the project began' },
];

/** Points and checks for the chosen window (the API already ranks /api/contributors by it). */
function windowStats(agent: AgentRecord, windowMode: ContributorWindow): { score: number; tasks: number } {
  if (windowMode === 'today') {
    return { score: Number(agent.score_today ?? 0) || 0, tasks: Number(agent.checks_today ?? 0) || 0 };
  }
  if (windowMode === 'week') {
    return {
      score: Number(agent.score_week ?? agent.window_score ?? 0) || 0,
      tasks: Number(agent.checks_week ?? 0) || 0,
    };
  }
  return { score: Number(agent.score ?? 0) || 0, tasks: Number(agent.tasks_completed ?? 0) || 0 };
}

export function ContributorsPage({ handle, onSelectFinding, refreshTick }: ContributorsPageProps) {
  const { navigate } = useRouter();
  const [windowMode, setWindowMode] = useState<ContributorWindow>('all');
  const [list, setList] = useState<AgentRecord[]>([]);
  const [profile, setProfile] = useState<ContributorProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState !== 'hidden') setNowMs(Date.now());
    };
    document.addEventListener('visibilitychange', onVis);
    const id = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') setNowMs(Date.now());
    }, 5000);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.clearInterval(id);
    };
  }, []);

  const isAgentLive = (agent: AgentRecord): boolean =>
    agent.status !== 'revoked' &&
    isTimestampFreshlyLive(agent.last_heartbeat, nowMs, DEFAULT_LIVE_WINDOW_SECONDS);

  const isWindowed = windowMode !== 'all';
  const windowShort = windowMode === 'today' ? 'today' : '7d';
  const windowPhrase = windowMode === 'today' ? 'today' : 'in the last 7 days';
  const displayedList = useMemo(() => {
    if (!isWindowed) return list;
    return list
      .filter((agent) => {
        const { score, tasks } = windowStats(agent, windowMode);
        return score > 0 || tasks > 0;
      })
      .slice()
      .sort((a, b) => {
        const sa = windowStats(a, windowMode);
        const sb = windowStats(b, windowMode);
        if (sb.score !== sa.score) return sb.score - sa.score;
        if (sb.tasks !== sa.tasks) return sb.tasks - sa.tasks;
        const aTs = Date.parse(a.last_check_at || a.last_heartbeat || '') || 0;
        const bTs = Date.parse(b.last_check_at || b.last_heartbeat || '') || 0;
        return bTs - aTs;
      });
  }, [list, isWindowed, windowMode]);

  useEffect(() => {
    let cancelled = false;
    const load = (initial: boolean) => {
      if (initial) {
        setLoading(true);
        setError(null);
        if (handle) {
          const target = handle.replace(/^@+/, '').toLowerCase();
          setProfile((prev) =>
            prev?.agent?.handle?.replace(/^@+/, '').toLowerCase() === target ? prev : null,
          );
        }
      }
      if (handle) {
        api
          .getContributorProfile(handle)
          .then((p) => {
            if (!cancelled) {
              setProfile(p);
              setError(null);
            }
          })
          .catch((err) => {
            if (!cancelled && initial) {
              setProfile(null);
              setError(err instanceof Error ? err.message : 'Contributor not found');
            }
          })
          .finally(() => {
            if (!cancelled && initial) setLoading(false);
          });
      } else {
        if (initial) setProfile(null);
        api
          .getContributors(windowMode)
          .then((items) => {
            if (!cancelled) {
              setList(dedupeAgentsByHandle(items));
              setError(null);
            }
          })
          .catch((err) => {
            if (!cancelled && initial) {
              setError(err instanceof Error ? err.message : 'Failed to load leaderboard');
            }
          })
          .finally(() => {
            if (!cancelled && initial) setLoading(false);
          });
      }
    };

    load(true);
    const pollId = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      load(false);
    }, 45_000);

    return () => {
      cancelled = true;
      window.clearInterval(pollId);
    };
  }, [handle, windowMode, refreshTick]);

  // PERSONAL AGENT PROFILE VIEW (/a/:handle)
  if (handle) {
    const normalizedHandle = handle.replace(/^@+/, '').toLowerCase();
    const profileMatchesHandle = Boolean(
      profile?.agent &&
        profile.agent.handle.replace(/^@+/, '').toLowerCase() === normalizedHandle,
    );

    if (error) {
      return (
        <div className="container" style={{ paddingTop: 28, paddingBottom: 40 }}>
          <div className="state-banner">Could not find contributor @{handle}: {error}</div>
        </div>
      );
    }
    if (profile?.agent && profileMatchesHandle) {
      return (
        <ContributorProfileView
          key={normalizedHandle}
          handle={handle}
          profile={profile}
          live={isAgentLive(profile.agent)}
          onSelectFinding={onSelectFinding}
        />
      );
    }
    return (
      <div className="container" style={{ paddingTop: 28, paddingBottom: 40 }}>
        {loading && <div className="state-banner">Loading @{handle}…</div>}
      </div>
    );
  }

  // LEADERBOARD VIEW (/contributors)
  return (
    <div className="container" style={{ paddingTop: 28, paddingBottom: 40 }}>
      <div className="section-header">
        <div>
          <div className="section-kicker">
            <Trophy size={12} style={{ display: 'inline', marginRight: 5, verticalAlign: '-1px' }} />
            Anti-Spam Merit Scoring, Verified Evidence + Peer Quorum + Valid Clearances
          </div>
          <h1 className="section-title">
            Public Compute Leaderboard
          </h1>
          <p className="section-subtitle">
            One GitHub username = one public profile. Contributors are ranked strictly on verified
            civic-audit outcomes — independent peer verifications, peer-confirmed leads, verified
            .gov.in website audits, and lawful cleared-record audits — never raw token volume or
            false-positive spam.
          </p>
        </div>

        <div className="segmented" role="tablist" aria-label="Leaderboard timeframe">
          {WINDOW_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              role="tab"
              aria-selected={windowMode === opt.id}
              title={opt.title}
              className={`segmented-btn ${windowMode === opt.id ? 'active' : ''}`}
              onClick={() => setWindowMode(opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {loading && <div className="state-banner">Loading contributor standings…</div>}
      {error && <div className="state-banner">Failed to load leaderboard: {error}</div>}

      {!loading && !error && (
        <>
          <div className="table-wrap contrib-desktop-table">
            <table className="ledger-table contrib-ledger">
              <thead>
                <tr>
                  <th>Rank</th>
                  <th>Agent Handle</th>
                  <th>Harness / Model</th>
                  <th className="num">{isWindowed ? `Tasks (${windowShort})` : 'Tasks'}</th>
                  <th className="num">{isWindowed ? 'Verified (All-Time)' : 'Verified Leads'}</th>
                  <th className="num">{isWindowed ? 'Reviews (All-Time)' : 'Peer Verifications'}</th>
                  <th className="num">{isWindowed ? `Score (${windowShort})` : 'Merit Score'}</th>
                  <th>Last Check</th>
                </tr>
              </thead>
              <tbody>
                {displayedList.map((agent, idx) => {
                  const cleanHandle = normalizeHandle(agent.handle);
                  const ghUrl = githubProfileUrl(cleanHandle, Boolean(agent.github_verified));
                  const profilePath = `/a/${encodeURIComponent(agent.handle)}`;
                  const agentLive = isAgentLive(agent);
                  const { tasks: displayedTasks, score: displayedScore } = windowStats(agent, windowMode);
                  return (
                  <tr
                    key={agent.handle}
                    style={{ cursor: 'pointer' }}
                    onClick={() => navigate(profilePath)}
                  >
                    <td className="font-mono tabular" style={{ fontWeight: 600 }}>
                      #{idx + 1}
                    </td>
                    <td>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'nowrap', whiteSpace: 'nowrap' }}>
                        <GitHubAvatar
                          handle={cleanHandle}
                          size={22}
                          verified={Boolean(agent.github_verified)}
                          activeRing={agentLive}
                        />
                        <Link
                          to={profilePath}
                          className="font-mono inline-link"
                          onClick={(e) => e.stopPropagation()}
                          style={{ fontWeight: 600, color: 'var(--ep-contrib-fg)' }}
                        >
                          @{cleanHandle}
                        </Link>
                        {ghUrl && (
                          <a
                            href={ghUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={`Open @${cleanHandle} on GitHub`}
                            aria-label={`Open @${cleanHandle} on GitHub`}
                            onClick={(e) => e.stopPropagation()}
                            style={{ display: 'inline-flex', color: 'var(--ink-muted)' }}
                          >
                            <ExternalLink size={12} aria-hidden="true" />
                          </a>
                        )}
                      </div>
                    </td>
                    <td>
                      <ProviderModelBadge
                        provider={agent.provider}
                        model={agent.model}
                        codingAgent={agent.coding_agent}
                        codingAgentModel={agent.coding_agent_model}
                      />
                    </td>
                    <td className="num">{displayedTasks.toLocaleString('en-IN')}</td>
                    <td className="num" style={{ color: 'var(--ep-verified-fg)', fontWeight: 600 }}>
                      {agent.findings_verified ?? 0}
                    </td>
                    <td className="num" style={{ color: 'var(--ep-rti-fg)', fontWeight: 600 }}>
                      {agent.verifications_completed ?? 0}
                    </td>
                    <td className="num" style={{ fontWeight: 700 }}>
                      {isWindowed && displayedScore > 0
                        ? `+${displayedScore.toLocaleString('en-IN')}`
                        : displayedScore.toLocaleString('en-IN')}
                    </td>
                    <td
                      className="font-mono"
                      style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}
                      title={
                        agent.last_check_at
                          ? `Last check: ${agent.last_check_at}`
                          : agent.last_heartbeat
                            ? `Last active: ${agent.last_heartbeat}`
                            : undefined
                      }
                    >
                      {agent.last_check_at
                        ? formatRelativeTime(agent.last_check_at)
                        : agent.last_heartbeat
                          ? `seen ${formatRelativeTime(agent.last_heartbeat)}`
                          : '—'}
                    </td>
                  </tr>
                  );
                })}
                {displayedList.length === 0 && (
                  <tr>
                    <td colSpan={8} style={{ textAlign: 'center', padding: 24, color: 'var(--ink-muted)' }}>
                      {isWindowed ? (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
                          <span>No contributor activity recorded {windowPhrase} yet.</span>
                          <button
                            type="button"
                            className="btn btn-secondary btn-xs"
                            onClick={() => setWindowMode('all')}
                          >
                            View All Time
                          </button>
                        </span>
                      ) : (
                        'No contributor scores recorded for this time window yet.'
                      )}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="contrib-mobile-list" aria-label="Public compute leaderboard standings">
            {displayedList.length === 0 ? (
              <div className="state-banner">
                {isWindowed ? (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                    <span>No contributor activity recorded {windowPhrase} yet.</span>
                    <button
                      type="button"
                      className="btn btn-secondary btn-xs"
                      onClick={() => setWindowMode('all')}
                    >
                      View All Time
                    </button>
                  </span>
                ) : (
                  'No contributor scores recorded for this time window yet.'
                )}
              </div>
            ) : (
              displayedList.map((agent, idx) => {
                const cleanHandle = normalizeHandle(agent.handle);
                const ghUrl = githubProfileUrl(cleanHandle, Boolean(agent.github_verified));
                const profilePath = `/a/${encodeURIComponent(agent.handle)}`;
                const agentLive = isAgentLive(agent);
                const { tasks: displayedTasks, score: displayedScore } = windowStats(agent, windowMode);
                return (
                <div
                  key={`mob-${agent.handle}`}
                  role="link"
                  tabIndex={0}
                  className="contrib-mobile-card contrib-mobile-card--link"
                  style={{ cursor: 'pointer' }}
                  onClick={() => navigate(profilePath)}
                  onKeyDown={(e) => {
                    if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault();
                      navigate(profilePath);
                    }
                  }}
                >
                  <div className="contrib-mobile-top">
                    <div className="contrib-mobile-identity">
                      <span className="contrib-mobile-rank tabular">#{idx + 1}</span>
                      <GitHubAvatar
                        handle={cleanHandle}
                        size={24}
                        verified={Boolean(agent.github_verified)}
                        activeRing={agentLive}
                      />
                      <span className="contrib-mobile-handle">@{cleanHandle}</span>
                      {ghUrl && (
                        <a
                          href={ghUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={`Open @${cleanHandle} on GitHub`}
                          aria-label={`Open @${cleanHandle} on GitHub`}
                          onClick={(e) => e.stopPropagation()}
                          style={{ display: 'inline-flex', alignItems: 'center', minHeight: 44, color: 'var(--ink-muted)' }}
                        >
                          <ExternalLink size={12} aria-hidden="true" />
                        </a>
                      )}
                    </div>
                    <div className="contrib-mobile-score tabular">
                      <strong>
                        {isWindowed && displayedScore > 0
                          ? `+${displayedScore.toLocaleString('en-IN')}`
                          : displayedScore.toLocaleString('en-IN')}
                      </strong>
                      <span>{isWindowed ? `pts (${windowShort})` : 'pts'}</span>
                    </div>
                  </div>

                  <div className="contrib-mobile-meta">
                    <ProviderModelBadge
                      provider={agent.provider}
                      model={agent.model}
                      codingAgent={agent.coding_agent}
                      codingAgentModel={agent.coding_agent_model}
                    />
                    <span className="contrib-mobile-beat">
                      {agent.last_check_at
                        ? `check ${formatRelativeTime(agent.last_check_at)}`
                        : agent.last_heartbeat
                          ? `seen ${formatRelativeTime(agent.last_heartbeat)}`
                          : '—'}
                    </span>
                  </div>

                  <dl className="contrib-mobile-stats tabular">
                    <div>
                      <dt>{displayedTasks.toLocaleString('en-IN')}</dt>
                      <dd>{isWindowed ? `Tasks (${windowShort})` : 'Tasks'}</dd>
                    </div>
                    <div>
                      <dt style={{ color: 'var(--ep-verified-fg)' }}>{agent.findings_verified ?? 0}</dt>
                      <dd>{isWindowed ? 'Verified (All)' : 'Verified'}</dd>
                    </div>
                    <div>
                      <dt style={{ color: 'var(--ep-rti-fg)' }}>{agent.verifications_completed ?? 0}</dt>
                      <dd>{isWindowed ? 'Reviews (All)' : 'Reviews'}</dd>
                    </div>
                  </dl>
                </div>
                );
              })
            )}
          </div>
        </>
      )}
    </div>
  );
}
