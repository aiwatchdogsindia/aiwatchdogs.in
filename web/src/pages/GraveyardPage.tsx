import { api } from '../api/client';
import { Cross, EmptySlot } from '../components/Marks';
import { MetaLine } from '../components/MetaLine';
import { Pager } from '../components/Pager';
import { CAUSE_LABELS, graveReason, graveyardHref, parseGraveyardQuery, stoodFor } from '../lib/graveyard';
import type { GraveyardQuery } from '../lib/graveyard';
import { projectName } from '../lib/projects';
import { useResource } from '../lib/resource';
import { plainTitle } from '../lib/titles';
import { Link, useRouter } from '../router';
import '../styles/log-pages.css';
import type { GraveyardCause, GraveyardEntry } from '../types';
import { formatDateShort, safeExternalUrl } from '../utils';

const PAGE_SIZE = 50;
const LABELS = new Map<GraveyardCause, string>(CAUSE_LABELS);
const isRetraction = (cause: GraveyardCause) => cause === 'editorial_retraction' || cause === 'false_positive';

function Entry({ entry }: { entry: GraveyardEntry }) {
  const title = plainTitle(entry.title);
  const evidence = safeExternalUrl(entry.source_evidence_url);
  const isStruck = isRetraction(entry.cause);
  const label = LABELS.get(entry.cause) ?? entry.cause_label;
  const stood = stoodFor(entry.lived_seconds);
  return (
    <li className="grave">
      <div>
        <h2 className="grave-title">
          <Link to={`/findings/${encodeURIComponent(entry.id)}`}>{isStruck ? <s>{title}</s> : title}</Link>
        </h2>
        <MetaLine
          items={[
            projectName({ slug: entry.mission_slug, title: entry.project_title }),
            entry.proposed_at ? `made ${formatDateShort(entry.proposed_at)}` : null,
          ]}
        />
      </div>
      <div>
        <p className="grave-status" data-struck={isStruck || undefined}>
          {entry.cause === 'withdrawn_review' ? <EmptySlot /> : <Cross />}
          <span>
            <strong>{label}</strong> {entry.ended_at ? formatDateShort(entry.ended_at) : ''}
            {stood && `, after ${stood}`}
          </span>
        </p>
        <p>{graveReason(entry)}</p>
        {evidence && (
          <p className="grave-source">
            <a href={evidence} target="_blank" rel="noopener noreferrer">
              Open the document
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          </p>
        )}
      </div>
    </li>
  );
}

/** Findings that did not hold up: what we said, and what happened to it. */
export function GraveyardPage({ refreshTick, retracted }: { refreshTick: number; retracted?: number | null }) {
  const { search, hash, navigate } = useRouter();
  const query = parseGraveyardQuery(search, hash);
  const { cause, project, page } = query;
  const go = (change: Partial<GraveyardQuery>) =>
    navigate(graveyardHref({ ...query, page: 1, ...change }), { replace: true, preserveScroll: true });

  const { data, error, loading, isPrevious, retry } = useResource(
    `${graveyardHref(query)}#${refreshTick}`,
    (signal) =>
      api.getGraveyard(
        { cause: cause || undefined, project: project || undefined, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE },
        { signal },
      ),
    { keepPrevious: true },
  );
  const entries = data?.entries ?? [];
  const counts = data?.counts_by_cause;
  const all = counts ? Object.values(counts).reduce((n, c) => n + (c ?? 0), 0) : null;
  const options = (data?.projects ?? []).map((p): [string, string] => [p.slug, projectName(p)]);
  if (project && !options.some(([slug]) => slug === project)) options.unshift([project, projectName({ slug: project })]);
  // A cause nobody has met yet would be a filter that leads nowhere.
  const causes = CAUSE_LABELS.filter(([id]) => (counts?.[id] ?? 0) > 0 || id === cause);

  return (
    <div className="wrap graveyard">
      <header className="page-head">
        <h1>Graveyard</h1>
        <p className="lede">
          These findings did not hold up. We strike out what was wrong, say why, and leave it here for anyone to read.
        </p>
      </header>

      <div className="grave-filters">
        <div className="tabs" role="group" aria-label="What happened">
          <button type="button" className="tab" aria-pressed={!cause} onClick={() => go({ cause: '' })}>
            All{all != null && ` ${all.toLocaleString('en-IN')}`}
          </button>
          {causes.map(([id, label]) => (
            <button key={id} type="button" className="tab" aria-pressed={cause === id} onClick={() => go({ cause: id })}>
              {label}
              {counts && ` ${(counts[id] ?? 0).toLocaleString('en-IN')}`}
            </button>
          ))}
        </div>
        <label>
          <span className="sr-only">Project</span>
          <select className="field" value={project} onChange={(e) => go({ project: e.target.value })}>
            <option value="">All projects</option>
            {options.map(([slug, name]) => (
              <option key={slug} value={slug}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </div>

      {error && (
        <div className="notice is-alert" role="alert">
          <span>This list did not load. {error}</span>
          <button type="button" className="btn-text" onClick={retry}>
            Try again
          </button>
        </div>
      )}
      {!data && loading && (
        <div className="page-loading" role="status">
          <span className="sr-only">Loading</span>
          {Array.from({ length: 6 }, (_, i) => (
            <span key={i} className="ruled" />
          ))}
        </div>
      )}
      {data && entries.length === 0 && (
        <p className="empty">
          <strong>{cause || project ? 'Nothing matches.' : 'Nothing here yet.'}</strong>{' '}
          {cause || project ? <Link to="/graveyard">Show everything</Link> : 'No finding has been taken back.'}
        </p>
      )}
      {entries.length > 0 && (
        <>
          <div className="grave-heads" aria-hidden="true">
            <span>What we said</span>
            <span>What happened</span>
          </div>
          <ol className={isPrevious && loading ? 'graves is-stale' : 'graves'}>
            {entries.map((entry) => (
              <Entry key={entry.id} entry={entry} />
            ))}
          </ol>
        </>
      )}
      <Pager
        page={page}
        lastPage={Math.max(1, Math.ceil((data?.total ?? 0) / PAGE_SIZE))}
        href={(n) => graveyardHref({ ...query, page: n })}
        label="Pages of the graveyard"
      />
      <p className="page-links">
        {retracted != null && retracted > 0 && (
          <Link to="/findings?status=retracted">
            All {retracted.toLocaleString('en-IN')} retracted findings, with the ones whose task was withdrawn too
          </Link>
        )}
        <a href="/graveyard.atom">Follow the graveyard as a feed</a>
      </p>
    </div>
  );
}
