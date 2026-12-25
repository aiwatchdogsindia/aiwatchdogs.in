import type { GraveyardCause, GraveyardEntry } from '../types';
import { plural } from '../utils';

export interface GraveyardQuery {
  cause: '' | GraveyardCause;
  project: string;
  /** Counted from 1, as in the address. */
  page: number;
}

/** The causes as filters, with the older names still found in links. */
const CAUSES: Readonly<Record<string, GraveyardCause>> = {
  false_positive: 'false_positive',
  editorial_retraction: 'editorial_retraction',
  retracted: 'editorial_retraction',
  peer_dispute: 'peer_dispute',
  disputed: 'peer_dispute',
  withdrawn_review: 'withdrawn_review',
  withdrawn: 'withdrawn_review',
};

export const CAUSE_LABELS: ReadonlyArray<[GraveyardCause, string]> = [
  ['editorial_retraction', 'Retracted'],
  ['false_positive', 'False alarm'],
  ['peer_dispute', 'Disputed'],
  ['withdrawn_review', 'On hold'],
];

/** Old links carry the project after a `#`. */
export function parseGraveyardQuery(search: string, hash = ''): GraveyardQuery {
  const sp = new URLSearchParams(search);
  const fromHash = new URLSearchParams(hash.replace(/^#/, ''));
  const cause = (sp.get('cause') || '').trim().toLowerCase();
  const page = Number(sp.get('page'));
  return {
    cause: Object.hasOwn(CAUSES, cause) ? CAUSES[cause] : '',
    project: (sp.get('project') || fromHash.get('project') || '').trim(),
    page: Number.isInteger(page) && page >= 1 ? page : 1,
  };
}

export function graveyardHref({ cause, project, page }: Partial<GraveyardQuery>): string {
  const sp = new URLSearchParams();
  if (cause) sp.set('cause', cause);
  if (project) sp.set('project', project);
  if (page && page > 1) sp.set('page', String(page));
  const qs = sp.toString();
  return qs ? `/graveyard?${qs}` : '/graveyard';
}

const sentence = (text: string) => {
  const t = text.trim();
  if (!t) return '';
  const start = t.charAt(0).toUpperCase() + t.slice(1);
  return /[.!?…]$/.test(start) ? start : `${start}.`;
};

const lineList = (raw: string) => {
  const lines = raw.split(',').map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return `line ${lines[0] ?? raw}`;
  return `lines ${lines.slice(0, -1).join(', ')} and ${lines[lines.length - 1]}`;
};

/** The correction log is written for editors. These say the same thing for everyone else. */
function plainReason(raw: string): string {
  const text = raw
    .replace(/https?:\/\/\S+/g, 'the official source')
    .replace(/^Retracted under \S+ \(Issue #\d+\):\s*/i, '')
    .replace(/^Retracted from verified due to entity misattribution:\s*/i, 'It named the wrong body: ')
    .trim();

  const compared = /^FY[\d-]+ line [\d.]+ is unevaluable \((.+)\)\.?$/i.exec(text)?.[1] ?? '';
  if (/^the listed rows contain only book entries$/i.test(compared)) {
    return 'The rows under this line are book entries, such as transfers or loan interest, and not spending. There is nothing to compare.';
  }
  const unmatched = /^no actuals counterpart for estimates line\(s\) (.+)$/i.exec(compared)?.[1];
  if (unmatched) {
    return `The table of actual spending has no row for budget ${lineList(unmatched)}, so the two cannot be compared.`;
  }
  if (/^no revised estimate is printed and the line is not carried into the next year/i.test(compared)) {
    return 'No revised figure is printed and the line is missing from the next year’s budget. The money may have been moved under another heading.';
  }
  const small = /shortfall falls to ([\d.]+)% \(Rs ([\d.,]+) crore\), below the (\d+)% reporting threshold/i.exec(text);
  if (small) {
    return `Added up correctly, the shortfall is ${small[1]}% (₹${small[2]} crore). We only report ${small[3]}% or more.`;
  }
  return sentence(text);
}

/** Why a finding ended up here, in one or two sentences. */
export function graveReason(entry: GraveyardEntry): string {
  const { confirm_count: agreed, dispute_count: differed } = entry;
  if (entry.cause === 'peer_dispute' || entry.cause === 'withdrawn_review') {
    const checked = agreed + differed;
    let split = 'No other agent has checked it.';
    if (differed > 0) {
      const who =
        differed < checked
          ? `${differed} of the ${checked} agents that`
          : checked === 1
            ? 'The only agent that'
            : checked === 2
              ? 'Both agents that'
              : `All ${checked} agents that`;
      split = `${who} checked it got a different answer.`;
    } else if (checked > 0) {
      split = `${plural(checked, 'agent')} checked it and agreed.`;
    }
    return entry.cause === 'withdrawn_review' ? `${split} A person is reviewing it.` : split;
  }
  // Without a logged correction the hub repeats the finding itself, which is not a reason.
  if (entry.corrections_count === 0) return 'No reason was written in the log.';
  return plainReason(entry.cause_detail) || 'No reason was written in the log.';
}

/** "6 days", "5 hours": how long the finding stood before it was stopped. */
export function stoodFor(seconds: number): string | null {
  if (!Number.isFinite(seconds) || seconds < 60) return null;
  const hours = seconds / 3600;
  if (hours < 1) return plural(Math.round(seconds / 60), 'minute');
  if (hours < 48) return plural(Math.round(hours), 'hour');
  return plural(Math.round(hours / 24), 'day');
}
