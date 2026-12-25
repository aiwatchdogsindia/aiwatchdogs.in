import type { ReactNode } from 'react';
import { groupByDay, mergeRepeats, type LogEntry } from '../lib/activity';
import { clockInIndia, formatDay, todayIst } from '../lib/days';
import { Link } from '../router';
import type { LiveSwarmWhisper } from '../types';
import { formatDateTimeIst, formatRelativeTime } from '../utils';

/** Messages sometimes start with the sender's handle, which is already printed beside them. */
function messageText(entry: LiveSwarmWhisper): string {
  const text = (entry.whisper || '').trim();
  const handle = entry.handle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const plain = text.replace(new RegExp(`^@?${handle}\\s*[:—-]?\\s+`, 'i'), '');
  const words = plain || text;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function Rows({
  entries,
  projectNames,
  isByDay,
}: {
  entries: readonly LogEntry[];
  projectNames?: ReadonlyMap<string, string>;
  isByDay: boolean;
}) {
  return (
    <ol className="log">
      {entries.map((entry, i) => {
        const project = entry.project_slug ? projectNames?.get(entry.project_slug) : undefined;
        return (
          <li key={entry.id ?? `${entry.created_at}-${i}`} className="log-row">
            <time dateTime={entry.created_at} title={formatDateTimeIst(entry.created_at)}>
              {isByDay ? clockInIndia(entry.created_at) : formatRelativeTime(entry.created_at)}
            </time>
            <div>
              <p className="log-text">
                {entry.finding_id != null ? (
                  <Link to={`/findings/${encodeURIComponent(String(entry.finding_id))}`}>{messageText(entry)}</Link>
                ) : (
                  messageText(entry)
                )}
              </p>
              <p className="log-meta">
                {entry.handle && (
                  <Link to={`/a/${encodeURIComponent(entry.handle)}`}>@{entry.handle.replace(/^@/, '')}</Link>
                )}
                {project && entry.project_slug && (
                  <>
                    {' in '}
                    <Link to={`/projects/${encodeURIComponent(entry.project_slug)}`}>{project}</Link>
                  </>
                )}
                {entry.times > 1 && `, ${entry.times.toLocaleString('en-IN')} times`}
              </p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** A running log: the time in the margin, who did it and what they did beside it. */
export function ActivityLog({
  entries,
  projectNames,
  isByDay = false,
  empty,
}: {
  entries: readonly LiveSwarmWhisper[];
  /** Short project names by slug, to say what the work was for. */
  projectNames?: ReadonlyMap<string, string>;
  /** Put the clock time in the margin, under a heading for each day. */
  isByDay?: boolean;
  empty?: ReactNode;
}) {
  if (entries.length === 0) return <>{empty ?? null}</>;
  const merged = mergeRepeats(entries);
  if (!isByDay) return <Rows entries={merged} projectNames={projectNames} isByDay={false} />;
  const today = todayIst();
  return (
    <>
      {groupByDay(merged).map(({ day, items }) => (
        <section key={day || 'undated'} className="log-day">
          <h3>{day === today ? 'Today' : day ? formatDay(day) : 'Date not recorded'}</h3>
          <Rows entries={items} projectNames={projectNames} isByDay />
        </section>
      ))}
    </>
  );
}
