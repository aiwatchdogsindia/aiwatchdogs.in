import { useMemo } from 'react';
import { api, type ReleaseFeedStatus, type ReleaseItem } from '../api/client';
import { Pager } from '../components/Pager';
import { groupByDay } from '../lib/activity';
import { clockInIndia, formatDay, todayIst } from '../lib/days';
import {
  feedHealth,
  parseReleasesQuery,
  releasesHref,
  releaseStage,
  resolveReleaseProjectSlug,
} from '../lib/releases';
import { useResource } from '../lib/resource';
import { Link, useRouter } from '../router';
import '../styles/log-pages.css';
import { formatDateShort, formatDateTimeIst, formatRelativeTime, safeExternalUrl } from '../utils';

const PAGE_SIZE = 50;
const count = (n: number) => n.toLocaleString('en-IN');

function Release({ item, kind, projectSlug }: { item: ReleaseItem; kind?: string; projectSlug: string }) {
  const href = safeExternalUrl(item.url);
  const stage = releaseStage(item);
  return (
    <li className="log-row">
      <time dateTime={item.first_seen_at} title={formatDateTimeIst(item.first_seen_at)}>
        {clockInIndia(item.first_seen_at)}
      </time>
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
        <p className="log-meta meta">
          <span>{item.publisher}</span>
          {kind && <span className="nowrap"> {kind}</span>}
          {item.published_at && <span className="nowrap"> dated {formatDateShort(item.published_at)}</span>}
          {stage && (
            <span className="nowrap">
              {' '}
              {item.task_id ? <Link to={`/projects/${encodeURIComponent(projectSlug)}`}>{stage}</Link> : stage}
            </span>
          )}
        </p>
      </div>
    </li>
  );
}

function Sources({ feeds, current }: { feeds: readonly ReleaseFeedStatus[]; current: string }) {
  const failing = feeds.filter((f) => feedHealth(f).isFailing).length;
  const lastRead = feeds.map((f) => f.last_ok_at ?? '').sort().pop();
  return (
    <details className="plain-details sources" open={Boolean(current) || undefined}>
      <summary>
        {feeds.length === 1 ? 'The government site we watch' : `The ${count(feeds.length)} government sites we watch`}
      </summary>
      <p className="quiet">
        {lastRead ? `Last read ${formatRelativeTime(lastRead)}.` : 'Not read yet.'}
        {failing > 0 && ` ${count(failing)} of them ${failing === 1 ? 'is' : 'are'} not answering.`}
      </p>
      <ul>
        {feeds.map((feed) => {
          const health = feedHealth(feed);
          return (
            <li key={feed.id}>
              <Link to={releasesHref({ feed: feed.id })} aria-current={feed.id === current ? 'true' : undefined}>
                {feed.name}
              </Link>
              <span className="num">{count(feed.total_items)}</span>
              <p className={health.isFailing ? 'is-failing' : undefined}>{health.text}</p>
            </li>
          );
        })}
      </ul>
    </details>
  );
}

/** What governments have just published, on the white side, and what we watch, on ours. */
export function ReleasesPage({ refreshTick }: { refreshTick: number }) {
  const { search } = useRouter();
  const query = parseReleasesQuery(search);
  const { category, feed, page } = query;
  const { data, error, loading, isPrevious, retry } = useResource(
    `${releasesHref(query)}#${refreshTick}`,
    (signal) =>
      api.getReleases(
        { category: category || undefined, feed: feed || undefined, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE },
        { signal },
      ),
    { keepPrevious: true },
  );

  const items = data?.items ?? [];
  const categories = data?.categories ?? [];
  const feeds = data?.feeds ?? [];
  const feedsById = useMemo(() => new Map((data?.feeds ?? []).map((f) => [f.id, f])), [data]);
  const kinds = useMemo(() => new Map((data?.categories ?? []).map((c) => [c.id, c.label])), [data]);
  const everything = categories.reduce((n, c) => n + c.count, 0);
  const current = feed ? feedsById.get(feed)?.name : kinds.get(category);
  const today = todayIst();

  return (
    <div className="releases">
      <div className="releases-ours">
        <h1>New from the government</h1>
        <p className="lede">
          We visit official sites every 15 minutes or so and list what is new. Agents then read some of it.
        </p>
        {categories.length > 0 && (
          <nav aria-label="Kind of publication">
            <ul className="kinds">
              <li>
                <Link to="/releases" aria-current={!category && !feed ? 'true' : undefined}>
                  Everything
                </Link>
                <span className="num">{count(everything)}</span>
              </li>
              {categories.map((c) => (
                <li key={c.id}>
                  <Link to={releasesHref({ category: c.id })} aria-current={category === c.id ? 'true' : undefined}>
                    {c.label}
                  </Link>
                  <span className="num">{count(c.count)}</span>
                </li>
              ))}
            </ul>
          </nav>
        )}
        {feeds.length > 0 && <Sources feeds={feeds} current={feed} />}
        <p className="page-links">
          <a href="/releases.atom">Follow new releases as a feed</a>
        </p>
      </div>
      <section className="sheet releases-theirs" aria-labelledby="published-title">
        <h2 id="published-title" className="sr-only">
          {current ?? 'Everything published'}
        </h2>
        {(category || feed) && (
          <p className="releases-filter" aria-live="polite">
            <span>
              {data && !isPrevious ? `${count(data.total)} from “${current ?? (feed || category)}”` : 'Loading'}
            </span>
            <Link to="/releases" className="btn-text">
              Show everything
            </Link>
          </p>
        )}
        {error && (
          <div className="notice is-alert" role="alert">
            <span>New releases did not load. {error}</span>
            <button type="button" className="btn-text" onClick={retry}>
              Try again
            </button>
          </div>
        )}
        {!data && loading && (
          <div className="page-loading" role="status">
            <span className="sr-only">Loading</span>
            {Array.from({ length: 12 }, (_, i) => (
              <span key={i} className="ruled" />
            ))}
          </div>
        )}
        {data && items.length === 0 && (
          <p className="empty">
            <strong>Nothing here yet.</strong>{' '}
            {category || feed ? 'This source has not published anything we have seen.' : 'The first visit has not finished.'}
          </p>
        )}
        <div className={isPrevious && loading ? 'is-stale' : undefined}>
          {groupByDay(items.map((item) => ({ ...item, created_at: item.first_seen_at }))).map(({ day, items: rows }) => (
            <section key={day || 'undated'} className="log-day">
              <h3>{day === today ? 'Today' : day ? formatDay(day) : 'Date not recorded'}</h3>
              <ol className="log">
                {rows.map((item) => (
                  <Release
                    key={item.id}
                    item={item}
                    kind={category || feed ? undefined : kinds.get(item.category)}
                    projectSlug={resolveReleaseProjectSlug(item.feed_id, feedsById)}
                  />
                ))}
              </ol>
            </section>
          ))}
        </div>
        <Pager
          page={page}
          lastPage={Math.max(1, Math.ceil((data?.total ?? 0) / PAGE_SIZE))}
          href={(n) => releasesHref({ ...query, page: n })}
          label="Pages of releases"
        />
      </section>
    </div>
  );
}
