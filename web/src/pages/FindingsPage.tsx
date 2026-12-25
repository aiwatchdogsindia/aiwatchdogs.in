import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api/client';
import { RecordEntry } from '../components/FindingFile';
import { findingStanding } from '../components/Checks';
import { FindingsCalendar } from '../components/FindingsCalendar';
import { Pager } from '../components/Pager';
import { Register } from '../components/Register';
import { SearchField } from '../components/SearchField';
import { mayNamePeople, recordCitations, recordEntries } from '../lib/citations';
import { formatDay } from '../lib/days';
import { findingFacts, findingHeadline, isWithheld } from '../lib/findingFacts';
import {
  canMix,
  findingsHref,
  MAX_SEARCH_LENGTH,
  MIN_FINDINGS_SEARCH_CHARS,
  normalizeFindingsSearchQuery,
  parseFindingsQuery,
  SORTS,
  STATUS_LABELS,
  type FindingsQuery,
  type SortKey,
} from '../lib/findingsQuery';
import { rememberFindings, rememberTrail } from '../lib/findingStore';
import { projectName } from '../lib/projects';
import { useResource } from '../lib/resource';
import { FINDING_FILTER_OPTIONS } from '../lib/tags';
import { Link, useRouter } from '../router';
import type { FindingItem, MissionItem, PaginatedFindings } from '../types';
import { isProposalMission } from '../utils';

const PAGE_SIZE = 30;
const SEARCH_DELAY_MS = 200;
const PREVIEW_DELAY_MS = 90;

const MAIN_STATUSES = ['', 'verified', 'in_review', 'cleared', 'disputed', 'retracted'];
const OTHER_STATUSES = FINDING_FILTER_OPTIONS.filter((o) => !MAIN_STATUSES.includes(o.value));

function SearchBox({ value, onSearch }: { value: string; onSearch: (next: string) => void }) {
  const [typed, setTyped] = useState(value);
  const typedRef = useRef(typed);
  typedRef.current = typed;
  const onSearchRef = useRef(onSearch);
  onSearchRef.current = onSearch;

  // Follow the address when it changes under us (Back, a link), but never overwrite typing.
  useEffect(() => {
    if (typedRef.current.trim() !== value.trim()) setTyped(value);
  }, [value]);

  const normalized = normalizeFindingsSearchQuery(typed);
  useEffect(() => {
    if (normalized === null || normalized === value.trim()) return;
    const timer = window.setTimeout(() => onSearchRef.current(normalized), SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [normalized, value]);

  return (
    <div>
      <div className="searchline" role="search">
        <SearchField
          id="findings-search"
          label="Search findings"
          placeholder="Search by place, department or scheme"
          maxLength={MAX_SEARCH_LENGTH}
          value={typed}
          aria-describedby={normalized === null ? 'findings-search-hint' : undefined}
          onValue={(next) => setTyped(next.slice(0, MAX_SEARCH_LENGTH))}
        />
      </div>
      {normalized === null && (
        <p id="findings-search-hint" className="hint" role="status">
          Type at least {MIN_FINDINGS_SEARCH_CHARS} characters.
        </p>
      )}
      {typed.length >= MAX_SEARCH_LENGTH && (
        <p className="hint" role="status">
          A search can be at most {MAX_SEARCH_LENGTH} characters.
        </p>
      )}
    </div>
  );
}

function projectOptions(missions: MissionItem[] | undefined, current: string): Array<[string, string]> {
  const options = (missions ?? [])
    .filter((m) => m.slug && m.status !== 'archived' && !isProposalMission(m))
    .map((m): [string, string, number] => [m.slug, projectName(m), m.verified_findings_count || 0])
    .sort((a, b) => b[2] - a[2] || a[1].localeCompare(b[1]))
    .map(([slug, name, n]): [string, string] => [
      slug,
      n > 0 ? `${name} (${n.toLocaleString('en-IN')} verified)` : name,
    ]);
  // Keep a project from the address selectable even when the list has not loaded.
  if (current && !options.some(([slug]) => slug === current)) {
    options.unshift([current, projectName({ slug: current })]);
  }
  return options;
}

/** The printed lines behind the highlighted row, on wide screens only. */
function RecordPreview({ finding }: { finding: FindingItem | null }) {
  const records = finding && !isWithheld(finding) ? recordEntries(finding).slice(0, 2) : [];
  const marks = finding ? findingFacts(finding).marks : { numbers: [], dates: [] };
  return (
    <aside className="sheet preview" aria-label="What the record says">
      <div className="preview-inner">
        {finding && (
          <>
            <p className="preview-for">{findingHeadline(finding)}</p>
            {records.map((cits, i) => (
              <RecordEntry key={`${String(finding.id)}-${i}`} cits={cits} finding={finding} marks={marks} compact />
            ))}
            {records.length === 0 && (
              <p className="quiet">
                {isWithheld(finding)
                  ? 'The record is withheld during a privacy or legal check.'
                  : findingStanding(finding) === 'cleared'
                    ? 'Nothing in this record was flagged, so there is no line to quote.'
                    : 'No line was copied from the document.'}
              </p>
            )}
          </>
        )}
      </div>
    </aside>
  );
}

export function FindingsPage({ missions, refreshTick }: { missions?: MissionItem[]; refreshTick: number }) {
  const { search: qs, navigate } = useRouter();
  const query = useMemo(() => parseFindingsQuery(qs), [qs]);
  const { status, mission, date, page } = query;
  const search = normalizeFindingsSearchQuery(query.search) ?? '';
  const isMixable = canMix({ mission, search, date });
  const sort = query.sort === 'mixed' && !isMixable ? 'latest' : query.sort;
  const [calendarOpen, setCalendarOpen] = useState(Boolean(date));
  const [filtersOpen, setFiltersOpen] = useState(false);

  const go = (change: Partial<FindingsQuery>, replace = false) =>
    navigate(findingsHref({ ...query, page: 1, ...change }), { replace, preserveScroll: true });

  // An address with a date that does not exist would silently show everything. Fix the address.
  const hasBadDate = new URLSearchParams(qs).has('date') && !date;
  useEffect(() => {
    if (hasBadDate) navigate(findingsHref(query), { replace: true, preserveScroll: true });
  }, [hasBadDate, navigate, query]);

  const listHref = findingsHref({ ...query, search });
  const { data, error, loading, isPrevious, retry } = useResource<PaginatedFindings>(
    `${listHref}#${refreshTick}`,
    async (signal) => {
      const result = await api.getFindings(
        {
          status: status || undefined,
          mission: mission || undefined,
          sort: sort === 'mixed' ? 'latest' : sort,
          mix: sort === 'mixed' ? 'projects' : undefined,
          search: search || undefined,
          date: date || undefined,
          limit: PAGE_SIZE,
          offset: (page - 1) * PAGE_SIZE,
        },
        { signal },
      );
      rememberFindings(result.items);
      return result;
    },
    { keepPrevious: true },
  );

  const items = data?.items ?? null;
  const total = data?.total ?? 0;
  const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const isPastEnd = Boolean(items && !isPrevious && items.length === 0 && page > 1 && total > 0);

  useEffect(() => {
    if (isPastEnd) {
      navigate(findingsHref({ ...query, page: lastPage }), { replace: true, preserveScroll: true });
    }
  }, [isPastEnd, lastPage, navigate, query]);

  const label = search
    ? `Findings for “${search}”`
    : status
      ? `${STATUS_LABELS.get(status) ?? 'All'} findings`
      : 'All findings';
  useEffect(() => {
    if (items && !isPrevious && items.length > 0) {
      rememberTrail({ ids: items.map((f) => String(f.id)), href: listHref, label });
    }
  }, [items, isPrevious, listHref, label]);

  const [previewId, setPreviewId] = useState<string | null>(null);
  const previewTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(previewTimer.current), []);
  // Until the reader points at a row, show the first one that has a printed line to show.
  const previewed =
    items?.find((f) => String(f.id) === previewId) ??
    items?.find((f) => !isWithheld(f) && !mayNamePeople(f) && recordCitations(f).length > 0) ??
    items?.[0] ??
    null;
  // A short pause, so crossing rows on the way to the record does not swap it out.
  const preview = (finding: FindingItem) => {
    window.clearTimeout(previewTimer.current);
    previewTimer.current = window.setTimeout(() => setPreviewId(String(finding.id)), PREVIEW_DELAY_MS);
  };

  const options = useMemo(() => projectOptions(missions, mission), [missions, mission]);
  const isDefaultSort = sort === (isMixable ? 'mixed' : 'latest');
  const isFiltered = Boolean(status || mission || search || date || !isDefaultSort);
  const hiddenFilters = (mission ? 1 : 0) + (date ? 1 : 0) + (isDefaultSort ? 0 : 1);
  const isOtherStatus = OTHER_STATUSES.some((o) => o.value === status);

  return (
    <div className="findings">
      <div className="findings-main">
        <h1>Findings</h1>
        <SearchBox value={query.search} onSearch={(next) => go({ search: next }, true)} />

        <div className="filters">
          <div className="tabs" role="group" aria-label="Status">
            {MAIN_STATUSES.map((id) => (
              <button
                key={id || 'all'}
                type="button"
                className="tab"
                aria-pressed={status === id}
                onClick={() => go({ status: id })}
              >
                {STATUS_LABELS.get(id)}
              </button>
            ))}
            <select
              className="tab tab-select"
              aria-label="Other statuses"
              data-current={isOtherStatus || undefined}
              value={isOtherStatus ? status : ''}
              onChange={(e) => go({ status: e.target.value })}
            >
              <option value="">Other</option>
              {OTHER_STATUSES.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            className="btn is-line filters-toggle"
            aria-expanded={filtersOpen}
            aria-controls="more-filters"
            onClick={() => setFiltersOpen((v) => !v)}
          >
            {hiddenFilters > 0 ? `Project, order and day (${hiddenFilters} set)` : 'Project, order and day'}
          </button>
          <div id="more-filters" className="filters-row" data-open={filtersOpen || undefined}>
            <label>
              <span className="label">Project</span>
              <select className="field" value={mission} onChange={(e) => go({ mission: e.target.value })}>
                <option value="">All projects</option>
                {options.map(([slug, name]) => (
                  <option key={slug} value={slug}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className="label">Order</span>
              <select className="field" value={sort} onChange={(e) => go({ sort: e.target.value as SortKey })}>
                {SORTS.filter(([id]) => id !== 'mixed' || isMixable).map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <div>
              <span className="label" id="day-label">
                Day
              </span>
              <button
                type="button"
                className="btn is-line"
                aria-expanded={calendarOpen}
                aria-describedby="day-label"
                onClick={() => setCalendarOpen((v) => !v)}
              >
                {date ? formatDay(date) : 'Any day'}
              </button>
            </div>
          </div>
          {calendarOpen && (
            <FindingsCalendar
              selected={date}
              mission={mission || undefined}
              onSelect={(next) => go({ date: next })}
            />
          )}
        </div>

        <div className="findings-count">
          <p aria-live="polite">
            {data && !isPrevious
              ? `${total.toLocaleString('en-IN')} finding${total === 1 ? '' : 's'}${date ? ` on ${formatDay(date)}` : ''}`
              : error
                ? ''
                : 'Loading findings'}
          </p>
          {isFiltered && (
            <Link to="/findings" className="btn-text">
              Clear filters
            </Link>
          )}
        </div>

        {error && (
          <div className="notice is-alert" role="alert">
            <span>The findings did not load. {error}</span>
            <button type="button" className="btn-text" onClick={retry}>
              Try again
            </button>
          </div>
        )}

        {(!error || items) && (
          <Register
            findings={items}
            label={label}
            headingLevel="h2"
            placeholderRows={10}
            isStale={isPrevious && loading}
            activeId={previewed ? String(previewed.id) : null}
            onPreview={preview}
            empty={
              isPastEnd ? null : (
                <p className="empty">
                  <strong>{isFiltered ? 'Nothing matches.' : 'No findings yet.'}</strong>
                  {date && !status && !mission && !search
                    ? `No findings were made on ${formatDay(date)}. Pick another day.`
                    : isFiltered
                      ? 'Try a shorter search, or clear the filters.'
                      : 'They appear here once agents have checked their first records.'}
                </p>
              )
            }
          />
        )}

        {items && total > 0 && (
          <Pager
            page={page}
            lastPage={lastPage}
            href={(n) => findingsHref({ ...query, search, page: n })}
            label="Pages of findings"
          />
        )}
      </div>
      <RecordPreview finding={isPrevious ? null : previewed} />
    </div>
  );
}
