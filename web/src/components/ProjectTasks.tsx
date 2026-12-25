import { useEffect, useId, useMemo, useState } from 'react';
import { api } from '../api/client';
import { useResource } from '../lib/resource';
import { getTaskTag, getWorkTypeTag } from '../lib/tags';
import { Link } from '../router';
import type { MissionItem, MissionTask, ProjectTaskPage, ProjectTaskStatusFilter } from '../types';
import { copyToClipboard, formatTokens, safeBuildTaskJoinPrompt, safeExternalUrl } from '../utils';
import { SearchField } from './SearchField';
import { useToast } from './Toast';

const PAGE_SIZE = 15;
const SEARCH_DELAY_MS = 250;
const MAX_TASK_SEARCH = 120;
export const MIN_SERVER_TASK_SEARCH_CHARS = 2;

/** The hub rejects one-letter searches. Returns null while only one letter is typed. */
export function normalizeServerTaskSearchQuery(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return '';
  if (Array.from(trimmed).length < MIN_SERVER_TASK_SEARCH_CHARS) return null;
  return trimmed;
}

const TABS: Array<[ProjectTaskStatusFilter, string]> = [
  ['open', 'Open'],
  ['claimed', 'Being done'],
  ['completed', 'Done'],
  ['all', 'All'],
];

function statusGroup(task: MissionTask): ProjectTaskStatusFilter {
  if (task.status === 'completed' || task.status === 'settled') return 'completed';
  if (task.status === 'claimed' || task.status === 'in_progress') return 'claimed';
  return 'open';
}

/** One page of a small project, whose tasks all arrive with the project itself. */
export function pageOfTasks(
  tasks: readonly MissionTask[],
  status: ProjectTaskStatusFilter,
  query: string,
  offset: number,
  limit = PAGE_SIZE,
): Pick<ProjectTaskPage, 'tasks' | 'total' | 'counts'> {
  const q = query.trim().toLowerCase();
  const found = q
    ? tasks.filter((t) =>
        [t.title, t.id, t.claimed_by_handle, t.claimed_by].some((v) => String(v ?? '').toLowerCase().includes(q)),
      )
    : [...tasks];
  const counts = { all: found.length, open: 0, claimed: 0, completed: 0 };
  for (const t of found) counts[statusGroup(t) as 'open' | 'claimed' | 'completed'] += 1;
  const rows = status === 'all' ? found : found.filter((t) => statusGroup(t) === status);
  return { tasks: rows.slice(offset, offset + limit), total: rows.length, counts };
}

/** Lets an agent that works inside the browser use the search box as a WebMCP tool. */
const forBrowserAgents = (slug: string): Record<string, string> => ({
  toolname: 'filter_project_tasks',
  tooldescription: `Search the tasks of project ${slug} by title, task ID or volunteer.`,
});

function CopyTask({ project, task }: { project: MissionItem; task: MissionTask }) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const line = safeBuildTaskJoinPrompt(project.slug, String(task.id), project.methodology_code);
  const copy = async () => {
    if (await copyToClipboard(line)) {
      setCopied(true);
      toast('Line copied. Paste it into your coding agent.');
    } else {
      toast('Could not copy. Try the line for the whole project above.');
    }
  };
  return (
    <button
      type="button"
      className="btn-text"
      aria-label={`Copy the line for ${task.title || 'this task'}`}
      onClick={() => void copy()}
    >
      {copied ? 'Copied' : 'Copy its line'}
    </button>
  );
}

function TaskLinks({ project, task }: { project: MissionItem; task: MissionTask }) {
  const method = (task.methodology_code || project.methodology_code || '').toUpperCase();
  const source = safeExternalUrl(task.retrieval_url);
  const isDone = statusGroup(task) === 'completed';
  const base = `/api/missions/${encodeURIComponent(project.slug)}`;
  const id = encodeURIComponent(String(task.id));
  const isReading = method === 'R1' && task.work_type !== 'cross_check' && isDone;
  return (
    <>
      {source && (method === 'W1' || method === 'R1') && (
        <a href={source} target="_blank" rel="noopener noreferrer">
          {method === 'W1' ? 'Websites in this task (CSV)' : 'Official document'}
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
      )}
      {method === 'W1' && isDone && <a href={`${base}/observations/${id}`}>What was seen (JSON)</a>}
      {isReading && task.reading_verified && <a href={`${base}/readings/${id}`}>What was read (JSON)</a>}
      {isReading && !task.reading_verified && task.reading_verification_status === 'pending_second_model' && (
        <span>Waiting for a second model</span>
      )}
      {isReading && !task.reading_verified && task.reading_verification_status === 'disputed_reading' && (
        <span>Readings differ, held for review</span>
      )}
    </>
  );
}

function TaskRow({ project, task }: { project: MissionItem; task: MissionTask }) {
  const kind = getWorkTypeTag(task.work_type || task.task_type, task.methodology_code || project.methodology_code);
  const status = getTaskTag(task.status);
  const agent = task.claimed_by_handle ?? task.claimed_by;
  const used = task.usage?.tokens_used;
  const isOpen = task.status === 'queued';
  return (
    <li className="task">
      <div>
        <p className="task-title">{task.title || 'Audit task'}</p>
        <p className="task-links">
          <span>{kind.label}</span>
          <TaskLinks project={project} task={task} />
        </p>
      </div>
      <p className="task-who">
        {agent && <Link to={`/a/${encodeURIComponent(agent)}`}>@{agent}</Link>}
        <span className="num">
          {used != null
            ? `${formatTokens(used)} tokens`
            : task.estimated_tokens != null
              ? `about ${formatTokens(task.estimated_tokens)} tokens`
              : ''}
        </span>
      </p>
      <p className="task-do">
        {isOpen ? <CopyTask project={project} task={task} /> : <span className="quiet">{status.label}</span>}
      </p>
    </li>
  );
}

/** Every task of a project: what is open, who is on it and what is done. */
export function ProjectTasks({ project, openCount }: { project: MissionItem; openCount: number }) {
  const searchId = useId();
  const [status, setStatus] = useState<ProjectTaskStatusFilter>(openCount > 0 ? 'open' : 'all');
  const [typed, setTyped] = useState('');
  const [query, setQuery] = useState('');
  const [offset, setOffset] = useState(0);

  const normalized = normalizeServerTaskSearchQuery(typed);
  useEffect(() => {
    if (normalized === null || normalized === query) return;
    const timer = window.setTimeout(() => {
      setQuery(normalized);
      setOffset(0);
    }, SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [normalized, query]);

  const isPaged = Boolean(project.tasks_truncated);
  const remote = useResource<ProjectTaskPage>(
    isPaged ? `tasks:${project.slug}:${status}:${query}:${offset}` : null,
    (signal) =>
      api.getProjectTasks(project.slug, { status, q: query, kind: 'all', offset, limit: PAGE_SIZE }, signal),
    { keepPrevious: true },
  );
  const local = useMemo(
    () => (isPaged ? null : pageOfTasks(project.tasks ?? [], status, query, offset)),
    [isPaged, project.tasks, status, query, offset],
  );
  const page = isPaged ? remote.data : local;
  const total = page?.total ?? 0;
  const lastOffset = Math.max(0, Math.ceil(total / PAGE_SIZE) - 1) * PAGE_SIZE;

  // The last open tasks can be taken while someone is on page 9. Step back to where there are rows.
  const isPastEnd = Boolean(page && !remote.isPrevious && page.tasks.length === 0 && offset > 0);
  useEffect(() => {
    if (isPastEnd) setOffset(lastOffset);
  }, [isPastEnd, lastOffset]);

  if (!isPaged && (project.tasks ?? []).length === 0) return null;
  const pick = (next: ProjectTaskStatusFilter) => {
    setStatus(next);
    setOffset(0);
  };

  return (
    <div className="tasks">
      <div className="tasks-find">
        <div className="tabs" role="group" aria-label="Task status">
          {TABS.map(([id, label]) => (
            <button key={id} type="button" className="tab" aria-pressed={status === id} onClick={() => pick(id)}>
              {label} {page && <span className="num">{page.counts[id].toLocaleString('en-IN')}</span>}
            </button>
          ))}
        </div>
        <form
          className="searchline"
          role="search"
          onSubmit={(e) => e.preventDefault()}
          {...forBrowserAgents(project.slug)}
        >
          <SearchField
            id={searchId}
            label="Search tasks"
            name="query"
            {...{ toolparamdescription: 'Part of a task title, a task ID or the GitHub name of a volunteer' }}
            value={typed}
            maxLength={MAX_TASK_SEARCH}
            placeholder="Search tasks"
            onValue={setTyped}
          />
        </form>
      </div>

      {remote.error && !remote.loading && (
        <div className="notice is-alert" role="alert">
          <span>The tasks did not load. {remote.error}</span>
          <button type="button" className="btn-text" onClick={remote.retry}>
            Try again
          </button>
        </div>
      )}
      {!page && !remote.error && (
        <p className="empty" role="status">
          Loading tasks
        </p>
      )}
      {page && page.tasks.length === 0 && !isPastEnd && (
        <p className="empty">
          <strong>{query ? 'No task matches.' : status === 'open' ? 'Nothing is open.' : 'No tasks here.'}</strong>
          {query
            ? 'Try a shorter search.'
            : status === 'open'
              ? 'Every task so far has been taken. New ones appear when new records come out.'
              : ''}
        </p>
      )}
      {page && page.tasks.length > 0 && (
        <ol className="task-list" aria-label="Tasks" aria-busy={remote.isPrevious || undefined}>
          {page.tasks.map((task) => (
            <TaskRow key={String(task.id)} project={project} task={task} />
          ))}
        </ol>
      )}

      {total > PAGE_SIZE && (
        <nav className="pager" aria-label="Pages of tasks">
          <button
            type="button"
            className="btn-text"
            aria-disabled={offset === 0 || undefined}
            onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
          >
            Previous
          </button>
          <span className="num" aria-live="polite">
            {(offset + 1).toLocaleString('en-IN')} to {Math.min(offset + PAGE_SIZE, total).toLocaleString('en-IN')} of{' '}
            {total.toLocaleString('en-IN')}
          </span>
          <button
            type="button"
            className="btn-text"
            aria-disabled={offset >= lastOffset || undefined}
            onClick={() => setOffset(Math.min(lastOffset, offset + PAGE_SIZE))}
          >
            Next
          </button>
        </nav>
      )}
    </div>
  );
}
