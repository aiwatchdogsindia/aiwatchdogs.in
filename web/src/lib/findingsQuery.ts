import { isValidCalendarDate } from './days';
import { FINDING_FILTER_OPTIONS } from './tags';

export const MAX_SEARCH_LENGTH = 120;
export const MIN_FINDINGS_SEARCH_CHARS = 2;

/**
 * The hub rejects one-letter searches with HTTP 422. Returns null while only one letter is typed,
 * so callers wait instead of asking.
 */
export function normalizeFindingsSearchQuery(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return '';
  if (Array.from(trimmed).length < MIN_FINDINGS_SEARCH_CHARS) return null;
  return trimmed;
}

/** `mixed` is newest first, taking projects in turn so no single one fills a page. */
export type SortKey = 'mixed' | 'latest' | 'oldest' | 'most_read' | 'largest' | 'top';

export const SORTS: Array<[SortKey, string]> = [
  ['mixed', 'Newest from every project'],
  ['latest', 'Newest first'],
  ['oldest', 'Oldest first'],
  ['most_read', 'Most read'],
  ['largest', 'Largest amount'],
  ['top', 'Most upvoted'],
];

export const STATUS_LABELS = new Map(
  FINDING_FILTER_OPTIONS.map((o) => [o.value, o.value ? o.label : 'All']),
);

export interface FindingsQuery {
  status: string;
  mission: string;
  sort: SortKey;
  search: string;
  date: string;
  /** Counted from 1, as in the address. */
  page: number;
}

/** Reads the filters from the address. Anything unknown falls back to the default. */
export function parseFindingsQuery(qs: string): FindingsQuery {
  const sp = new URLSearchParams(qs);
  const rawStatus = (sp.get('status') || '').trim().toLowerCase();
  const status = rawStatus === 'peer_review' ? 'in_review' : rawStatus;
  const sort = (sp.get('sort') || '').trim().toLowerCase();
  const date = sp.get('date') || '';
  const page = Number(sp.get('page'));
  return {
    status: STATUS_LABELS.has(status) ? status : '',
    mission: (sp.get('mission') || '').trim(),
    sort: SORTS.some(([id]) => id === sort) ? (sort as SortKey) : 'mixed',
    search: (sp.get('search') ?? sp.get('q') ?? '').slice(0, MAX_SEARCH_LENGTH),
    date: isValidCalendarDate(date) ? date : '',
    page: Number.isInteger(page) && page >= 1 ? page : 1,
  };
}

/** Taking projects in turn only means something while the whole register is on show. */
export function canMix(query: Partial<FindingsQuery>): boolean {
  return !query.mission && !query.search?.trim() && !query.date;
}

/** The shortest address for these filters: defaults are left out. */
export function findingsHref(query: Partial<FindingsQuery>): string {
  const sp = new URLSearchParams();
  const defaultSort = canMix(query) ? 'mixed' : 'latest';
  if (query.status) sp.set('status', query.status);
  if (query.mission) sp.set('mission', query.mission);
  if (query.search?.trim()) sp.set('search', query.search.trim());
  if (query.date) sp.set('date', query.date);
  if (query.sort && query.sort !== 'mixed' && query.sort !== defaultSort) sp.set('sort', query.sort);
  if (query.page && query.page > 1) sp.set('page', String(query.page));
  const qs = sp.toString();
  return qs ? `/findings?${qs}` : '/findings';
}
