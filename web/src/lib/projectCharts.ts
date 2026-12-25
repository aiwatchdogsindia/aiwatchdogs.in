import type { MissionItem, ProjectVisualSummary } from '../types';
import { formatJurisdictionLabel, plural } from '../utils';
import { formatDay } from './days';
import { oneDecimal, rupees } from './findingFacts';
import { findingsHref } from './findingsQuery';

/**
 * What each project's numbers look like as charts. Everything here is worked out from the counts
 * the hub sends; a count that is missing leaves its bar out, and is never drawn as zero.
 */
export interface ChartBar {
  id: string;
  label: string;
  value: number;
  /** The whole this value is part of, drawn as a pale bar behind it. */
  of?: number;
  /** The value as printed beside the bar. */
  text: string;
  /** A second line under the label. */
  sub?: string;
  /** More about this bar, shown when it is pointed at or focused. */
  detail?: string;
  href?: string;
  /** Drawn pale: the records that were in order, or a year measured another way. */
  isContext?: boolean;
}

export interface ChartSpec {
  id: string;
  title: string;
  lede?: string;
  form: 'bars' | 'years';
  /** What the rows are and what the bars measure, for people who cannot see the chart. */
  rowName: string;
  valueName: string;
  bars: ChartBar[];
  /** Rows to show before the "Show all" button. */
  shown?: number;
  /** Labels or values too long to sit beside a bar go on a line of their own above it. */
  isStacked?: boolean;
  legend?: { strong: string; soft: string };
  /** A reference line, such as the national average. */
  mark?: { value: number; text: string };
  /** How to read it, and what it does not say. */
  note?: string;
}

type Row = Record<string, unknown>;

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function row(value: unknown): Row {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Row) : {};
}

function rows(value: unknown): Row[] {
  return Array.isArray(value) ? value.map(row) : [];
}

function count(n: number): string {
  return Math.round(n).toLocaleString('en-IN');
}

function crore(n: number): string {
  return rupees(n * 1e7);
}

/** 3,35,540 crore is 3.36 lakh crore. */
function lakhCrore(cr: number): string {
  return (cr / 1e5).toFixed(2);
}

function findingHref(id: unknown): string | undefined {
  const clean = str(id);
  return clean ? `/findings/${encodeURIComponent(clean)}` : undefined;
}

/** "FY2019-20" -> "2019-20". */
function year(raw: unknown): string {
  return String(raw ?? '').replace(/^FY\s*/i, '').trim();
}

/** Bars for counts that come as { key: number } or { key: { leads: number } }. */
function countBars(
  source: unknown,
  names: ReadonlyArray<readonly [key: string, label: string, isContext?: boolean]>,
  field = 'leads',
): ChartBar[] {
  const all = row(source);
  const bars: ChartBar[] = [];
  for (const [key, label, isContext] of names) {
    const raw = all[key];
    const value = num(raw) ?? num(row(raw)[field]);
    if (value === null) continue;
    bars.push({ id: key, label, value, text: count(value), isContext });
  }
  return bars;
}

/** Largest first, with the records that were in order kept at the end. */
function ranked(bars: ChartBar[]): ChartBar[] {
  return [...bars].sort((a, b) => Number(a.isContext ?? false) - Number(b.isContext ?? false) || b.value - a.value);
}

/** Adds what each bar comes to as a share: of a total, or of its own whole. */
function withShare(bars: ChartBar[], total: number | null, ofWhat: string): ChartBar[] {
  return bars.map((bar) => {
    const whole = bar.of ?? total;
    if (!whole || bar.detail) return bar;
    const share = (bar.value / whole) * 100;
    const printed = share > 0 && share < 0.1 ? 'Under 0.1%' : `${oneDecimal(share)}%`;
    return { ...bar, detail: `${printed} ${ofWhat}` };
  });
}

function sum(bars: ChartBar[]): number {
  return bars.reduce((n, b) => n + b.value, 0);
}

const hasSomething = (spec: ChartSpec): boolean =>
  spec.bars.length > 1 && spec.bars.some((b) => b.value > 0);

/* Union Budget -------------------------------------------------------------- */

/** "Food Subsidy to ... (Department of Food)" -> the line, and the department it sits under. */
function budgetLine(entity: string): { line: string; department: string } {
  const at = entity.lastIndexOf('(');
  const department = at > 0 && entity.endsWith(')') ? entity.slice(at + 1, -1).trim() : '';
  const full = (department ? entity.slice(0, at) : entity).trim().replace(/[.\s]+$/, '');
  // "Scheme > Sub-scheme" names the same money twice. The first part is the one people know.
  return { line: full.split(' > ')[0].trim(), department };
}

function unionBudget(vs: Row): ChartSpec[] {
  const years: ChartBar[] = [];
  for (const y of rows(vs.years)) {
    const below = num(y.below_estimate_cr);
    const label = year(y.year);
    if (below === null || !label) continue;
    const budget = num(y.budget_estimate_cr);
    const isRevised = str(y.compares) === 'revised';
    years.push({
      id: label,
      label,
      value: below,
      text: lakhCrore(below),
      isContext: isRevised,
      detail: [
        `₹${lakhCrore(below)} lakh crore ${isRevised ? 'cut in the revised budget' : 'not spent'}`,
        budget ? `out of ₹${lakhCrore(budget)} lakh crore budgeted on the lines we read` : '',
      ]
        .filter(Boolean)
        .join(', '),
    });
  }
  const total = num(vs.actual_shortfall_cr);
  const spentYears = years.filter((y) => !y.isContext).length;

  const largest: ChartBar[] = [];
  for (const lead of rows(vs.top_leads)) {
    const budget = num(lead.budget_estimate_cr);
    const isRevised = str(lead.compare) === 'revised_vs_budget_estimate';
    const reached = num(isRevised ? lead.revised_estimate_cr : lead.actual_cr);
    if (budget === null || reached === null || budget <= 0) continue;
    const { line, department } = budgetLine(str(lead.entity_name));
    largest.push({
      id: str(lead.finding_id) || `${line}-${str(lead.fiscal_year)}`,
      label: line,
      sub: `${year(lead.fiscal_year)}${isRevised ? ', revised budget' : ''}`,
      value: reached,
      of: budget,
      text: `${crore(reached)} of ${crore(budget)}`,
      detail: department,
      href: findingHref(lead.finding_id),
    });
  }

  return [
    {
      id: 'years',
      title: 'Budget lines that fell short, added up',
      lede:
        total !== null && spentYears > 0
          ? `In ₹ lakh crore. The ${spentYears} years with actual spending come to ₹${(total / 1e5).toFixed(1)} lakh crore.`
          : 'In ₹ lakh crore.',
      form: 'years',
      rowName: 'Financial year',
      valueName: 'Shortfall in lakh crore rupees',
      bars: years,
      legend: years.some((y) => y.isContext)
        ? { strong: 'Budget not spent', soft: 'Cut in the revised budget; spending could not be compared' }
        : undefined,
      note: 'Lines that went over budget are not subtracted, so this is not the government’s overall underspending.',
    },
    {
      id: 'largest',
      isStacked: true,
      title: 'The largest shortfalls',
      form: 'bars',
      rowName: 'Budget line',
      valueName: 'Spent, out of the budget',
      bars: largest,
      shown: 6,
      legend: { strong: 'Spent', soft: 'Budgeted' },
      note: 'A shortfall can have a plain reason, such as the money arriving by another route. Each finding lists the likely ones.',
    },
  ];
}

/* Tenders ------------------------------------------------------------------- */

function onlyOneBid(vs: Row, slug: string): ChartSpec[] {
  const signals = countBars(vs.by_signal, [
    ['repeat_winner_concentration', 'One firm keeps winning at the same office'],
    ['unexplained_single_bidder', 'Only one bidder, no reason recorded'],
    ['single_bidder_repeat_winner', 'Only one bidder, and that firm keeps winning there'],
    ['short_window_or_process_gap', 'Little time to bid, or a gap in the process'],
  ]);
  const places = rows(vs.jurisdictions)
    .map((j): ChartBar | null => {
      const value = num(j.leads);
      const name = formatJurisdictionLabel(str(j.jurisdiction));
      if (value === null || !name) return null;
      const done = num(j.done) ?? num(j.tasks);
      const money = num(j.flagged_inr_cr);
      const offices = num(j.authorities);
      return {
        id: name,
        label: name,
        value,
        text: count(value),
        detail: [
          done !== null ? `${plural(done, 'contract')} checked` : '',
          offices ? plural(offices, 'office') : '',
          money ? `flagged contracts worth ${crore(money)}` : '',
        ]
          .filter(Boolean)
          .join(', '),
        href: findingsHref({ mission: slug, search: name.replace(/ \(UT\)$/, '') }),
      };
    })
    .filter((b): b is ChartBar => b !== null && b.value > 0)
    .sort((a, b) => b.value - a.value);
  const years = rows(vs.years)
    .map((y): ChartBar | null => {
      const value = num(y.leads);
      const label = year(y.fiscal_year ?? y.year);
      if (value === null || !label) return null;
      const done = num(y.done) ?? num(y.tasks);
      return {
        id: label,
        label,
        value,
        text: count(value),
        detail: done !== null ? `${count(value)} of ${plural(done, 'contract')} checked` : undefined,
      };
    })
    .filter((b): b is ChartBar => b !== null);
  return [
    {
      id: 'signals',
      title: 'What stood out',
      form: 'bars',
      rowName: 'What the record shows',
      valueName: 'Findings',
      bars: withShare(ranked(signals), sum(signals), 'of the findings here'),
      note: 'We chose tenders that already showed one of these patterns, so this is not a share of all tenders. Many have an ordinary reason, such as a patented product or a remote site.',
    },
    {
      id: 'places',
      title: 'Where the contracts are',
      form: 'bars',
      rowName: 'State',
      valueName: 'Findings',
      bars: places,
      shown: 8,
      note: 'Assam, Himachal Pradesh, Odisha and Uttar Pradesh publish tender registers we can read. Other states appear only through World Bank projects, so a short bar says little about them.',
    },
    {
      id: 'years',
      title: 'By year of the tender',
      form: 'years',
      rowName: 'Financial year',
      valueName: 'Findings',
      bars: years,
    },
  ];
}

/* Parliament ---------------------------------------------------------------- */

function parliament(vs: Row, slug: string): ChartSpec[] {
  const statuses = countBars(vs.by_recorded_status, [
    ['pending', 'Still pending'],
    ['dropped', 'Dropped'],
    ['partly_implemented', 'Partly carried out'],
    ['fully_implemented', 'Carried out', true],
  ]);
  const total = num(vs.total_tasks) ?? statuses.reduce((n, b) => n + b.value, 0);
  const pending = statuses.find((b) => b.id === 'pending')?.value;
  const asOf = str(vs.as_of_date);
  const ministries = rows(vs.ministries)
    .map((m): ChartBar | null => {
      const value = num(m.pending_count);
      const of = num(m.tasks);
      const name = str(m.ministry);
      if (value === null || of === null || !name) return null;
      return {
        id: name,
        label: name,
        value,
        of,
        text: `${count(value)} of ${count(of)}`,
        href: findingsHref({ mission: slug, search: name }),
      };
    })
    .filter((b): b is ChartBar => b !== null)
    .sort((a, b) => b.value - a.value || (a.of ?? 0) - (b.of ?? 0));
  return [
    {
      id: 'status',
      title:
        pending !== undefined
          ? `${count(pending)} of ${count(total)} promises are still pending`
          : 'What became of the promises',
      lede: `${asOf ? `As Parliament’s own list had them on ${formatDay(asOf)}. ` : ''}A promise is meant to be carried out within 90 days.`,
      form: 'bars',
      rowName: 'Status on Parliament’s list',
      valueName: 'Promises',
      bars: withShare(statuses, total, `of the ${count(total)} promises`),
    },
    {
      id: 'ministries',
      title: 'Promises still pending, by ministry',
      form: 'bars',
      rowName: 'Ministry',
      valueName: 'Pending, out of the promises we checked',
      bars: withShare(ministries, null, 'of the promises we checked here'),
      shown: 10,
      legend: { strong: 'Pending', soft: 'Promises checked' },
      note: 'We checked at most 25 promises for each ministry, so these are samples and not totals.',
    },
  ];
}

/* Custody ------------------------------------------------------------------- */

function lockedUp(vs: Row): ChartSpec[] {
  const kinds = countBars(
    vs.by_mechanism,
    [
      ['institutional_compliance_gap', 'Wider gaps in how releases are handled'],
      ['post_acquittal_contempt_overrun', 'Kept in after an acquittal or a quashed detention'],
      ['bail_or_release_order_contempt', 'Kept in after a bail or release order'],
      ['statutory_commission_detention_finding', 'Unlawful detention found by a human rights commission'],
      ['warrant_or_faster_transmission_delay', 'Release order slow to reach the prison'],
      ['timely_release_or_compliant', 'Released on time, or in order', true],
    ],
    'tasks',
  );
  const days = num(vs.total_overrun_days_documented);
  const median = num(vs.median_overrun_days);
  const longest = num(vs.max_overrun_days);
  const courts = rows(vs.top_courts)
    .map((c): ChartBar | null => {
      const value = num(c.leads);
      const of = num(c.tasks);
      const name = str(c.court_name);
      if (value === null || of === null || !name) return null;
      return { id: name, label: name, value, of, text: `${count(value)} of ${count(of)}` };
    })
    .filter((b): b is ChartBar => b !== null)
    .sort((a, b) => b.value - a.value);
  const years = rows(vs.by_year)
    .map((y): ChartBar | null => {
      const value = num(y.leads);
      const label = year(y.year);
      if (value === null || !label) return null;
      const extra = num(y.overrun_days);
      return {
        id: label,
        label,
        value,
        text: count(value),
        detail: extra ? `${plural(extra, 'extra day')} in custody stated in these records` : undefined,
      };
    })
    .filter((b): b is ChartBar => b !== null);
  return [
    {
      id: 'kinds',
      title: 'What the records show',
      lede:
        days && median !== null && longest
          ? `Where a record gives the extra days in custody, they add up to ${count(days)}. The middle case is ${count(median)} days and the longest ${count(longest)}.`
          : undefined,
      form: 'bars',
      rowName: 'What the record shows',
      valueName: 'Records',
      bars: withShare(ranked(kinds), sum(kinds), `of ${count(sum(kinds))} records`),
      note: 'Someone can be held for a lawful reason after one court orders release, for example because of another case.',
    },
    {
      id: 'courts',
      title: 'Where the records come from',
      form: 'bars',
      rowName: 'Court or commission',
      valueName: 'Findings, out of the records read',
      bars: withShare(courts, null, 'of the records read'),
      shown: 8,
      legend: { strong: 'Findings', soft: 'Records read' },
      note: 'Courts that publish more of their orders appear more often.',
    },
    {
      id: 'years',
      title: 'By year of the order',
      form: 'years',
      rowName: 'Year',
      valueName: 'Findings',
      bars: years,
    },
  ];
}

/* Scheme promises ----------------------------------------------------------- */

const SCHEME_GROUPS: Record<string, string> = {
  welfare_health_public_services: 'Welfare, health and public services',
  ev_housing_farm_subsidies: 'Housing, farm and electric vehicle subsidies',
  scholarships_education: 'Scholarships and education',
  industrial_export_incentives: 'Industry and export incentives',
  cash_transfers_guarantees: 'Cash transfers and job guarantees',
  pensions_retirement: 'Pensions',
  sovereign_bonds_small_savings: 'Gold bonds and small savings',
  tax_exempt_instruments: 'Tax-free savings',
};

function promises(vs: Row): ChartSpec[] {
  const kinds = countBars(vs.by_mechanism, [
    ['arrears_or_unfunded_promise', 'Not paid in full, or not carried out'],
    ['midstream_benefit_cut', 'Benefit cut partway'],
    ['eligibility_narrowing', 'Fewer people allowed in'],
    ['premature_discontinuation', 'Ended early'],
    ['retroactive_tax_reversal', 'Tax break narrowed or withdrawn'],
    ['lockin_or_exit_restriction', 'Harder to leave or cash out'],
  ]);
  const kept = num(row(row(vs.by_mechanism).grandfathered_or_honored).tasks);
  if (kept !== null) {
    kinds.push({ id: 'kept', label: 'Kept as promised', value: kept, text: count(kept), isContext: true });
  }
  const total = num(vs.total_tasks);
  const inReview = num(vs.peer_review);
  const groups = rows(vs.by_category)
    .map((c): ChartBar | null => {
      const value = num(c.leads);
      const of = num(c.tasks);
      const key = str(c.category);
      if (value === null || of === null || !key) return null;
      return {
        id: key,
        label: SCHEME_GROUPS[key] ?? key.replace(/_/g, ' '),
        value,
        of,
        text: `${count(value)} of ${count(of)}`,
      };
    })
    .filter((b): b is ChartBar => b !== null)
    .sort((a, b) => b.value - a.value);
  return [
    {
      id: 'kinds',
      title: total !== null ? `What became of ${count(total)} promises` : 'What became of the promises',
      form: 'bars',
      rowName: 'What the later record shows',
      valueName: 'Promises',
      bars: withShare(ranked(kinds), total ?? sum(kinds), 'of the promises checked'),
      note: [
        inReview ? `${count(inReview)} of these are still being checked by other agents.` : '',
        'A government may change a scheme by law. This compares the first promise with the later record.',
      ]
        .filter(Boolean)
        .join(' '),
    },
    {
      id: 'groups',
      title: 'By kind of scheme',
      form: 'bars',
      rowName: 'Kind of scheme',
      valueName: 'Promises changed, out of those checked',
      bars: withShare(groups, null, 'changed'),
      legend: { strong: 'Changed', soft: 'Promises checked' },
    },
  ];
}

/* Exams --------------------------------------------------------------------- */

const EXAM_BODIES: Record<string, string> = {
  state_psc: 'State public service commissions',
  union_psc_or_recruitment: 'UPSC, SSC and other Union recruiters',
  defence_medical_technical: 'Defence, medical and technical bodies',
  state_police_or_subordinate: 'State police and staff selection boards',
  central_testing_agency: 'National testing agencies',
  railway_banking_psu: 'Railways, banks and public companies',
  ut_recruitment_or_board: 'Union Territory boards',
  state_teacher_or_entrance: 'State teacher and entrance tests',
};

function exams(vs: Row): ChartSpec[] {
  const outcomes = countBars(
    vs.by_disruption_type,
    [
      ['delayed', 'Delayed'],
      ['rescheduled', 'Moved to another date, shift or centre'],
      ['partial_reexam_or_glitch', 'Technical fault, or some had to sit again'],
      ['cancelled_before_conduct', 'Cancelled before anyone sat'],
      ['postponed', 'Postponed'],
      ['cancelled_after_conduct', 'Cancelled after students sat it'],
      ['flawless_conduct', 'Held as announced', true],
    ],
    'tasks',
  );
  const head = row(vs.headline_counts);
  const total = num(head.total_audited) ?? num(vs.total_tasks);
  const fine = num(head.flawless_count);
  const bodies = rows(vs.by_authority_type)
    .map((a): ChartBar | null => {
      const value = num(a.not_flawless);
      const of = num(a.tasks);
      const key = str(a.authority_type);
      if (value === null || of === null || !key) return null;
      return {
        id: key,
        label: EXAM_BODIES[key] ?? key.replace(/_/g, ' '),
        value,
        of,
        text: `${count(value)} of ${count(of)}`,
      };
    })
    .filter((b): b is ChartBar => b !== null)
    .sort((a, b) => b.value - a.value);
  const reasons = countBars(
    Object.fromEntries(rows(vs.by_reason_category).map((r) => [str(r.reason_category), r])),
    [
      ['administrative_or_logistical', 'Administration or logistics'],
      ['judicial_or_policy_review', 'Court case or policy review'],
      ['technical_or_cbt_glitch', 'Computer or technical fault'],
      ['election_or_calendar_clash', 'Clash with an election or another exam'],
      ['paper_integrity_compromise', 'Doubt about the question paper'],
      ['weather_or_disaster', 'Weather or disaster'],
    ],
  );
  return [
    {
      id: 'outcomes',
      title:
        fine !== null && total !== null
          ? `${count(fine)} of ${count(total)} exams were held as announced`
          : 'How the exams went',
      form: 'bars',
      rowName: 'What happened',
      valueName: 'Exams',
      bars: withShare(ranked(outcomes), total ?? sum(outcomes), 'of the exams checked'),
      note: 'These are exams we picked from official notices, not every exam held, so the share is not a national rate.',
    },
    {
      id: 'reasons',
      title: 'The reason on record',
      form: 'bars',
      rowName: 'Reason',
      valueName: 'Exams',
      bars: withShare(ranked(reasons), sum(reasons), 'of the exams that changed'),
    },
    {
      id: 'bodies',
      title: 'By who ran the exam',
      form: 'bars',
      rowName: 'Exam body',
      valueName: 'Exams that changed, out of those checked',
      bars: withShare(bodies, null, 'changed or cancelled'),
      legend: { strong: 'Changed or cancelled', soft: 'Exams checked' },
    },
  ];
}

/* Schools ------------------------------------------------------------------- */

function oneTeacher(vs: Row): ChartSpec[] {
  const all = rows(vs.top_states);
  const latest = all.map((s) => str(s.academic_year)).sort().at(-1) ?? '';
  const base = row(vs.national_baseline);
  const isSameYear = str(base.academic_year) === latest;
  const nationalShare = isSameYear ? num(base.single_teacher_share_pct) : null;
  const schools = num(base.single_teacher_schools);
  const pupils = num(base.single_teacher_enrolments);
  const states = all
    .filter((s) => str(s.academic_year) === latest)
    .map((s): ChartBar | null => {
      const value = num(s.single_teacher_share_pct);
      const name = str(s.state_name);
      if (value === null || !name) return null;
      const single = num(s.single_teacher_schools);
      const of = num(s.total_schools);
      const perTeacher = num(s.students_per_single_teacher);
      return {
        id: name,
        label: name,
        value,
        text: `${oneDecimal(value)}%`,
        detail: [
          single !== null && of !== null ? `${count(single)} of ${count(of)} schools` : '',
          perTeacher !== null ? `${count(perTeacher)} pupils to each lone teacher` : '',
        ]
          .filter(Boolean)
          .join(', '),
        href: findingHref(s.finding_id),
      };
    })
    .filter((b): b is ChartBar => b !== null)
    .sort((a, b) => b.value - a.value);
  const years = rows(vs.years)
    .map((y): ChartBar | null => {
      const value = num(y.all_india_single_teacher_schools);
      const label = year(y.year);
      if (value === null || !label) return null;
      const enrolled = num(y.all_india_single_teacher_enrolments);
      return {
        id: label,
        label,
        value,
        text: count(value),
        detail: enrolled !== null ? `${count(enrolled)} pupils in them` : undefined,
      };
    })
    .filter((b): b is ChartBar => b !== null);
  return [
    {
      id: 'states',
      title: 'Share of schools with one teacher',
      lede:
        schools !== null && pupils !== null
          ? `India had ${count(schools)} such schools in ${str(base.academic_year)}, with ${count(pupils)} pupils.`
          : undefined,
      form: 'bars',
      rowName: 'State',
      valueName: `Share of schools with one teacher, ${latest}`,
      bars: states,
      shown: 15,
      mark: nationalShare !== null ? { value: nationalShare, text: `All India ${oneDecimal(nationalShare)}%` } : undefined,
      note: 'Only states that crossed one of the limits in our method are listed. All kinds of schools are counted, not only government ones.',
    },
    {
      id: 'years',
      title: 'Schools with one teacher in all India',
      form: 'years',
      rowName: 'School year',
      valueName: 'Schools with one teacher',
      bars: years,
    },
  ];
}

/* Audit reports ------------------------------------------------------------- */

function twoBills(vs: Row): ChartSpec[] {
  const leads = rows(vs.top_leads);
  const withAmount = leads
    .map((l): ChartBar | null => {
      const value = num(l.flagged_inr_cr);
      const name = str(l.entity_name).replace(/\s*\([^()]*\)$/, '');
      if (value === null || value <= 0 || !name) return null;
      const page = num(l.page);
      return {
        id: str(l.finding_id) || `${name}-${page ?? ''}`,
        label: name,
        sub: [str(l.report_no), page !== null ? `page ${count(page)}` : ''].filter(Boolean).join(', '),
        value,
        text: crore(value),
        href: findingHref(l.finding_id),
      };
    })
    .filter((b): b is ChartBar => b !== null)
    .sort((a, b) => b.value - a.value);
  const silent = leads.length - withAmount.length;
  const reports = num(vs.reports);
  const pages = num(vs.pages);
  return [
    {
      id: 'amounts',
      isStacked: true,
      title: 'Amounts named in the flagged passages',
      lede:
        reports !== null && pages !== null
          ? `Agents read ${count(pages)} pages of ${count(reports)} reports by the national auditor and flagged ${plural(leads.length, 'passage')}.`
          : undefined,
      form: 'bars',
      rowName: 'Body named',
      valueName: 'Amount in the passage',
      bars: withAmount,
      note: [
        silent > 0 ? `The other ${silent === 1 ? 'passage names' : `${count(silent)} name`} no amount.` : '',
        'These are matches on the auditor’s wording. One case can appear on two pages, and a match does not show that anything was paid twice.',
      ]
        .filter(Boolean)
        .join(' '),
    },
  ];
}

/* Police budgets ------------------------------------------------------------ */

const BUDGET_PAIRS: Record<string, string> = {
  be_next_vs_re: 'next year’s budget against this year’s revised one',
  be_vs_actual: 'budget against last year’s spending',
  re_vs_be: 'revised budget against the first one',
  actual_vs_be: 'spending against the budget',
};

function policeBudgets(vs: Row): ChartSpec[] {
  const gaps = rows(vs.top_divergences)
    .map((d): ChartBar | null => {
      const value = num(d.monetary_exposure_inr_cr);
      const pct = num(d.pct_difference);
      const name = str(d.entity_name);
      if (value === null || pct === null || !name) return null;
      const pair = BUDGET_PAIRS[str(d.compare)] ?? '';
      return {
        id: str(d.finding_id) || `${name}-${str(d.fiscal_year)}-${str(d.compare)}`,
        label: name,
        sub: [year(d.fiscal_year), pair].filter(Boolean).join(', '),
        value: Math.abs(value),
        text: `${crore(Math.abs(value))} ${pct < 0 ? 'less' : 'more'}`,
        detail: `${oneDecimal(Math.abs(pct))}% ${pct < 0 ? 'less' : 'more'}`,
        href: findingHref(d.finding_id),
      };
    })
    .filter((b): b is ChartBar => b !== null)
    .sort((a, b) => b.value - a.value);
  return [
    {
      id: 'gaps',
      isStacked: true,
      title: 'The largest gaps between two budget figures',
      form: 'bars',
      rowName: 'Police force or budget head',
      valueName: 'Gap between the two figures',
      bars: gaps,
      shown: 7,
      note: 'A gap is a reason to ask, not a sign of wrongdoing. New posts, pay revisions and works that start late all move these figures.',
    },
  ];
}

/* Government websites ------------------------------------------------------- */

const SITE_CHECKS: Record<string, string> = {
  contact_link: 'Contact link',
  email: 'Email address',
  postal_address: 'Postal address with PIN code',
  telephone: 'Telephone number',
  about_link: 'About page',
  updated_date: 'Date of last update',
  help_link: 'Help page',
  emblem_or_logo: 'Government emblem or logo',
  ownership_statement: 'Name of the office that owns the site',
  download_metadata: 'File type and size on downloads',
  feedback_link: 'Feedback form or link',
  national_portal_link: 'Link to india.gov.in',
  responsive_viewport: 'Layout that fits a phone',
  page_title_meta: 'Page title and description',
  data_table_headers: 'Tables with proper headings',
  gov_domain_canonical: 'Government web address',
  social_media_links: 'Links to official social media',
  wim_disclosure: 'Name of the site’s manager',
  website_policies_link: 'Website policies',
  privacy_policy_link: 'Privacy policy',
  terms_copyright_link: 'Terms or copyright policy',
  external_link_notice: 'Notice on links to other sites',
  no_under_construction: 'No “under construction” pages',
  bilingual_unicode: 'Hindi or a regional language',
  img_alt_text: 'Descriptions on every image',
  semantic_landmarks: 'Page sections a screen reader can follow',
  skip_to_main: '“Skip to main content” link',
  search_or_sitemap: 'Search box or site map',
  html_lang_attr: 'Language set for screen readers',
  form_input_labels: 'Labels on form fields',
  unique_dom_ids: 'Valid page code (no repeated IDs)',
  https_valid_tls: 'Secure connection',
  hsts_header: 'Secure connection always enforced',
  security_headers: 'Basic security settings',
  server_banner_obscured: 'Server version kept hidden',
  rti_link: 'Right to Information page',
  pio_faa_disclosure: 'Name of the public information officer',
  citizen_charter_link: 'Citizen’s charter',
  grievance_link: 'Public grievance link',
  acts_tenders_link: 'Rules, tenders, budgets or schemes',
  gov_email_domain: 'Government email address',
  accessibility_link: 'Accessibility statement',
  hindi_english_bilingual: 'Both Hindi and English',
  stqc_cqw_badge: 'Quality certificate badge (STQC)',
  no_legacy_plugins: 'No outdated plug-ins',
  open_data_link: 'Open data link',
};

function websites(vs: Row): ChartSpec[] {
  const read = num(vs.hosts_observed);
  const total = num(vs.hosts_total);
  const missing = rows(vs.checkpoints)
    .map((c): ChartBar | null => {
      const value = num(c.assessed_not_observed_pct);
      const key = str(c.key);
      const lacking = num(c.not_observed);
      const assessed = num(c.assessed_count);
      if (value === null || !key) return null;
      return {
        id: key,
        label: SITE_CHECKS[key] ?? str(c.label),
        value,
        text: `${oneDecimal(value)}%`,
        detail:
          lacking !== null && assessed !== null
            ? `${count(lacking)} of ${count(assessed)} websites`
            : undefined,
      };
    })
    .filter((b): b is ChartBar => b !== null)
    .sort((a, b) => b.value - a.value);
  const why = row(vs.reasons);
  const opened: ChartBar[] = [];
  if (read !== null) {
    opened.push({ id: 'read', label: 'Read', value: read, text: count(read) });
  }
  for (const [key, label] of [
    ['fetch_failed', 'Did not load'],
    ['robots_restricted', 'Asks automatic readers to stay out'],
    ['unsupported_page', 'Sent something other than a web page'],
  ] as const) {
    const value = num(why[key]);
    if (value !== null) opened.push({ id: key, label, value, text: count(value), isContext: true });
  }
  return [
    {
      id: 'missing',
      title: 'What government websites leave out',
      lede: read !== null ? `Share of the ${count(read)} websites we could read where we did not find it.` : undefined,
      form: 'bars',
      rowName: 'What should be there',
      valueName: 'Share of websites without it',
      bars: missing,
      shown: 12,
      note: 'An automatic reader looked at up to three public pages of each site. Something on a deeper page would be missed.',
    },
    {
      id: 'opened',
      title: total !== null ? `What happened when we opened ${count(total)} websites` : 'Which websites could be read',
      form: 'bars',
      rowName: 'Result',
      valueName: 'Websites',
      bars: withShare(opened, total, 'of all the websites listed'),
    },
  ];
}

/** Every chart there is data for, the one that answers the project's question first. */
export function projectCharts(project: Pick<MissionItem, 'slug' | 'visual_summary'>): ChartSpec[] {
  const vs = project.visual_summary as (ProjectVisualSummary & Row) | undefined;
  if (!vs || vs.has_summary_data === false) return [];
  const { slug } = project;
  const all: ChartSpec[] = [
    ...unionBudget(row(vs.union_budget)),
    ...onlyOneBid(row(vs.only_one_bid), slug),
    ...parliament(row(vs.parliaments_to_do_list), slug),
    ...lockedUp(row(vs.innocent_but_locked_up)),
    ...promises(row(vs.sovereign_lies)),
    ...exams(row(vs.auditing_government_exams)),
    ...oneTeacher(row(vs.one_teacher_five_grades)),
    ...twoBills(row(vs.one_road_two_bills)),
    ...policeBudgets(row(vs.budget_audit)),
    ...websites(row(vs.website_audit)),
  ];
  return all.filter(hasSomething);
}

/** Roughly how tall a chart will stand, to split a page of them into two even columns. */
function heightOf(spec: ChartSpec): number {
  if (spec.form === 'years') return 330;
  const rowsShown = Math.min(spec.shown ?? spec.bars.length, spec.bars.length);
  return 120 + rowsShown * (spec.isStacked ? 76 : 36);
}

/** The first chart always opens the left column; the others go where they leave the least gap. */
export function chartColumns(specs: ChartSpec[]): ChartSpec[][] {
  if (specs.length < 2) return specs.length === 0 ? [] : [specs];
  const [first, second, ...rest] = specs;
  const columns: ChartSpec[][] = [[first], [second]];
  const heights = [heightOf(first), heightOf(second)];
  for (const spec of rest) {
    const h = heightOf(spec);
    const side = Math.abs(heights[0] + h - heights[1]) <= Math.abs(heights[1] + h - heights[0]) ? 0 : 1;
    columns[side].push(spec);
    heights[side] += h;
  }
  return columns;
}
