import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { api, type FindingsCalendar as CalendarData } from '../api/client';
import { formatDay, isValidCalendarDate, todayIst } from '../lib/days';
import { useResource } from '../lib/resource';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-IN', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** Cells for a Monday-first month grid: null for the padding before the 1st. */
function monthCells(month: string): Array<string | null> {
  const [y, m] = month.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const lead = (first.getUTCDay() + 6) % 7; // Monday = 0
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells: Array<string | null> = Array.from({ length: lead }, () => null);
  for (let d = 1; d <= daysInMonth; d += 1) cells.push(`${month}-${String(d).padStart(2, '0')}`);
  return cells;
}

/**
 * A month of findings: each day shows how many the agents made (India Standard Time), shaded by
 * volume. Picking a day filters the list to it.
 */
export function FindingsCalendar({
  selected,
  mission,
  onSelect,
}: {
  selected: string;
  mission?: string;
  onSelect: (day: string) => void;
}) {
  const [month, setMonth] = useState(() =>
    (isValidCalendarDate(selected) ? selected : todayIst()).slice(0, 7),
  );
  useEffect(() => {
    if (isValidCalendarDate(selected)) setMonth(selected.slice(0, 7));
  }, [selected]);

  const { data, error, retry } = useResource<CalendarData>(
    `calendar:${mission ?? ''}:${month}`,
    (signal) => api.getFindingsCalendar(month, mission, { signal }),
    { maxAgeMs: 300_000 },
  );
  // The hub sends the first day it has with every month, so remember it while months load.
  const [first, setFirst] = useState<{ mission: string; month: string } | null>(null);
  const firstDate = data?.first_date;
  useEffect(() => {
    if (firstDate) setFirst({ mission: mission ?? '', month: firstDate.slice(0, 7) });
  }, [firstDate, mission]);
  const firstMonth = first && first.mission === (mission ?? '') ? first.month : null;

  const counts = useMemo(() => new Map((data?.days ?? []).map((d) => [d.date, d.count])), [data]);
  const max = Math.max(1, ...counts.values());
  const today = todayIst();
  const canGoBack = firstMonth != null ? month > firstMonth : Boolean(data);
  const canGoForward = month < today.slice(0, 7);

  return (
    <section className="calendar" aria-label="Findings by day">
      <div className="calendar-head">
        <button
          type="button"
          className="btn-text"
          onClick={() => canGoBack && setMonth(shiftMonth(month, -1))}
          aria-disabled={!canGoBack || undefined}
          aria-label="Previous month"
        >
          <ChevronLeft size={18} aria-hidden="true" />
        </button>
        <strong aria-live="polite">{monthLabel(month)}</strong>
        <button
          type="button"
          className="btn-text"
          onClick={() => canGoForward && setMonth(shiftMonth(month, 1))}
          aria-disabled={!canGoForward || undefined}
          aria-label="Next month"
        >
          <ChevronRight size={18} aria-hidden="true" />
        </button>
      </div>
      <div className="calendar-grid" role="group" aria-label={`Days in ${monthLabel(month)}`}>
        {WEEKDAYS.map((w) => (
          <span key={w} className="calendar-weekday" aria-hidden="true">
            {w}
          </span>
        ))}
        {monthCells(month).map((day, i) => {
          if (!day) return <span key={`pad-${i}`} />;
          const n = counts.get(day) ?? 0;
          const level = n === 0 ? 0 : Math.min(4, Math.ceil((n / max) * 4));
          const label = `${formatDay(day)}: ${n.toLocaleString('en-IN')} finding${n === 1 ? '' : 's'}`;
          return (
            <button
              key={day}
              type="button"
              className="calendar-day"
              data-level={level}
              data-today={day === today || undefined}
              disabled={n === 0 && day !== selected}
              onClick={() => onSelect(day === selected ? '' : day)}
              title={label}
              aria-label={label}
              aria-pressed={day === selected}
            >
              <span>{Number(day.slice(8))}</span>
              {n > 0 && <small>{n.toLocaleString('en-IN')}</small>}
            </button>
          );
        })}
      </div>
      <p className="calendar-note">
        {data ? (
          `${data.total.toLocaleString('en-IN')} finding${data.total === 1 ? '' : 's'} in ${monthLabel(month)}. Pick a day to see them.`
        ) : error ? (
          <>
            The calendar did not load.{' '}
            <button type="button" className="btn-text" onClick={retry}>
              Try again
            </button>
          </>
        ) : (
          'Loading this month.'
        )}
      </p>
    </section>
  );
}
