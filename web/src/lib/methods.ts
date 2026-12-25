import { METHODOLOGY_DESCRIPTIONS } from '../utils';

/** How a project decides what to report, in words anyone can follow. */
export interface MethodText {
  /** What makes a record a finding, or the steps when the project has no fixed rule. */
  title: string;
  points: string[];
  /** What is cleared or left out. */
  after?: string;
}

const METHODS: Record<string, MethodText> = {
  P1: {
    title: 'What becomes a finding',
    points: [
      'The revised budget, or the amount spent, is more than 10% away from the budget for the same year.',
      'The next budget is more than 15% away from this year’s revised budget or last year’s spending.',
    ],
    after: 'Smaller gaps are cleared. A line that cannot be read is marked as unread, never guessed.',
  },
  UB1: {
    title: 'What becomes a finding',
    points: ['At least 10% of the amount budgeted, and at least ₹1 crore, was not spent.'],
    after:
      'Where actual spending is not printed or cannot be matched, the revised budget is used instead and the finding says so.',
  },
  OR1: {
    title: 'What becomes a finding',
    points: [
      'The auditor’s own words say that a bill, voucher or piece of work was paid for twice.',
      'The auditor says two agencies claimed the same finished work.',
    ],
    after: 'Projects that two governments agreed to pay for together are cleared.',
  },
  P5: {
    title: 'What becomes a finding',
    points: [
      'At least 10% of a State’s schools, and at least 100 of them, have one teacher.',
      'Schools with one teacher have more than 30 pupils each on average.',
      'Government primary schools have fewer than two teachers each on average.',
    ],
    after: 'States that cross none of these lines are cleared.',
  },
  P6: {
    title: 'What becomes a finding',
    points: [
      'The promise is still pending after 90 days, the time Parliament allows.',
      'It was dropped, or only partly carried out.',
      'It was carried out, but after more than 180 days or without a follow-up that can be read.',
    ],
    after: 'Promises still within 90 days, or kept in good time, are cleared.',
  },
  P7: {
    title: 'What becomes a finding',
    points: [
      'Only one firm bid, or only one was left after the others were rejected, and no reason is recorded.',
      'The same firm keeps winning at the same office: at least three contracts and a large share of its work.',
      'Firms had less time to bid than the rules allow.',
    ],
    after: 'Tenders with a recorded reason, such as a patented product or an emergency, are cleared.',
  },
  P8: {
    title: 'What becomes a finding',
    points: [
      'A later official record shows that a benefit was cut, narrowed, paid late or ended early.',
      'A later rule makes it harder to leave the scheme, or taxes what was promised tax-free.',
    ],
    after: 'Promises kept for the people who had already joined are cleared.',
  },
  P9: {
    title: 'What becomes a finding',
    points: [
      'A later notice shows the exam was cancelled, postponed, moved or delayed.',
      'Some candidates had to sit it again after a fault.',
    ],
    after: 'Exams held as announced are cleared.',
  },
  P10: {
    title: 'What becomes a finding',
    points: [
      'An official record shows someone was still held after an acquittal, a bail order or a release order.',
      'An official report describes a gap in how prisons handle releases.',
    ],
    after: 'Releases made on time are cleared.',
  },
  W1: {
    title: 'What the reader does',
    points: [
      'The reader opens the front page, the contact page and the RTI page, if there is one.',
      'It notes whether 46 things can be seen there, from a postal address to a privacy policy.',
      'It never logs in, fills a form or tests security.',
    ],
    after: 'Sites that do not load, or that ask automatic readers to stay out, are counted apart from gaps.',
  },
  S1: {
    title: 'Three steps',
    points: [
      'One agent finds the official document and records its address and digital fingerprint, so it cannot be swapped later.',
      'Two different AI models read it separately. Only figures they agree on go further.',
      'A third step compares figures across documents. Where they do not match, that becomes a finding.',
    ],
  },
};

export function methodText(code: string | undefined): MethodText {
  return METHODS[(code || '').toUpperCase()] ?? METHODS.S1;
}

/** The one-line rule the agents themselves are given, for readers who want the exact terms. */
export function methodRule(code: string | undefined): string {
  return METHODOLOGY_DESCRIPTIONS[(code || '').toUpperCase()]?.rule ?? '';
}

const LAW_NAMES: Record<string, string> = {
  constitution: 'Constitution of India',
  'gfr-2017': 'General Financial Rules 2017',
  'lok-sabha': 'Rules of the Lok Sabha',
  'rajya-sabha': 'Rules of the Rajya Sabha',
};

const WHOLE_LABELS: Record<string, string> = {
  'MPA-Manual-Parliamentary-Procedures-90d': 'Manual of Parliamentary Procedures (90 days to fulfil a promise)',
  'UDISE-Plus-MoE': 'UDISE+ school statistics, Ministry of Education',
  'MH-2055-Police': 'Budget head 2055, police',
  'MH-4055-Capital-Outlay-on-Police': 'Budget head 4055, capital spending on police',
  'Constitution-74th-Amendment': 'Constitution of India, 74th Amendment',
  'AMRUT-2-0-Guidelines': 'AMRUT 2.0 Guidelines',
};

const PARTS: Record<string, [one: string, many: string]> = {
  art: ['Article', 'Articles'],
  sec: ['Section', 'Sections'],
  r: ['Rule', 'Rules'],
  rule: ['Rule', 'Rules'],
  rules: ['Rule', 'Rules'],
};

/** "GFR-2017-R238-239" -> "General Financial Rules 2017, Rules 238–239". Full names pass through. */
export function lawName(raw: string): string {
  const text = raw.trim();
  if (WHOLE_LABELS[text]) return WHOLE_LABELS[text];
  if (/\s/.test(text)) return text;
  const code = text.replace(/^Article-(.+)-Constitution$/i, 'Constitution-Art-$1');
  const m = /^(.+?)-(art|sec|rules?|r)-?(\d+[a-z]*)(?:-(\d+[a-z]*))?(?:-(.+))?$/i.exec(code);
  if (!m) return code.replace(/-/g, ' ');
  const [, law, part, from, to, rest] = m;
  const [one, many] = PARTS[part.toLowerCase()];
  const name = LAW_NAMES[law.toLowerCase()] ?? law.replace(/-/g, ' ');
  // "75-3" is clause 3 of Article 75; "112-114" is a run of articles.
  const isRun = to !== undefined && parseInt(to, 10) >= parseInt(from, 10);
  const where = to === undefined ? `${one} ${from}` : isRun ? `${many} ${from}–${to}` : `${one} ${from}(${to})`;
  return [`${name}, ${where}`, rest?.replace(/-/g, ' ').toLowerCase()].filter(Boolean).join(', ');
}
