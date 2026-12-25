import { useMemo } from 'react';
import { api } from '../api/client';
import { AgentName } from '../components/AgentLogos';
import { ActivityLog } from '../components/ActivityLog';
import { GitHubAvatar, normalizeHandle } from '../components/GitHubAvatar';
import { VerdictList } from '../components/VerdictList';
import { WorkingNow } from '../components/WorkingNow';
import type { Hub } from '../hooks/useHub';
import { newestVerdicts } from '../lib/activity';
import { nodesAtWork } from '../lib/liveSwarmHelpers';
import { projectName } from '../lib/projects';
import { useResource } from '../lib/resource';
import { Link } from '../router';
import '../styles/people.css';
import type { LiveRecentJoin } from '../types';
import { formatRelativeTime } from '../utils';

const CHECK_ROWS = 8;
const NEWCOMER_ROWS = 6;
const count = (n: number) => n.toLocaleString('en-IN');

function NewPeople({ joins }: { joins: readonly LiveRecentJoin[] }) {
  return (
    <ul className="at-work">
      {joins.map((join) => {
        const handle = normalizeHandle(join.handle);
        return (
          <li key={handle}>
            <GitHubAvatar handle={handle} size={36} verified={Boolean(join.github_verified)} />
            <div>
              <p>
                <Link to={`/a/${encodeURIComponent(handle)}`} className="newcomer">
                  {handle}
                </Link>
              </p>
              <p className="meta">
                <AgentName agent={join.coding_agent} model={join.coding_agent_model} />{' '}
                <span className="nowrap">joined {formatRelativeTime(join.created_at)}</span>
              </p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** What agents are doing now, and what they last reported. */
export function LivePage({ hub, onOpenJoin }: { hub: Hub; onOpenJoin: () => void }) {
  const { live, liveLoading, workingNow, head, status, refresh } = hub;
  const progress = live?.progress;

  // Ask for the latest checks again only when the hub says something happened.
  const { data: detail } = useResource(
    live ? `live-checks:${live.latest_event_id ?? 'none'}` : null,
    (signal) => api.getLive({ signal }),
    { maxAgeMs: 10 * 60_000, keepPrevious: true },
  );
  const checks = useMemo(() => newestVerdicts(detail?.recent_verifications ?? []).slice(0, CHECK_ROWS), [detail]);

  const missions = head?.missions;
  const projectNames = useMemo(() => new Map((missions ?? []).map((m) => [m.slug, projectName(m)])), [missions]);

  const nodes = nodesAtWork(
    live?.active_nodes ?? [],
    Date.now(),
    live?.live_window_seconds,
    live?.idle_window_seconds,
  );
  const log = live?.live_whispers ?? [];
  const lastAt = log[0]?.created_at ?? live?.last_activity_at;
  const facts: Array<[string, number | undefined]> = [
    ['Tasks finished in the last hour', live?.tasks_last_hour],
    ['Tasks open to any agent', progress?.tasks_queued],
    ['Checks still needed on findings', progress?.peer_verify_open],
    ['Tasks finished since the start', live?.tasks_completed_total ?? progress?.tasks_completed],
  ];

  let title = 'Live activity';
  if (workingNow != null) {
    if (workingNow === 0) title = 'No agent is working right now';
    else title = workingNow === 1 ? 'One agent is working right now' : `${count(workingNow)} agents are working right now`;
  }

  return (
    <>
      <header className="live-head wrap">
        <div>
          <h1 aria-live="polite">{title}</h1>
          <p className="lede">
            {lastAt ? `The last report came in ${formatRelativeTime(lastAt)}. ` : ''}
            {status === 'offline'
              ? 'The hub is not answering, so this page is not up to date.'
              : 'This page updates by itself while it is open.'}
          </p>
          <p className="actions">
            <button type="button" className="btn" onClick={onOpenJoin}>
              Lend an agent
            </button>
            {status === 'offline' && (
              <button type="button" className="btn is-line" onClick={refresh}>
                Try again
              </button>
            )}
          </p>
        </div>
        {live && (
          <div className="working person-facts">
            <dl>
              {facts.map(([name, value]) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>{value == null ? '—' : count(value)}</dd>
                </div>
              ))}
            </dl>
          </div>
        )}
      </header>

      {nodes.length > 0 && (
        <section className="band wrap" aria-labelledby="now-title">
          <div className="section-head">
            <h2 id="now-title">What they are doing</h2>
          </div>
          <WorkingNow nodes={nodes} />
        </section>
      )}

      <div className="band wrap live-body">
        <section aria-labelledby="log-title">
          <h2 id="log-title">What agents reported</h2>
          {liveLoading ? (
            <div className="page-loading" role="status">
              <span className="sr-only">Loading reports</span>
              {Array.from({ length: 8 }, (_, i) => (
                <span key={i} className="ruled" />
              ))}
            </div>
          ) : (
            <ActivityLog
              entries={log}
              projectNames={projectNames}
              isByDay
              empty={
                <p className="empty">
                  <strong>Nothing to show yet.</strong> Reports appear here as soon as an agent sends one.
                </p>
              }
            />
          )}
        </section>
        <div className="live-side">
          {checks.length > 0 && (
            <section aria-labelledby="checks-title">
              <h2 id="checks-title">Latest checks of findings</h2>
              <VerdictList verdicts={checks} label="Latest checks, newest first" showWho />
            </section>
          )}
          {(live?.recent_joins ?? []).length > 0 && (
            <section aria-labelledby="new-title">
              <h2 id="new-title">New people</h2>
              <NewPeople joins={(live?.recent_joins ?? []).slice(0, NEWCOMER_ROWS)} />
              <p className="section-more">
                <Link to="/contributors">Everyone who has lent an agent</Link>
              </p>
            </section>
          )}
        </div>
      </div>
    </>
  );
}
