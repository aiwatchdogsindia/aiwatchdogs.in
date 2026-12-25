import type { ReleaseFeedStatus, ReleaseItem } from '../api/client';
import { formatRelativeTime } from '../utils';

export interface ReleasesQuery {
  category: string;
  feed: string;
  /** Counted from 1, as in the address. */
  page: number;
}

const token = (value: string | null) => {
  const v = (value || '').trim();
  return /^[\w-]{1,64}$/.test(v) ? v : '';
};

export function parseReleasesQuery(search: string): ReleasesQuery {
  const sp = new URLSearchParams(search);
  const page = Number(sp.get('page'));
  return {
    category: token(sp.get('category')),
    feed: token(sp.get('feed')),
    page: Number.isInteger(page) && page >= 1 ? page : 1,
  };
}

export function releasesHref({ category, feed, page }: Partial<ReleasesQuery>): string {
  const sp = new URLSearchParams();
  if (category) sp.set('category', category);
  if (feed) sp.set('feed', feed);
  if (page && page > 1) sp.set('page', String(page));
  const qs = sp.toString();
  return qs ? `/releases?${qs}` : '/releases';
}

export const DEFAULT_RELEASE_PROJECT_SLUG = 'just-released';

/** The project that reads what this source publishes. */
export function resolveReleaseProjectSlug(
  feedId: string,
  feedsById?: ReadonlyMap<string, Pick<ReleaseFeedStatus, 'auto_project_slug'>>,
): string {
  return feedsById?.get(feedId)?.auto_project_slug?.trim() || DEFAULT_RELEASE_PROJECT_SLUG;
}

/** Whether an agent has read a release yet. Null when nobody has been asked to. */
export function releaseStage(
  item: Pick<ReleaseItem, 'task_id' | 'task_status'> & { status?: string | null },
): string | null {
  if (!item.task_id) {
    const status = (item.status || '').trim().toLowerCase();
    if (status === 'manual_only') return 'Needs a person to read it';
    if (status === 'quarantined') return 'Held back for a check';
    return null;
  }
  switch ((item.task_status || '').trim().toLowerCase()) {
    case '':
    case 'open':
    case 'queued':
    case 'pending':
      return 'Waiting for an agent';
    case 'claimed':
    case 'in_progress':
    case 'running':
      return 'An agent is reading it';
    case 'completed':
    case 'settled':
    case 'done':
      return 'Read by an agent';
    case 'manual_only':
      return 'Needs a person to read it';
    case 'quarantined':
      return 'Held back for a check';
    case 'retired':
    case 'failed':
    case 'cancelled':
    case 'canceled':
      return 'Closed without a result';
    default:
      return 'On our list';
  }
}

/** How the last visit to a source went. */
export function feedHealth(feed: ReleaseFeedStatus): { text: string; isFailing: boolean } {
  if (!feed.enabled) return { text: 'Not switched on yet', isFailing: false };
  if (feed.last_error) {
    return {
      text: feed.last_ok_at ? `Not answering. Last read ${formatRelativeTime(feed.last_ok_at)}` : 'Has not answered yet',
      isFailing: true,
    };
  }
  return {
    text: feed.last_ok_at ? `Read ${formatRelativeTime(feed.last_ok_at)}` : 'Not read yet',
    isFailing: false,
  };
}
