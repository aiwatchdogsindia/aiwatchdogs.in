/**
 * The hub names a finding twice: a headline written for readers, and a working title written by the
 * method that made it. Some answers carry only the working title. These rules say the same thing in
 * plain words. A title that fits none of them is left as it is.
 */

/** "PWD||Chief Engineer||EE-Dibrugarh Division" is a chain of offices, widest first. */
function office(raw: string): string {
  const chain = raw.split('||').map((part) => part.trim()).filter(Boolean);
  if (chain.length < 2) return raw.trim();
  return `${chain[0]} (${chain[chain.length - 1]})`;
}

/** "50.0" reads as a claim of precision the source never made. */
function trim(value: string): string {
  return value.replace(/\.0+$/, '');
}

type Rule = [RegExp, (m: RegExpExecArray) => string];

const RULES: readonly Rule[] = [
  // Tenders
  [
    /^(?:Procurement Pattern Lead: )?Single-Bidder (?:&|and) Repeat-Winner Tender \((\d+) wins?\) — (.+)$/i,
    (m) => `Only one bid, and the winner’s name is on ${m[1]} contracts: ${office(m[2])}`,
  ],
  [
    /^(?:Procurement Pattern Lead: )?Repeat-Winner Concentration \((\d+) (?:awards?|wins?)\) — (.+)$/i,
    (m) => `Same winner name on ${m[1]} contracts: ${office(m[2])}`,
  ],
  [
    /^(?:Procurement Pattern Lead: )?Short Bid Window \/ Process Gap — (.+)$/i,
    (m) => `Little time to bid, or a gap in the process: ${office(m[1])}`,
  ],
  [
    /^(?:Procurement Pattern Lead: )?Single[- ]Bid(?:der)?\b[^—]* — (.+)$/i,
    (m) => `Only one bid: ${office(m[1])}`,
  ],
  [/^Procurement Pattern Lead: (.+)$/i, (m) => office(m[1])],
  // Union Budget
  [
    /^(.+?): actual expenditure in (\d{4}-\d{2}) was ([\d.]+)% (below|above) the budget estimate/i,
    (m) => `${m[1]}: spending in ${m[2]} was ${trim(m[3])}% ${m[4].toLowerCase()} budget`,
  ],
  [
    /^(.+?): revised estimate for (\d{4}-\d{2}) was ([\d.]+)% below the budget estimate/i,
    (m) => `${m[1]}: the ${m[2]} budget was cut by ${trim(m[3])}%`,
  ],
  // Police budgets
  [
    /^(.+?): budget estimate vs previous year's accounts is ([\d.]+)% (above|below)/i,
    (m) => `${m[1]}: budget ${trim(m[2])}% ${m[3].toLowerCase()} the year before’s spending`,
  ],
  [
    /^(.+?): revised estimate vs budget estimate is ([\d.]+)% (above|below)/i,
    (m) => `${m[1]}: revised budget ${trim(m[2])}% ${m[3].toLowerCase()} the first one`,
  ],
  [
    /^(.+?): next year's budget vs revised estimate is ([\d.]+)% (above|below)/i,
    (m) => `${m[1]}: next year’s budget ${trim(m[2])}% ${m[3].toLowerCase()} this year’s revised one`,
  ],
  // Promises made in Parliament
  [
    /^.+? \([^)]*\): scanned Implementation Report PDF lacks text layer — (.+)$/i,
    (m) => `Promise marked done, but the report is an unreadable scan: ${m[1]}`,
  ],
  [
    /^.+? \([^)]*\): fulfilled without linked follow-up statement — (.+)$/i,
    (m) => `Promise marked done, with no follow-up statement linked: ${m[1]}`,
  ],
  [
    /^.+? \([^)]*\): assurance pending ([\d,]+) days(?: \([^)]*\))? — (.+)$/i,
    (m) => `Promise still pending after ${m[1]} days: ${m[2]}`,
  ],
  [
    /^.+? \([^)]*\): fulfilled after ([\d,]+) days(?: \([^)]*\))? — (.+)$/i,
    (m) => `Promise carried out after ${m[1]} days: ${m[2]}`,
  ],
  // Schools
  [
    /^(.+?) \((\d{4}-\d{2})\): ([\d,]+) single-teacher schools?\b/i,
    (m) => `${m[1]} had ${m[3]} single-teacher schools in ${m[2]}`,
  ],
  [
    /^(.+?) \((\d{4}-\d{2})\): ([\d.]+) (?:students|pupils)\/single-teacher school\b/i,
    (m) => `${m[1]} had ${trim(m[3])} pupils to each lone teacher in ${m[2]}`,
  ],
  // Exams
  [/^Public Examination Conduct Observation \((Delayed|Postponed|Cancelled)\): (.+)$/i, (m) => `Exam ${m[1].toLowerCase()}: ${m[2]}`],
  [/^Public Examination Conduct Observation \(Rescheduled\): (.+)$/i, (m) => `Exam moved: ${m[1]}`],
  [/^Public Examination Conduct Observation \([^)]*\): (.+)$/i, (m) => `Exam notice: ${m[1]}`],
  // Auditor's reports
  [
    /^.+?: (?:CAG )*(Report No\. \d+ of \d{4}|Union Report \d+ \(\d{4}\)) p\.(\d+) records (duplicate billing|dual-agency)\b.*$/i,
    (m) => `CAG ${m[1]}, page ${m[2]}, mentions ${/^dual/i.test(m[3]) ? 'overlapping work' : 'a double payment'}`,
  ],
  [
    /^(?:Cleared audit: )?(Report No\. \d+ of \d{4}) \(\d{4}, p\.(\d+)\): duplicate billing check$/i,
    (m) => `CAG ${m[1]}, page ${m[2]}: read for double billing`,
  ],
];

/** Labels some methods put in front of a title. The status beside it already says this. */
const FILING_LABEL =
  /^(?:public record (?:observation|variance)|cag audit observation lead|cleared audit|sovereign scheme commitment divergence \([^)]*\)|custody release compliance observation \([^)]*\))\s*:\s*/i;

export function plainTitle(raw: string): string {
  const title = raw.trim();
  for (const [pattern, words] of RULES) {
    const m = pattern.exec(title);
    if (m) return words(m).trim();
  }
  return title.replace(FILING_LABEL, '').trim() || title;
}
