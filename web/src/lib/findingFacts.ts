import type { Citation, FindingItem } from '../types';
import {
  assuranceTiming,
  custodyCompensation,
  extractAssuranceMetrics,
  extractAuditingGovernmentExamsMetrics,
  extractInnocentButLockedUpMetrics,
  extractOnlyOneBidMetrics,
  extractSovereignLiesMetrics,
  formatAssuranceStatus,
  formatDateShort,
  formatInr,
  plural,
  publishedSchemeExposure,
  sanitizeSchemeElapsedDays,
} from '../utils';
import { plainTitle } from './titles';

/**
 * Every audit method records different numbers. This module turns any finding into the same three
 * things, so one layout can show them all:
 *
 * - `figure`: the single number (or word) the finding is about, with a few words of context
 * - `working`: the sum behind it, as rows a reader can check by hand
 * - `marks`: the raw values to look for in the printed line, so the page can underline them
 *
 * It only restates recorded values. It never infers one, and a withheld finding yields nothing.
 */
export interface KeyFigure {
  value: string;
  /** Words that finish the sentence the value starts. May be empty. */
  label: string;
  /** False when the value is a word ("Dropped"), which is set smaller than a number. */
  numeric: boolean;
}

export interface WorkingRow {
  label: string;
  value: string;
  /** The result of the rows above it. */
  total?: boolean;
  /** A sentence rather than a figure: set under its label instead of beside it. */
  long?: boolean;
}

export interface FindingMarks {
  numbers: number[];
  dates: string[];
}

export interface FindingFacts {
  figure: KeyFigure | null;
  working: WorkingRow[];
  marks: FindingMarks;
}

type Metrics = Record<string, unknown>;

const NOTHING: FindingFacts = { figure: null, working: [], marks: { numbers: [], dates: [] } };

const UNIT_RUPEES: Record<string, number> = {
  crore: 1e7,
  crores: 1e7,
  lakh: 1e5,
  lakhs: 1e5,
  thousand: 1e3,
  thousands: 1e3,
  rupee: 1,
  rupees: 1,
  inr: 1,
};

const WITHHELD_STATUSES = new Set(['quarantined', 'withheld']);

/** Held back for a privacy or legal check, whichever of the hub's three fields says so. */
export function isWithheld(
  finding: Pick<FindingItem, 'status' | 'editorial_status' | 'quarantined'>,
): boolean {
  return (
    Boolean(finding.quarantined) ||
    [finding.status, finding.editorial_status].some((s) => WITHHELD_STATUSES.has((s || '').trim().toLowerCase()))
  );
}

/** Rupees in words people use: ₹1,51,000 crore, ₹89.3 lakh, ₹45,000. */
export function rupees(amount: number | null | undefined): string {
  return formatInr(amount).replace(/ Cr$/, ' crore').replace(/ L$/, ' lakh');
}

/** One decimal place at most: 50.33 -> 50.3, 22.0 -> 22. */
export function oneDecimal(value: number): string {
  return value.toLocaleString('en-IN', { maximumFractionDigits: 1 });
}

function percent(value: number): string {
  return `${oneDecimal(Math.abs(value))}%`;
}

/**
 * Percentages are recorded to two places, so 50.85 would become 50.9 here when the title, worked out
 * from the amounts, says 50.8. Where the two differ only by rounding, say what the title says.
 */
function percentAsTitled(value: number, finding: FindingItem): string {
  const titles = `${finding.headline ?? ''} ${finding.title ?? ''}`;
  for (const [, said] of titles.matchAll(/(\d+(?:\.\d+)?)%/g)) {
    if (Math.abs(Number(said) - Math.abs(value)) < 0.06) return percent(Number(said));
  }
  return percent(value);
}

function count(value: number): string {
  return value.toLocaleString('en-IN');
}

function num(metrics: Metrics, key: string): number | null {
  const value = metrics[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function text(metrics: Metrics, key: string): string | null {
  const value = metrics[key];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function numbers(...values: Array<number | null | undefined>): number[] {
  return values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v !== 0);
}

function dates(...values: Array<string | null | undefined>): string[] {
  return values.filter((v): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v));
}

function isNumeric(value: string): boolean {
  return /\d/.test(value);
}

function figure(value: string, label = ''): KeyFigure {
  return { value, label, numeric: isNumeric(value) };
}

function budgetLine(finding: FindingItem, metrics: Metrics): FindingFacts {
  const inRupees = (v: number | null) =>
    v == null ? null : v * (UNIT_RUPEES[(text(metrics, 'unit') ?? 'crore').toLowerCase()] ?? 1e7);
  const budgeted = num(metrics, 'budget_estimate');
  const revised = num(metrics, 'revised_estimate');
  const spent = num(metrics, 'actual');
  const isRevision = text(metrics, 'compare') === 'revised_vs_budget_estimate';
  const later = isRevision ? revised : spent;
  const pct = isRevision ? num(metrics, 'revised_cut_pct') : num(metrics, 'unspent_pct');
  const gap = isRevision
    ? num(metrics, 'revised_cut') ?? (budgeted != null && revised != null ? budgeted - revised : null)
    : num(metrics, 'unspent') ?? (budgeted != null && spent != null ? budgeted - spent : null);
  const less = (pct ?? gap ?? 0) >= 0;

  const working: WorkingRow[] = [];
  if (budgeted != null) working.push({ label: 'Budgeted', value: rupees(inRupees(budgeted)) });
  if (later != null) {
    working.push({ label: isRevision ? 'Revised to' : 'Spent', value: rupees(inRupees(later)) });
  }
  if (gap != null && working.length === 2) {
    const label = isRevision ? (less ? 'Cut by' : 'Raised by') : less ? 'Not spent' : 'Spent over budget';
    working.push({ label, value: rupees(inRupees(Math.abs(gap))), total: true });
  }
  const added = num(metrics, 'rows_added');
  if (added != null && added > 1) {
    working.push({ label: 'Added up from', value: plural(added, 'printed line') });
  }

  let label = less ? 'below budget' : 'above budget';
  if (isRevision) label = less ? 'cut in the revised budget' : 'added in the revised budget';
  return {
    figure: pct != null ? figure(percentAsTitled(pct, finding), label) : null,
    working,
    marks: { numbers: numbers(budgeted, later), dates: [] },
  };
}

function policeBudget(finding: FindingItem, metrics: Metrics): FindingFacts {
  const factor = UNIT_RUPEES[(text(metrics, 'unit') ?? 'crore').toLowerCase()] ?? 1e7;
  const compare = text(metrics, 'compare');
  const pct = num(metrics, 'pct_difference');
  const above = (pct ?? 0) >= 0;
  let first: [string, number | null] = ['Budgeted', num(metrics, 'be')];
  let second: [string, number | null] = ['Revised to', num(metrics, 're')];
  let against = 'the first budget';
  if (compare === 'be_next_vs_re') {
    first = ['Revised estimate this year', num(metrics, 're')];
    second = ['Budget for next year', num(metrics, 'be_next')];
    against = 'the revised estimate';
  } else if (compare === 'be_vs_actual') {
    first = ['Spent the year before', num(metrics, 'actual')];
    second = ['Budgeted', num(metrics, 'be')];
    against = 'the last actual spending';
  } else if (compare === 'actual_vs_be_of_actual_year') {
    first = ['Budgeted', num(metrics, 'be_of_actual_year')];
    second = ['Spent', num(metrics, 'actual')];
    against = 'budget';
  }
  const working: WorkingRow[] = [];
  for (const [label, value] of [first, second]) {
    if (value != null) working.push({ label, value: rupees(value * factor) });
  }
  if (first[1] != null && second[1] != null) {
    const gap = second[1] - first[1];
    working.push({
      label: gap >= 0 ? 'Higher by' : 'Lower by',
      value: rupees(Math.abs(gap) * factor),
      total: true,
    });
  }
  return {
    figure: pct != null ? figure(percentAsTitled(pct, finding), `${above ? 'above' : 'below'} ${against}`) : null,
    working,
    marks: { numbers: numbers(first[1], second[1]), dates: [] },
  };
}

function singleTeacherSchools(finding: FindingItem, metrics: Metrics): FindingFacts {
  const schools = num(metrics, 'single_teacher_schools');
  const all = num(metrics, 'total_schools');
  const share = num(metrics, 'single_teacher_share_pct');
  const students = num(metrics, 'single_teacher_enrolments');
  const perTeacher = num(metrics, 'students_per_single_teacher');
  const perSchool = num(metrics, 'gov_primary_teachers_per_school');
  const primaries = num(metrics, 'gov_primary_1_5_schools');
  const teachers = num(metrics, 'gov_primary_1_5_teachers');
  const signal = text(metrics, 'signal_category');

  if (signal === 'gov_primary_understaffed' && perSchool != null) {
    const working: WorkingRow[] = [];
    if (teachers != null) working.push({ label: 'Teachers in government primary schools', value: count(teachers) });
    if (primaries != null) working.push({ label: 'Government primary schools', value: count(primaries) });
    working.push({
      label: 'Teachers per school',
      value: perSchool.toLocaleString('en-IN', { maximumFractionDigits: 2 }),
      total: true,
    });
    return {
      figure: figure(
        perSchool.toLocaleString('en-IN', { maximumFractionDigits: 2 }),
        'teachers in each school, on average',
      ),
      working,
      marks: { numbers: numbers(teachers, primaries), dates: [] },
    };
  }

  const working: WorkingRow[] = [];
  if (signal === 'severe_single_teacher_overcrowding' && perTeacher != null) {
    if (students != null) working.push({ label: 'Students in one-teacher schools', value: count(students) });
    if (schools != null) working.push({ label: 'One-teacher schools', value: count(schools) });
    working.push({ label: 'Students per teacher', value: oneDecimal(perTeacher), total: true });
    return {
      figure: figure(oneDecimal(perTeacher), 'students to one teacher'),
      working,
      marks: { numbers: numbers(schools, students), dates: [] },
    };
  }
  if (all != null) working.push({ label: 'All schools', value: count(all) });
  if (schools != null) working.push({ label: 'With one teacher', value: count(schools) });
  if (share != null) working.push({ label: 'Share', value: percentAsTitled(share, finding), total: true });
  if (students != null) working.push({ label: 'Students in them', value: count(students) });
  return {
    figure: schools != null ? figure(count(schools), 'schools with one teacher') : null,
    working,
    marks: { numbers: numbers(schools, all, students), dates: [] },
  };
}

function parliamentPromise(metrics: Metrics): FindingFacts {
  const rec = extractAssuranceMetrics(metrics);
  if (!rec) return NOTHING;
  const status = rec.recordedStatus ? formatAssuranceStatus(rec.recordedStatus) : null;
  const timing = assuranceTiming(status?.key, rec.daysElapsed, rec.fulfillmentDays);
  let key: KeyFigure | null = null;
  if (status?.key === 'pending' && timing) {
    key = figure(plural(timing.days, 'day'), 'and still pending');
  } else if (status?.key === 'fulfilled') {
    key = timing ? figure(plural(timing.days, 'day'), 'to a follow-up') : figure('Marked done');
  } else if (status?.key === 'dropped') {
    key = figure('Dropped', timing ? `after ${plural(timing.days, 'day')}` : '');
  } else if (status?.key === 'partly') {
    key = figure('Partly done', timing ? `after ${plural(timing.days, 'day')}` : '');
  } else if (status) {
    key = figure(status.label);
  }
  const working: WorkingRow[] = [];
  if (rec.promiseDate) working.push({ label: 'Promised on', value: formatDateShort(rec.promiseDate) });
  if (rec.house) working.push({ label: 'In', value: rec.house });
  if (rec.extensionsCount != null && rec.extensionsCount > 0) {
    working.push({ label: 'Extensions sought', value: count(rec.extensionsCount) });
  }
  if (rec.extensionUpto) working.push({ label: 'Extended to', value: formatDateShort(rec.extensionUpto) });
  if (rec.followupDate) working.push({ label: 'Follow-up dated', value: formatDateShort(rec.followupDate) });
  if (status) working.push({ label: 'Recorded status', value: status.label, total: true });
  return {
    figure: key,
    working,
    marks: { numbers: [], dates: dates(rec.promiseDate, rec.followupDate) },
  };
}

function oneBid(finding: FindingItem, metrics: Metrics): FindingFacts {
  const rec = extractOnlyOneBidMetrics(metrics);
  if (!rec) return NOTHING;
  const value =
    finding.monetary_exposure_inr != null && finding.monetary_exposure_inr > 0
      ? finding.monetary_exposure_inr
      : rec.targetTenderValueInr;
  const bids = rec.effectiveBids ?? rec.bidsReceived;
  const wins = rec.winnerTotalWins;
  const singleBid = bids === 1 || rec.bidsReceived === 1;
  let key: KeyFigure | null = null;
  if (singleBid) key = figure('1 bid', value ? `for ${rupees(value)}` : 'received');
  else if (wins != null && wins > 1) key = figure(count(wins), 'contracts, one winner name');
  else if (value) key = figure(rupees(value), 'contract');

  const working: WorkingRow[] = [];
  if (value) {
    working.push({
      label: rec.awardValueInr ? 'Contract value' : 'Estimated value',
      value: rupees(value),
    });
  }
  if (rec.bidsReceived != null) working.push({ label: 'Bids received', value: count(rec.bidsReceived) });
  if (rec.technicallyQualifiedBids != null && rec.technicallyQualifiedBids !== rec.bidsReceived) {
    working.push({ label: 'Bids that qualified', value: count(rec.technicallyQualifiedBids) });
  }
  if (rec.bidWindowDays != null) working.push({ label: 'Open for bids', value: plural(rec.bidWindowDays, 'day') });
  if (wins != null && wins > 1) {
    working.push({ label: 'Same winner name on', value: plural(wins, 'contract') });
    if (rec.winnerSingleBidWins) {
      working.push({ label: 'With only one bid', value: `${count(rec.winnerSingleBidWins)} of those` });
    }
  }
  return {
    figure: key,
    working,
    marks: {
      numbers: numbers(rec.awardValueInr, rec.tenderEstimateInr),
      dates: dates(rec.publishDate, rec.closeDate, rec.awardDate),
    },
  };
}

function schemePromise(finding: FindingItem, metrics: Metrics): FindingFacts {
  const rec = extractSovereignLiesMetrics(metrics, finding.monetary_exposure_inr);
  const amount = publishedSchemeExposure(finding);
  const days = rec ? rec.daysFromPromiseToWalkback : sanitizeSchemeElapsedDays(metrics);
  let key: KeyFigure | null = null;
  if (amount != null) key = figure(rupees(amount), 'at issue');
  else if (days != null && days > 0) key = figure(plural(days, 'day'), 'between promise and change');
  const working: WorkingRow[] = [];
  if (rec?.promisedMetric) working.push({ label: 'Promised', value: rec.promisedMetric, long: true });
  if (rec?.revisedMetric) working.push({ label: 'Later record', value: rec.revisedMetric, long: true });
  if (rec?.promiseDate) working.push({ label: 'Promise dated', value: formatDateShort(rec.promiseDate) });
  if (rec?.walkbackDate) working.push({ label: 'Change dated', value: formatDateShort(rec.walkbackDate) });
  if (days != null && days > 0) working.push({ label: 'Time between', value: plural(days, 'day'), total: true });
  return {
    figure: key,
    working,
    marks: { numbers: [], dates: dates(rec?.promiseDate, rec?.walkbackDate) },
  };
}

const EXAM_WORDS: Record<string, [string, string]> = {
  cancelled_after_conduct: ['Cancelled', 'after it was held'],
  cancelled_before_conduct: ['Cancelled', 'before it was held'],
  partial_reexam_or_glitch: ['Re-test', 'for some candidates'],
  postponed: ['Postponed', ''],
  rescheduled: ['Rescheduled', ''],
  delayed: ['Delayed', ''],
  flawless_conduct: ['On schedule', ''],
};

const COUNTS_DAYS = ['delayed', 'rescheduled', 'postponed'];

/** The hub writes an outcome as a rule ("P9-POSTPONED") or as a category ("postponed"). */
function examOutcome(raw: string | null): string | null {
  const name = (raw ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_').replace(/^p9_/, '');
  if (!name) return null;
  return name === 'flawless' || name === 'cleared' ? 'flawless_conduct' : name;
}

function examNotice(metrics: Metrics): FindingFacts {
  const rec = extractAuditingGovernmentExamsMetrics(metrics);
  if (!rec) return NOTHING;
  const kind = examOutcome(rec.disruptionType || rec.signalCategory);
  const delayed = rec.delayDays != null && rec.delayDays > 0;
  let key: KeyFigure | null = null;
  if (kind) {
    const words = EXAM_WORDS[kind] ?? [kind.charAt(0).toUpperCase() + kind.slice(1).replace(/_/g, ' '), ''];
    const countsDays = COUNTS_DAYS.includes(kind);
    key =
      countsDays && delayed
        ? figure(plural(rec.delayDays as number, 'day'), 'later than announced')
        : figure(words[0], words[1]);
  }
  const working: WorkingRow[] = [];
  if (rec.scheduledDate) working.push({ label: 'Announced for', value: formatDateShort(rec.scheduledDate) });
  if (rec.actualOrEventDate && rec.actualOrEventDate !== rec.scheduledDate) {
    // Without a counted delay the later date is only the date of the notice, not a new exam date.
    const moved = delayed && kind != null && COUNTS_DAYS.includes(kind);
    working.push({ label: moved ? 'Moved to' : 'Notice dated', value: formatDateShort(rec.actualOrEventDate) });
  }
  if (delayed) working.push({ label: 'Days between', value: count(rec.delayDays as number), total: true });
  if (rec.affectedCandidatesCount) {
    working.push({ label: 'Candidates affected', value: count(rec.affectedCandidatesCount) });
  }
  return {
    figure: key,
    working,
    marks: {
      numbers: numbers(rec.affectedCandidatesCount),
      dates: dates(rec.scheduledDate, rec.actualOrEventDate),
    },
  };
}

function custodyRecord(finding: FindingItem, metrics: Metrics): FindingFacts {
  const rec = extractInnocentButLockedUpMetrics(metrics);
  const paid = custodyCompensation(finding, rec);
  const days = rec?.overrunDays ?? null;
  let key: KeyFigure | null = null;
  if (days != null && days > 0) key = figure(plural(days, 'day'), 'of extra custody');
  else if (paid != null) key = figure(rupees(paid), 'compensation ordered');
  const working: WorkingRow[] = [];
  const ordered = rec?.acquittalOrderDate ?? null;
  const released = rec?.releaseDate ?? null;
  // Some orders look back on custody that ended years earlier. Their dates do not add up to the
  // days counted, so they must not be laid out as a sum.
  const span = ordered && released ? (Date.parse(released) - Date.parse(ordered)) / 86_400_000 : null;
  const isSum = span != null && days != null && Math.abs(span - days) <= 2;
  if (ordered) {
    working.push({
      label: isSum || !days ? 'Release ordered' : 'Order dated',
      value: formatDateShort(ordered),
    });
  }
  if (released && (isSum || !days)) working.push({ label: 'Released', value: formatDateShort(released) });
  if (days != null && days > 0) {
    working.push({ label: 'Extra custody', value: plural(days, 'day'), total: isSum });
  }
  if (paid != null) working.push({ label: 'Compensation ordered', value: rupees(paid) });
  if (working.length === 0 && rec) {
    const court = rec.contemptCourt || rec.acquittalCourt;
    if (court) working.push({ label: 'Court', value: court });
    const date = rec.contemptOrderDate || rec.documentDate;
    if (date) working.push({ label: 'Order dated', value: formatDateShort(date) });
    if (rec.prisonName) working.push({ label: 'Prison', value: rec.prisonName });
  }
  return {
    figure: key,
    working,
    marks: {
      numbers: numbers(days, paid),
      dates: dates(rec?.acquittalOrderDate, rec?.releaseDate, rec?.contemptOrderDate),
    },
  };
}

function auditorReport(finding: FindingItem, metrics: Metrics): FindingFacts {
  const undisclosed = metrics.amount_disclosed !== undefined && metrics.amount_disclosed !== true;
  const crore = num(metrics, 'quantified_impact_crore');
  const amount = undisclosed
    ? null
    : crore != null
      ? crore * 1e7
      : num(metrics, 'amount_inr') ?? finding.monetary_exposure_inr;
  const working: WorkingRow[] = [];
  const report = text(metrics, 'report_no');
  const para = text(metrics, 'para_id');
  const page = num(metrics, 'page');
  if (report) working.push({ label: 'Report', value: report.replace(/\s{2,}/g, ' ') });
  if (para) working.push({ label: 'Paragraph', value: para.replace(/^para\s*/i, '') });
  if (page != null) working.push({ label: 'Page', value: String(page) });
  return {
    figure: amount != null && amount > 0 ? figure(rupees(amount), 'cited by the auditor') : null,
    working,
    marks: {
      numbers: amount != null && amount > 0 ? numbers(crore, amount, amount / 1e7, amount / 1e5) : [],
      dates: [],
    },
  };
}

/** "deaths_reported_1993_2020" -> "Deaths reported, 1993 to 2020". */
export function metricLabel(key: string): string {
  const words = key
    .replace(/_(\d{4})_(\d{4})$/, ', $1 to $2')
    .replace(/_(\d{4})_(\d{2})(?=_|$)/, ' $1-$2')
    .replace(/_(inr|crore|pct)$/i, '')
    .replace(/_/g, ' ')
    .trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Community and cross-check findings carry free-form names, so list what the reviewers recorded. */
function freeForm(finding: FindingItem, metrics: Metrics): FindingFacts {
  const headline = finding.headline || finding.title || '';
  const working: WorkingRow[] = [];
  const found: number[] = [];
  for (const [key, value] of Object.entries(metrics)) {
    if (typeof value !== 'number' || !Number.isFinite(value) || working.length >= 6) continue;
    if (/_inr$/i.test(key)) working.push({ label: metricLabel(key), value: rupees(value) });
    else if (/_crore$/i.test(key)) working.push({ label: metricLabel(key), value: rupees(value * 1e7) });
    else if (/_pct$/i.test(key)) working.push({ label: metricLabel(key), value: percentAsTitled(value, finding) });
    else working.push({ label: metricLabel(key), value: count(value) });
    found.push(value);
  }
  const ratio = /\b(\d[\d,]*) of (?:the )?(\d[\d,]*)\b/.exec(headline);
  let key: KeyFigure | null = null;
  // These numbers can come from several documents, so a short one could match a serial number.
  // Mark only long values, and the pair the headline itself names.
  const sure = found.filter((v) => !Number.isInteger(v) || Math.abs(v) >= 100);
  if (ratio) {
    key = figure(`${ratio[1]} of ${ratio[2]}`);
    sure.push(...ratio.slice(1).map((v) => Number(v.replace(/,/g, ''))));
  }
  else if (finding.monetary_exposure_inr != null && finding.monetary_exposure_inr > 0) {
    key = figure(rupees(finding.monetary_exposure_inr), 'at issue');
  }
  return { figure: key, working, marks: { numbers: numbers(...sure), dates: [] } };
}

const CLEARED_STATUSES = new Set(['cleared', 'resolved_explained']);

export function findingFacts(finding: FindingItem): FindingFacts {
  if (isWithheld(finding)) return NOTHING;
  const metrics = finding.anomaly_metrics ?? {};
  let facts: FindingFacts;
  switch (finding.methodology_code) {
    case 'UB1':
      facts = budgetLine(finding, metrics);
      break;
    case 'P1':
      facts = policeBudget(finding, metrics);
      break;
    case 'P5':
      facts = singleTeacherSchools(finding, metrics);
      break;
    case 'P6':
      facts = parliamentPromise(metrics);
      break;
    case 'P7':
      facts = oneBid(finding, metrics);
      break;
    case 'P8':
      facts = schemePromise(finding, metrics);
      break;
    case 'P9':
      facts = examNotice(metrics);
      break;
    case 'P10':
      facts = custodyRecord(finding, metrics);
      break;
    case 'OR1':
    case 'M6':
      facts = auditorReport(finding, metrics);
      break;
    default:
      facts = freeForm(finding, metrics);
  }
  if (!CLEARED_STATUSES.has((finding.status || '').toLowerCase())) return facts;
  // A cleared record found nothing to report. Do not dress its inputs up as a result.
  return { ...facts, figure: null, working: [] };
}

/** The hub shortens long headlines. When the full title only adds the missing end, use it. */
export function findingHeadline(finding: Pick<FindingItem, 'headline' | 'title' | 'id'>): string {
  const headline = (finding.headline || '').trim();
  const title = (finding.title || '').trim();
  const stem = headline.replace(/(?:\.\.\.|…)+$/, '').trim();
  const isCut =
    headline !== title && stem.length >= 20 && title.toLowerCase().startsWith(stem.toLowerCase());
  const full = isCut ? title : headline || title;
  const plain = plainTitle(full) || `Finding ${String(finding.id)}`;
  return plain.replace(/"([^"]+)"/g, '“$1”');
}

/**
 * The finding in one or two sentences. Undoes two things the hub does to its briefs: it cuts long
 * ones short, and for cleared records it prints the engine's own log line.
 */
export function findingBrief(finding: FindingItem): string {
  const brief = (finding.brief || finding.summary || '').trim();
  const audit = /^OR1 scanned (\d+) window\(s\) in (Report No\..+?) \(\d{4}\): 0 /.exec(brief);
  if (audit) {
    const sections = audit[1] === '1' ? 'one section' : `${audit[1]} sections`;
    return `An agent read ${sections} of CAG ${audit[2]}. It found no record of a bill paid twice or of two agencies claiming the same cost.`;
  }
  const line = /^UB1 read (\d+) of \1 budget lines for (\S+) \((.+?)\): 0 below .+?, \1 within it, 0 /.exec(brief);
  if (line) {
    return line[1] === '1'
      ? `An agent read this budget line for ${line[2]} (${line[3]}). Spending did not fall 10% or more below the budget.`
      : `An agent read ${line[1]} budget lines for ${line[2]} (${line[3]}). In none of them did spending fall 10% or more below the budget.`;
  }
  const stem = brief.replace(/(?:\.\.\.|…)$/, '').trim();
  if (stem === brief || stem.length <= 20) return brief;
  const logged = finding.anomaly_metrics?.summary;
  const longer = [finding.summary, typeof logged === 'string' ? logged : ''].find((candidate) =>
    candidate?.trim().startsWith(stem.slice(0, 60)),
  );
  return (longer || brief).trim();
}

/** Year or years a finding covers, or '' when the record does not say. */
export function findingYears(
  finding: Pick<FindingItem, 'fiscal_year' | 'fiscal_year_start' | 'fiscal_year_end'>,
): string {
  const { fiscal_year_start: start, fiscal_year_end: end, fiscal_year: year } = finding;
  const clean = (v: string) => {
    const years = v.replace(/^FY\s*/i, '').trim();
    return /^(unrecorded|unspecified|unknown|n\/?a|none)$/i.test(years) ? '' : years;
  };
  if (start && end && start !== end) return `${clean(start)} to ${clean(end)}`;
  return year ? clean(year) : '';
}

/** Place a finding is about: "Assam", "Union government". */
export function findingPlace(finding: Pick<FindingItem, 'jurisdiction'>): string {
  const raw = (finding.jurisdiction || '').trim();
  if (!raw) return '';
  const place = raw.replace(/^(?:state|ut|union[\s_-]territory|city|district)\s*[:/]\s*/i, '').trim();
  const plain = place.replace(/\s*\(.*$/, '');
  if (/^union of india\b/i.test(plain)) {
    return /\bstates\b/i.test(plain) ? 'Union and states' : 'Union government';
  }
  if (/^(union|central|india|all[\s-]india|government of india)$/i.test(plain)) return 'Union government';
  return place;
}

export function isRuleCitation(cit: Citation): boolean {
  return (cit.role || '').trim().toLowerCase().replace(/[\s-]+/g, '_') === 'statutory_benchmark';
}

const MONTHS = [
  'january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december',
];

function datePattern(iso: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return null;
  const year = m[1];
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const name = MONTHS[month - 1];
  const word = name.length > 3 ? `${name.slice(0, 3)}(?:${name.slice(3)}|t)?\\.?` : name;
  const d = `0?${day}`;
  const y = `(?:${year}|${year.slice(2)})`;
  return [
    `${year}-${m[2]}-${m[3]}`,
    `${d}\\s*[./-]\\s*0?${month}\\s*[./-]\\s*${y}`,
    `${d}(?:\\s*(?:st|nd|rd|th))?[\\s,-]*(?:of\\s+)?${word}[\\s,-]*${y}`,
    `${word}\\s*${d}(?:\\s*(?:st|nd|rd|th))?[\\s,]+${year}`,
  ].join('|');
}

export interface ExcerptPart {
  text: string;
  marked: boolean;
}

/**
 * Splits a printed line so the figures the finding uses can be underlined. A value is marked once,
 * at its first exact appearance. Short whole numbers only count in a table-like row where they
 * appear exactly once, because "12" could be anything.
 */
export function markExcerpt(excerpt: string, marks: FindingMarks): ExcerptPart[] {
  const spans: Array<[number, number]> = [];
  const tokens: Array<{ start: number; end: number; value: number; digits: number; hasFraction: boolean }> = [];
  const tokenRe = /\d[\d,]*(?:\.\d+)?/g;
  for (let m = tokenRe.exec(excerpt); m; m = tokenRe.exec(excerpt)) {
    const raw = m[0].replace(/,+$/, '');
    const value = Number(raw.replace(/,/g, ''));
    if (!Number.isFinite(value)) continue;
    tokens.push({
      start: m.index,
      end: m.index + raw.length,
      value,
      digits: raw.replace(/\D/g, '').length,
      hasFraction: raw.includes('.'),
    });
  }
  const isTable = tokens.length >= 4;
  for (const target of new Set(marks.numbers)) {
    const same = tokens.filter((t) => Math.abs(t.value - target) <= Math.abs(target) * 1e-9);
    const hit = same[0];
    if (!hit) continue;
    const isShort = hit.digits < 3 && !hit.hasFraction;
    if (isShort && (hit.digits < 2 || !isTable || same.length !== 1)) continue;
    spans.push([hit.start, hit.end]);
  }
  for (const iso of new Set(marks.dates)) {
    const pattern = datePattern(iso);
    const m = pattern ? new RegExp(`(?<![\\d./-])(?:${pattern})(?!\\d)`, 'i').exec(excerpt) : null;
    if (m) spans.push([m.index, m.index + m[0].length]);
  }
  spans.sort((a, b) => a[0] - b[0]);

  const parts: ExcerptPart[] = [];
  let at = 0;
  for (const [start, end] of spans) {
    if (start < at) continue;
    if (start > at) parts.push({ text: excerpt.slice(at, start), marked: false });
    parts.push({ text: excerpt.slice(start, end), marked: true });
    at = end;
  }
  if (at < excerpt.length) parts.push({ text: excerpt.slice(at), marked: false });
  return parts;
}
