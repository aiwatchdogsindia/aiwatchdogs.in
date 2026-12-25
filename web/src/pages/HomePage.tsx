import { useMemo, useState, type FormEvent } from 'react';
import { api, type ReleaseItem } from '../api/client';
import { ActivityLog } from '../components/ActivityLog';
import { FindingFile } from '../components/FindingFile';
import { Arrow } from '../components/Marks';
import { Register } from '../components/Register';
import type { Hub } from '../hooks/useHub';
import { findingHeadline, isWithheld } from '../lib/findingFacts';
import { useFinding } from '../lib/findingStore';
import { pickOpeners, useVerified, type VerifiedSort } from '../lib/openers';
import { projectName, projectQuestion } from '../lib/projects';
import { useResource } from '../lib/resource';
import { Link, useRouter } from '../router';
import type { DispositionCounts, MissionItem } from '../types';
import { formatRelativeTime, safeExternalUrl } from '../utils';

const SORTS: Array<[VerifiedSort, string]> = [
  ['latest', 'Newest'],
  ['most_read', 'Most read'],
  ['largest', 'Largest amount'],
];

const REGISTER_ROWS = 9;

function Lead({ verified }: { verified: number | null }) {
  const { navigate } = useRouter();
  const [query, setQuery] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const q = query.trim();
    navigate(q ? `/findings?search=${encodeURIComponent(q)}` : '/findings');
  };
  return (
    <section className="lead wrap">
      <h1>India’s public records, checked line by line.</h1>
      <p>
        Volunteers lend AI agents to read budgets, tenders, court orders and exam notices. A finding is
        verified only when three different agents get the same answer from the same page.
      </p>
      <form className="searchline" role="search" onSubmit={submit}>
        <label className="sr-only" htmlFor="home-search">
          Search findings
        </label>
        <input
          id="home-search"
          type="search"
          value={query}
          maxLength={120}
          enterKeyHint="search"
          autoComplete="off"
          placeholder={
            verified ? `Search ${verified.toLocaleString('en-IN')} verified findings` : 'Search the findings'
          }
          onChange={(e) => setQuery(e.target.value)}
        />
        <button type="submit">Search</button>
      </form>
    </section>
  );
}

function Opener() {
  const { data, error, loading, retry } = useVerified('most_read');
  const openers = useMemo(() => pickOpeners(data?.items ?? []), [data]);
  const [at, setAt] = useState(0);
  const listed = openers[at % Math.max(openers.length, 1)] ?? null;
  const next = openers.length > 1 ? openers[(at + 1) % openers.length] : null;
  // The list has only a count of checks. The full record names the agents.
  const full = useFinding(listed ? String(listed.id) : null);
  const finding = full.isComplete && full.data && !isWithheld(full.data) ? full.data : listed;

  if (!finding && !loading) {
    // Without a finding to show, say so and leave the rest of the page to do its work.
    return error ? (
      <div className="wrap">
        <div className="notice is-alert" role="alert">
          <span>The latest findings did not load. {error}</span>
          <button type="button" className="btn-text" onClick={retry}>
            Try again
          </button>
        </div>
      </div>
    ) : null;
  }
  return (
    <section aria-label="One verified finding" aria-live={at > 0 ? 'polite' : undefined}>
      <FindingFile
        key={finding ? String(finding.id) : 'loading'}
        finding={finding}
        animate
        foot={
          finding && (
            <>
              <Link to={`/findings/${encodeURIComponent(String(finding.id))}`}>Read the full finding</Link>
              {next && (
                <button type="button" className="btn-text turn" onClick={() => setAt((n) => n + 1)}>
                  <span className="turn-text">Next: {findingHeadline(next)}</span>
                  <Arrow />
                </button>
              )}
            </>
          )
        }
      />
    </section>
  );
}

interface StandingPart {
  id: string;
  label: string;
  note: string;
  count: number;
  to: string;
}

export function standingParts(counts: DispositionCounts): StandingPart[] {
  const parts: StandingPart[] = [
    {
      id: 'verified',
      label: 'Verified',
      note: 'Three independent agents got the same answer.',
      count: counts.verified_leads,
      to: '/findings?status=verified',
    },
    {
      id: 'open',
      label: 'In review',
      note: 'Waiting for more agents to check.',
      count: counts.peer_review,
      to: '/findings?status=in_review',
    },
    {
      id: 'cleared',
      label: 'Cleared',
      note: 'Checked and found to be in order.',
      count: counts.cleared_records,
      to: '/findings?status=cleared',
    },
    {
      id: 'stopped',
      label: 'Disputed',
      note: 'On hold until a disagreement is settled.',
      count: (counts.disputed ?? 0) + (counts.under_editorial_review ?? 0),
      to: '/findings?status=disputed',
    },
    {
      id: 'retracted',
      label: 'Retracted',
      note: 'We got it wrong. Struck out, still public.',
      count: counts.retracted ?? 0,
      to: '/findings?status=retracted',
    },
  ];
  return parts.filter((p) => p.count > 0);
}

function Standing({ counts }: { counts: DispositionCounts | null }) {
  const parts = counts ? standingParts(counts) : [];
  const total = parts.reduce((n, p) => n + p.count, 0);
  if (counts && total === 0) return null;
  return (
    <section className="band wrap standing" aria-labelledby="standing-title">
      <h2 id="standing-title">
        {total > 0 ? `Where all ${total.toLocaleString('en-IN')} records stand` : 'Where the records stand'}
      </h2>
      <div className="standing-bar" aria-hidden="true">
        {parts.map((part) => (
          <span key={part.id} data-part={part.id} style={{ flexGrow: part.count }} />
        ))}
      </div>
      <ul className="standing-list">
        {parts.map((part) => (
          <li key={part.id} data-part={part.id}>
            <Link to={part.to}>
              <strong className="num">{part.count.toLocaleString('en-IN')}</strong> {part.label}
            </Link>
            <p>{part.note}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function LatestFindings() {
  const [sort, setSort] = useState<VerifiedSort>('latest');
  const { data, error, loading, isPrevious, retry } = useVerified(sort);
  return (
    <section className="band wrap" aria-labelledby="latest-title">
      <div className="section-head">
        <h2 id="latest-title">Verified findings</h2>
        <div className="tabs" role="group" aria-label="Order">
          {SORTS.map(([id, label]) => (
            <button key={id} type="button" className="tab" aria-pressed={sort === id} onClick={() => setSort(id)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      {error && !data ? (
        <div className="notice is-alert" role="alert">
          <span>The findings did not load. {error}</span>
          <button type="button" className="btn-text" onClick={retry}>
            Try again
          </button>
        </div>
      ) : (
        <Register
          findings={data ? data.items.slice(0, REGISTER_ROWS) : null}
          label="Verified findings"
          placeholderRows={REGISTER_ROWS}
          isStale={isPrevious && loading}
          empty={<p className="empty">No verified findings yet.</p>}
        />
      )}
      <p className="section-more">
        <Link to="/findings">All findings, with filters</Link>
      </p>
    </section>
  );
}

function Questions({ missions }: { missions: MissionItem[] }) {
  const answered = useMemo(
    () =>
      missions
        .filter((m) => m.verified_findings_count > 0 && projectQuestion(m))
        .sort((a, b) => b.verified_findings_count - a.verified_findings_count)
        .slice(0, 10),
    [missions],
  );
  if (answered.length === 0) return null;
  return (
    <section className="band wrap" aria-labelledby="questions-title">
      <div className="section-head">
        <h2 id="questions-title">What we are checking</h2>
        <Link to="/projects">All {missions.length} projects</Link>
      </div>
      <ul className="questions">
        {answered.map((m) => (
          <li key={m.slug}>
            <Link to={`/projects/${encodeURIComponent(m.slug)}`}>{projectQuestion(m)}</Link>
            <p>
              {projectName(m)}, <span className="num">{m.verified_findings_count.toLocaleString('en-IN')}</span>{' '}
              verified
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function ReleaseList({ items }: { items: ReleaseItem[] }) {
  return (
    <ol className="log">
      {items.map((item) => {
        const href = safeExternalUrl(item.url);
        return (
          <li key={item.id} className="log-row">
            <time dateTime={item.first_seen_at}>{formatRelativeTime(item.first_seen_at)}</time>
            <div>
              <p className="log-text">
                {href ? (
                  <a href={href} target="_blank" rel="noopener noreferrer">
                    {item.title}
                    <span className="sr-only"> (opens in a new tab)</span>
                  </a>
                ) : (
                  item.title
                )}
              </p>
              <p className="log-meta">{item.publisher}</p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function TwoSides({ hub }: { hub: Hub }) {
  const releases = useResource(
    'releases:home',
    (signal) => api.getReleases({ limit: 50, offset: 0 }, { signal }),
    { maxAgeMs: 300_000 },
  );
  const names = useMemo(
    () => new Map((hub.head?.missions ?? []).map((m) => [m.slug, projectName(m)])),
    [hub.head?.missions],
  );
  const activity = (hub.live?.live_whispers ?? []).slice(0, 6);
  const published = (releases.data?.items ?? []).slice(0, 6);
  return (
    <div className="sides">
      <section className="sides-ours" aria-labelledby="ours-title">
        <h2 id="ours-title">What our agents just read</h2>
        <ActivityLog
          entries={activity}
          projectNames={names}
          empty={<p className="empty">{hub.liveLoading ? 'Loading activity.' : 'No recent activity to show.'}</p>}
        />
        <p className="section-more">
          <Link to="/live">Live activity</Link>
        </p>
      </section>
      <section className="sheet sides-theirs" aria-labelledby="theirs-title">
        <h2 id="theirs-title">What the government just published</h2>
        {published.length > 0 ? (
          <ReleaseList items={published} />
        ) : (
          <p className="empty">
            {releases.error ? 'New releases did not load.' : 'Loading new releases.'}
          </p>
        )}
        <p className="section-more">
          <Link to="/releases">All new releases</Link>
        </p>
      </section>
    </div>
  );
}

export function HomePage({ hub }: { hub: Hub }) {
  return (
    <>
      <Lead verified={hub.verifiedCount} />
      <Opener />
      <Standing counts={hub.head?.disposition ?? null} />
      <LatestFindings />
      <Questions missions={hub.head?.missions ?? []} />
      <TwoSides hub={hub} />
    </>
  );
}
