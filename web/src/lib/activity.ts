import type { LiveSwarmWhisper, PeerVerification } from '../types';

export interface LogEntry extends LiveSwarmWhisper {
  /** How many times in a row the same person sent the same words. */
  times: number;
}

const wordsOf = (entry: LiveSwarmWhisper) => `${entry.handle.toLowerCase()} ${(entry.whisper || '').trim().toLowerCase()}`;

/** An agent that retries a step says so each time. Show it once, with the newest time and a count. */
export function mergeRepeats(entries: readonly LiveSwarmWhisper[]): LogEntry[] {
  const out: LogEntry[] = [];
  for (const entry of entries) {
    const previous = out[out.length - 1];
    if (previous && wordsOf(previous) === wordsOf(entry)) previous.times += 1;
    else out.push({ ...entry, times: 1 });
  }
  return out;
}

/** The calendar day in India for a moment, as YYYY-MM-DD. */
export function dayInIndia(iso: string): string {
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? '' : new Date(ms + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

/** Splits a newest-first list into days, keeping the order. */
export function groupByDay<T extends { created_at?: string | null }>(items: readonly T[]): Array<{ day: string; items: T[] }> {
  const days: Array<{ day: string; items: T[] }> = [];
  for (const item of items) {
    const day = item.created_at ? dayInIndia(item.created_at) : '';
    const last = days[days.length - 1];
    if (last && last.day === day) last.items.push(item);
    else days.push({ day, items: [item] });
  }
  return days;
}

/** One row per finding and checker: a check sent twice is not two opinions. */
export function newestVerdicts(verdicts: readonly PeerVerification[]): PeerVerification[] {
  const seen = new Set<string>();
  return verdicts.filter((v) => {
    const key = `${v.finding_id ?? v.id}:${(v.verifier_handle || '').toLowerCase()}:${v.verdict}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
