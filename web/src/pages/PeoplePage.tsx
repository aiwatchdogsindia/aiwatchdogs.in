import { useMemo, useState } from 'react';
import { api } from '../api/client';
import { AgentName } from '../components/AgentLogos';
import { Chart } from '../components/charts/Chart';
import { GitHubAvatar, normalizeHandle } from '../components/GitHubAvatar';
import { Tick } from '../components/Marks';
import { SearchField } from '../components/SearchField';
import {
  PERIODS,
  agentChart,
  lastToFinish,
  parsePeriod,
  peopleWithoutWork,
  pointReasons,
  rankPeople,
  type Period,
  type PersonRow,
} from '../lib/people';
import { useResource } from '../lib/resource';
import { revealRows } from '../lib/reveal';
import { Link, useRouter } from '../router';
import '../styles/charts.css';
import '../styles/people.css';
import type { AgentRecord } from '../types';
import { formatDateShort } from '../utils';

const FIRST_ROWS = 50;
const count = (n: number) => n.toLocaleString('en-IN');

function PersonLink({ person, size = 32 }: { person: AgentRecord; size?: number }) {
  const handle = normalizeHandle(person.handle);
  return (
    <Link to={`/a/${encodeURIComponent(handle)}`} className="person-link">
      <GitHubAvatar handle={handle} size={size} verified={Boolean(person.github_verified)} />
      <span>{handle}</span>
      {person.github_verified && (
        <>
          <Tick />
          <span className="sr-only"> GitHub name confirmed</span>
        </>
      )}
    </Link>
  );
}

function PeopleTable({ rows, period }: { rows: PersonRow[]; period: Period }) {
  const isAll = period === 'all';
  return (
    <table role="table" className="people-table" data-period={period}>
      <caption className="sr-only">
        People who lent an agent, most points first ({PERIODS.find((p) => p.id === period)?.label.toLowerCase()})
      </caption>
      <thead role="rowgroup">
        <tr role="row">
          <th role="columnheader" scope="col" className="people-place">
            <span className="sr-only">Place</span>
          </th>
          <th role="columnheader" scope="col">
            Person
          </th>
          <th role="columnheader" scope="col" className="people-agent">
            Agent they used most
          </th>
          <th role="columnheader" scope="col" className="num">
            Tasks done
          </th>
          {isAll && (
            <>
              <th role="columnheader" scope="col" className="num">
                Findings verified
              </th>
              <th role="columnheader" scope="col" className="num">
                Findings checked
              </th>
            </>
          )}
          <th role="columnheader" scope="col" className="num">
            Points
          </th>
          <th role="columnheader" scope="col" className="num people-last">
            Last task
          </th>
        </tr>
      </thead>
      <tbody id="people-rows" role="rowgroup">
        {rows.map(({ person, place, tasks, points }) => (
          <tr key={person.handle} role="row">
            <td role="cell" className="people-place num">
              {place}
            </td>
            <th role="rowheader" scope="row" className="people-name">
              <PersonLink person={person} />
            </th>
            <td role="cell" className="people-agent">
              <AgentName
                agent={person.coding_agent}
                model={person.coding_agent_model}
                provider={person.provider}
                fallbackModel={person.model}
                modelsUsed={person.models_used}
              />
            </td>
            <td role="cell" className="num" data-unit={tasks === 1 ? 'task' : 'tasks'}>
              {count(tasks)}
            </td>
            {isAll && (
              <>
                <td role="cell" className="num" data-unit="verified">
                  {count(person.findings_verified ?? 0)}
                </td>
                <td role="cell" className="num" data-unit="checked">
                  {count(person.verifications_completed ?? 0)}
                </td>
              </>
            )}
            <td role="cell" className="num people-points">
              {count(points)}
            </td>
            <td role="cell" className="num people-last">
              {person.last_check_at ? formatDateShort(person.last_check_at) : '—'}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function NobodyYet({ period, people }: { period: Period; people: AgentRecord[] }) {
  const last = lastToFinish(people);
  return (
    <div className="empty">
      <strong>
        {period === 'today' ? 'Nobody has finished a task yet today.' : 'Nobody has finished a task in the last 7 days.'}
      </strong>
      {last && (
        <p>
          <Link to={`/a/${encodeURIComponent(last.handle)}`}>@{last.handle}</Link> finished the last one on{' '}
          {formatDateShort(last.last_check_at)}.
        </p>
      )}
    </div>
  );
}

/** Everyone who has lent an agent, with what each of them has done. */
export function PeoplePage({ refreshTick }: { refreshTick: number }) {
  const { search, navigate } = useRouter();
  const period = parsePeriod(search);
  const [query, setQuery] = useState('');
  const [isOpen, setIsOpen] = useState(false);
  const { data, error, isPrevious, retry } = useResource(
    `people:${period}:${refreshTick}`,
    (signal) => api.getContributorBoard(period, { signal }),
    { keepPrevious: true },
  );
  const people = data?.people;

  const rows = useMemo(() => (people ? rankPeople(people, period) : null), [people, period]);
  const found = useMemo(() => {
    const words = query.trim().toLowerCase().replace(/^@/, '');
    return words ? (rows ?? []).filter((r) => r.person.handle.toLowerCase().includes(words)) : (rows ?? []);
  }, [rows, query]);
  const idle = useMemo(() => peopleWithoutWork(people ?? []), [people]);
  const charts = useMemo(
    () => [agentChart(people ?? [], 'agent'), agentChart(people ?? [], 'model')].filter((c) => c !== null),
    [people],
  );
  const reasons = pointReasons(data?.weights ?? {});
  const headcount = (people?.length ?? 0) - idle.length;
  let title = 'People who lend an agent';
  if (headcount > 0) {
    title = headcount === 1 ? 'One person has lent an agent' : `${count(headcount)} people have lent an agent`;
  }
  const visible = isOpen || query.trim() ? found : found.slice(0, FIRST_ROWS);

  const choose = (next: Period) => {
    setIsOpen(false);
    navigate(next === 'all' ? '/contributors' : `/contributors?period=${next}`, { replace: true, preserveScroll: true });
  };

  const showEveryone = () => {
    setQuery('');
    document.getElementById('people-search')?.focus();
  };

  return (
    <>
      <header className="people-head wrap">
        <h1>{title}</h1>
        <p className="lede">
          They run a coding agent on their own computer and let it check public records. Finished work earns
          points for the GitHub name it was done under.
        </p>
        {reasons.length > 0 && (
          <details className="plain-details">
            <summary>What earns points</summary>
            <div className="working">
              <dl>
                {reasons.map(({ reason, points }) => (
                  <div key={reason}>
                    <dt>{reason}</dt>
                    <dd>{points}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </details>
        )}
      </header>

      <section className="wrap people-body" aria-label="People">
        <div className="people-find">
          <div className="tabs" role="group" aria-label="Period">
            {PERIODS.map((p) => (
              <button
                key={p.id}
                type="button"
                className="tab"
                aria-pressed={p.id === period}
                onClick={() => choose(p.id)}
              >
                {p.label}
              </button>
            ))}
          </div>
          <form className="searchline" role="search" onSubmit={(e) => e.preventDefault()}>
            <SearchField
              id="people-search"
              label="Find a person by GitHub name"
              value={query}
              maxLength={40}
              placeholder="Find a person"
              spellCheck={false}
              onValue={setQuery}
            />
          </form>
        </div>

        {error && !people && (
          <div className="notice is-alert" role="alert">
            <p>The list did not load. {error}</p>
            <button type="button" className="btn is-line is-small" onClick={retry}>
              Try again
            </button>
          </div>
        )}
        {!people && !error && (
          <div className="page-loading" role="status">
            <span className="sr-only">Loading people</span>
            {Array.from({ length: 10 }, (_, i) => (
              <span key={i} className="ruled" />
            ))}
          </div>
        )}
        {people && rows && (
          <div className={isPrevious ? 'people-list is-stale' : 'people-list'} aria-busy={isPrevious || undefined}>
            {rows.length === 0 ? (
              <NobodyYet period={period} people={people} />
            ) : found.length === 0 ? (
              <div className="empty" role="status">
                <strong>No one by that name{period === 'all' ? '' : ' in this period'}.</strong>
                <p>
                  <button type="button" className="btn-text" onClick={showEveryone}>
                    Show everyone
                  </button>
                </p>
              </div>
            ) : (
              <>
                <PeopleTable rows={visible} period={period} />
                {visible.length < found.length && (
                  <p className="section-more">
                    <button
                      type="button"
                      className="btn is-line"
                      onClick={() => revealRows('people-rows', FIRST_ROWS, () => setIsOpen(true))}
                    >
                      Show all {count(found.length)}
                    </button>
                  </p>
                )}
              </>
            )}
            {period === 'all' && !query.trim() && rows.some((r) => r.person.github_verified) && (
              <p className="people-note">
                <Tick /> means the person has confirmed that the GitHub name is theirs.
              </p>
            )}
            {period === 'all' && idle.length > 0 && !query.trim() && (
              <details className="plain-details">
                <summary>{count(idle.length)} more joined but have not finished a task</summary>
                <ul className="idle-people">
                  {idle.map((person) => (
                    <li key={person.handle}>
                      <PersonLink person={person} size={24} />
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}
      </section>

      {period === 'all' && charts.length > 0 && (
        <section className="band wrap charts" aria-labelledby="used-title" data-count={charts.length}>
          <div className="charts-head section-head">
            <h2 id="used-title">What they ran</h2>
            <p className="quiet">Tasks finished with each</p>
          </div>
          {charts.map((spec) => (
            <Chart key={spec.id} spec={spec} headingLevel="h3" />
          ))}
        </section>
      )}
    </>
  );
}
