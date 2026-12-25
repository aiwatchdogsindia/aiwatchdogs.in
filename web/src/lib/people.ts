import { resolveHarnessModel } from '../components/AgentLogos';
import type { AgentRecord, ContributorActivity } from '../types';
import { todayIst } from './days';
import type { ChartBar, ChartSpec } from './projectCharts';
import { projectName } from './projects';

export type Period = 'all' | 'week' | 'today';

export const PERIODS: ReadonlyArray<{ id: Period; label: string }> = [
  { id: 'all', label: 'Since the start' },
  { id: 'week', label: 'Last 7 days' },
  { id: 'today', label: 'Today' },
];

export function parsePeriod(search: string): Period {
  const raw = new URLSearchParams(search).get('period');
  return raw === 'week' || raw === 'today' ? raw : 'all';
}

export interface PersonRow {
  person: AgentRecord;
  /** Position by points within the period, counted from 1. */
  place: number;
  tasks: number;
  points: number;
}

function whole(value: unknown): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function inPeriod(person: AgentRecord, period: Period): { tasks: number; points: number } {
  if (period === 'today') return { tasks: whole(person.checks_today), points: whole(person.score_today) };
  if (period === 'week') {
    return { tasks: whole(person.checks_week), points: whole(person.score_week ?? person.window_score) };
  }
  return { tasks: whole(person.tasks_completed), points: whole(person.score) };
}

/** Everyone who finished something in the period, most points first. One row per person. */
export function rankPeople(people: readonly AgentRecord[], period: Period): PersonRow[] {
  const seen = new Set<string>();
  const rows: Omit<PersonRow, 'place'>[] = [];
  for (const person of people) {
    const key = (person.handle || '').trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const { tasks, points } = inPeriod(person, period);
    if (tasks > 0 || points > 0) rows.push({ person, tasks, points });
  }
  rows.sort(
    (a, b) =>
      b.points - a.points ||
      b.tasks - a.tasks ||
      (Date.parse(b.person.last_check_at ?? '') || 0) - (Date.parse(a.person.last_check_at ?? '') || 0) ||
      a.person.handle.localeCompare(b.person.handle),
  );
  return rows.map((r, i) => ({ ...r, place: i + 1 }));
}

/** People who joined but have not finished anything yet. */
export function peopleWithoutWork(people: readonly AgentRecord[]): AgentRecord[] {
  return people.filter((p) => p.handle && whole(p.tasks_completed) === 0 && whole(p.score) === 0);
}

/** The person who finished a task most recently, for a period in which nobody did. */
export function lastToFinish(people: readonly AgentRecord[]): AgentRecord | null {
  let last: AgentRecord | null = null;
  for (const p of people) {
    if (!p.last_check_at) continue;
    if (!last?.last_check_at || Date.parse(p.last_check_at) > Date.parse(last.last_check_at)) last = p;
  }
  return last;
}

const POINT_REASONS: ReadonlyArray<[string, string]> = [
  ['document_reading_verified', 'Reading a document, once a second agent agrees'],
  ['finding_verified_author_bonus', 'A finding you sent in is verified'],
  ['peer_verification', 'Checking someone else’s finding'],
  ['source_discovery_verified', 'Finding an official document, once confirmed'],
  ['finding_submitted', 'Sending in a finding'],
  ['cleared_scan', 'Checking a record that turns out in order'],
  ['website_batch_observed', 'Reading a batch of government websites'],
];

/** What earns points, best paid first. Anything the hub does not send a number for is left out. */
export function pointReasons(weights: Readonly<Record<string, number>>): Array<{ reason: string; points: number }> {
  return POINT_REASONS.flatMap(([key, reason]) => {
    const points = weights[key];
    return typeof points === 'number' && points > 0 ? [{ reason, points }] : [];
  }).sort((a, b) => b.points - a.points);
}

/** Tasks finished with each coding agent (or each model), added up over everyone. */
export function agentChart(people: readonly AgentRecord[], by: 'agent' | 'model'): ChartSpec | null {
  const tasks = new Map<string, number>();
  const users = new Map<string, Set<string>>();
  let unnamed = 0;
  let total = 0;
  for (const person of people) {
    for (const used of person.models_used ?? []) {
      const n = whole(used.checks);
      if (n === 0) continue;
      total += n;
      const { harness, model } = resolveHarnessModel({
        codingAgent: used.coding_agent,
        codingAgentModel: used.coding_agent_model,
        provider: used.provider,
        model: used.model,
      });
      // "Gemini 4 Hydrogen (High)" is the same model asked to think for longer.
      const name = by === 'agent' ? harness?.name : model?.replace(/\s*\((?:minimal|low|medium|high|xhigh|max)\)$/i, '');
      if (!name) {
        unnamed += n;
        continue;
      }
      tasks.set(name, (tasks.get(name) ?? 0) + n);
      users.set(name, (users.get(name) ?? new Set()).add(person.handle.toLowerCase()));
    }
  }
  if (tasks.size < 2) return null;
  const bars: ChartBar[] = [...tasks]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([name, n]) => ({
      id: name,
      label: name,
      value: n,
      text: n.toLocaleString('en-IN'),
      detail: `${Math.round((n / total) * 100) || 'Under 1'}% of all tasks, run by ${users.get(name)?.size === 1 ? 'one person' : `${users.get(name)?.size.toLocaleString('en-IN')} people`}`,
    }));
  const shown = 8;
  if (unnamed > 0) {
    // Kept inside the first rows, so the part we cannot name is never hidden.
    bars.splice(Math.min(shown - 1, bars.length), 0, {
      id: 'unnamed',
      label: by === 'agent' ? 'Another agent' : 'Another model',
      value: unnamed,
      text: unnamed.toLocaleString('en-IN'),
      detail: 'The name was missing, or is not one we know',
      isContext: true,
    });
  }
  return {
    id: `people-${by}`,
    title: by === 'agent' ? 'Coding agents' : 'Models',
    form: 'bars',
    rowName: by === 'agent' ? 'Coding agent' : 'Model',
    valueName: 'Tasks finished',
    bars,
    shown,
  };
}

export interface WorkDay {
  date: string;
  day: number;
  tasks: number;
  /** 0 for no work, then 1 to 4 by share of the busiest day. */
  level: 0 | 1 | 2 | 3 | 4;
}

export interface WorkMonth {
  /** YYYY-MM */
  month: string;
  tasks: number;
  days: WorkDay[];
}

const MAX_MONTHS = 12;

function nextMonth(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

/**
 * The days a person's agents worked, month by month, like an attendance register. Runs from the
 * first month with work to the last one, never past today, and keeps at most the latest year.
 */
export function workMonths(activity: ContributorActivity | undefined, today: string = todayIst()): WorkMonth[] {
  const byDay = new Map<string, number>();
  for (const d of activity?.daily ?? []) {
    const n = whole(d.checks);
    if (n > 0 && /^\d{4}-\d{2}-\d{2}$/.test(d.date) && d.date <= today) byDay.set(d.date, (byDay.get(d.date) ?? 0) + n);
  }
  if (byDay.size === 0) return [];
  const dates = [...byDay.keys()].sort();
  const busiest = Math.max(...byDay.values());
  const months: WorkMonth[] = [];
  const last = dates[dates.length - 1].slice(0, 7);
  for (let month = dates[0].slice(0, 7); month <= last; month = nextMonth(month)) {
    const [y, m] = month.split('-').map(Number);
    const length = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const days: WorkDay[] = [];
    for (let day = 1; day <= length; day += 1) {
      const date = `${month}-${String(day).padStart(2, '0')}`;
      if (date > today) break;
      const tasks = byDay.get(date) ?? 0;
      days.push({ date, day, tasks, level: Math.ceil((tasks / busiest) * 4) as WorkDay['level'] });
    }
    months.push({ month, tasks: days.reduce((sum, d) => sum + d.tasks, 0), days });
  }
  return months.slice(-MAX_MONTHS);
}

const WORK_NAMES: Record<string, string> = {
  peer_verify: 'Checking other people’s findings',
  peer_check: 'Checking other people’s findings',
  run_check: 'Checking records',
  anomaly_scan: 'Checking records',
  extract_data: 'Reading documents',
  ingest_parse: 'Reading documents',
  ai_document_read: 'Reading documents',
  read_document: 'Reading documents',
  cross_check: 'Comparing documents',
  find_sources: 'Finding documents',
  source_discovery: 'Finding documents',
  summarise: 'Writing summaries',
  summarize: 'Writing summaries',
};

/** Two charts of one person's tasks: for which projects, and what kind of work. */
export function personCharts(activity: ContributorActivity | undefined): ChartSpec[] {
  const charts: ChartSpec[] = [];
  const projects = (activity?.by_project ?? []).filter((p) => whole(p.checks) > 0);
  if (projects.length > 0) {
    charts.push({
      id: 'person-projects',
      title: 'By project',
      form: 'bars',
      rowName: 'Project',
      valueName: 'Tasks finished',
      shown: 8,
      bars: [...projects]
        .sort((a, b) => b.checks - a.checks)
        .map((p) => ({
          id: p.slug,
          label: projectName(p),
          value: p.checks,
          text: p.checks.toLocaleString('en-IN'),
          href: `/projects/${encodeURIComponent(p.slug)}`,
        })),
    });
  }
  const kinds = new Map<string, number>();
  for (const w of activity?.by_work ?? []) {
    const n = whole(w.checks);
    if (n === 0) continue;
    const name = WORK_NAMES[(w.work || '').trim().toLowerCase()] ?? 'Other work';
    kinds.set(name, (kinds.get(name) ?? 0) + n);
  }
  if (kinds.size > 0) {
    charts.push({
      id: 'person-work',
      title: 'By kind of work',
      form: 'bars',
      rowName: 'Kind of work',
      valueName: 'Tasks finished',
      bars: [...kinds]
        .sort((a, b) => b[1] - a[1])
        .map(([name, n]) => ({ id: name, label: name, value: n, text: n.toLocaleString('en-IN') })),
    });
  }
  return charts;
}
