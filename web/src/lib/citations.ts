import type { Citation, FindingItem } from '../types';
import {
  extractOnlyOneBidMetrics,
  formatCitationRoleLabel,
  formatDateShort,
  formatInrExact,
  isOfficialGovUrl,
  resolveCitationHref,
  safeExternalUrl,
} from '../utils';
import { isRuleCitation } from './findingFacts';

/**
 * What a citation actually holds. The white sheet is reserved for the record, so the page has to
 * know the difference between words copied from a document and words our engine wrote about it.
 *
 * - `quote`: text copied from the document, set in the record typeface
 * - `fields`: values read from a table or register row, shown as labelled values
 * - `remark`: our own note about a document, always shown as a green slip
 */
export type RecordView =
  | { kind: 'quote'; text: string }
  | { kind: 'fields'; caption: string; fields: RecordField[] }
  | { kind: 'remark'; text: string }
  | { kind: 'none' };

export interface RecordField {
  label: string;
  value: string;
}

function roleKey(cit: Citation): string {
  return (cit.role || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
}

const ROLE_WORDS: Record<string, string> = {
  actuals: 'Where the spent figure is printed',
  estimates: 'Where the budget figure is printed',
  original_promise: 'The promise',
  promise_document: 'The promise',
  subsequent_walkback: 'The later record',
  walkback_document: 'The later record',
  original_schedule: 'The first notice',
  schedule_document: 'The first notice',
  conduct_outcome: 'The later notice',
  outcome_document: 'The later notice',
  acquittal_and_custody_order: 'The order',
  acquittal_order_document: 'The order',
  contempt_and_release_outcome: 'What happened next',
  contempt_order_document: 'What happened next',
  release_or_compliance_record: 'What happened next',
  recorded_status: 'Status in the register',
  follow_up_answer: 'The follow-up',
  followup_answer: 'The follow-up',
  original_question_pdf: 'The question',
  primary_tender: 'The tender',
  repeat_winner_cohort: 'Other contracts with this winner name',
};

/** What this document is to the finding, in a few words, or null when it is the only one. */
export function citationRole(cit: Citation): string | null {
  const key = roleKey(cit);
  if (!key) return null;
  if (ROLE_WORDS[key]) return ROLE_WORDS[key];
  if (key.startsWith('reference:')) return 'Where the budget figure is printed';
  return formatCitationRoleLabel(cit.role);
}

/** "Report_No.24_of_2017_-_Compliance_audit.pdf" -> "Report No.24 of 2017 - Compliance audit". */
function nameFromUrl(url: string | null): string | null {
  if (!url) return null;
  try {
    const last = new URL(url).pathname.split('/').filter(Boolean).pop() ?? '';
    const name = decodeURIComponent(last)
      .replace(/\.(pdf|csv|xlsx?|html?|zip|gz|jsonl|json)$/gi, '')
      .replace(/[_+]+/g, ' ')
      .replace(/-0[0-9a-f]{12,}$/i, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
    const words = name.split(' ').filter((w) => /^[A-Za-z(][A-Za-z.,()&'-]{1,}$/.test(w));
    return words.length >= 3 && name.length <= 160 ? name : null;
  } catch {
    return null;
  }
}

function hostOf(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
}

function metricText(finding: FindingItem, key: string): string | null {
  const value = finding.anomaly_metrics?.[key];
  return typeof value === 'string' && value.trim() ? value.replace(/\s{2,}/g, ' ').trim() : null;
}

/** Best name we have for the document, never an invented one. */
export function citationTitle(cit: Citation, finding: FindingItem): string {
  if (cit.document) return cit.document;
  if (cit.title) return cit.title;
  const href = resolveCitationHref(cit, finding.artifact_sha256);
  const publisher = cit.official_publisher || finding.provenance?.official_publisher || null;
  if (roleKey(cit) === 'primary_tender' || roleKey(cit) === 'repeat_winner_cohort') {
    return publisher ? `Tender data, ${publisher}` : 'Published tender data';
  }
  const report = metricText(finding, 'report_no');
  if (report) return /cag/i.test(report) ? report : `CAG ${report}`;
  const named = nameFromUrl(href);
  if (named) return named;
  if (publisher) return publisher;
  const host = hostOf(href);
  return host ? `Document on ${host}` : 'Source document';
}

export interface CitationLink {
  href: string;
  /** "Page 4", or "Open document" when there is no page number. */
  label: string;
  /** True when the address belongs to a government site. */
  official: boolean;
  host: string;
}

export function citationLink(cit: Citation, finding: FindingItem): CitationLink | null {
  const href = safeExternalUrl(resolveCitationHref(cit, finding.artifact_sha256));
  if (!href) return null;
  const page = cit.page != null && String(cit.page).trim() ? String(cit.page).trim() : null;
  let target = href;
  try {
    const url = new URL(href);
    if (page && /^\d+$/.test(page) && !url.hash && /\.pdf$/i.test(url.pathname)) {
      url.hash = `page=${page}`;
      target = url.toString();
    }
  } catch {
    // Keep the address exactly as it was cited.
  }
  return {
    href: target,
    label: page ? `Page ${page}` : 'Open document',
    official: isOfficialGovUrl(href),
    host: hostOf(href) ?? '',
  };
}

const FIELD_LABELS: Record<string, string> = {
  status: 'Status code',
  'as of': 'As of',
  elapsed: 'Elapsed',
  extensions: 'Extensions',
  'extended upto': 'Extended up to',
  'supplementary rows': 'Extra rows',
};

/** "Schools=42,901, Enrolments=7,293,644 | Gov Schools=30,022" -> labelled values. */
export function parseFields(raw: string): RecordField[] {
  const fields: RecordField[] = [];
  for (const segment of raw.split(/\s+\|\s+/)) {
    for (const pair of segment.split(/,\s+(?=[A-Za-z][^=,|]*=)/)) {
      const at = pair.indexOf('=');
      if (at <= 0) continue;
      const key = pair.slice(0, at).replace(/_/g, ' ').trim();
      const value = pair.slice(at + 1).trim();
      if (!key || !value || /^unrecorded$/i.test(value)) continue;
      const label = FIELD_LABELS[key.toLowerCase()] ?? key.charAt(0).toUpperCase() + key.slice(1);
      fields.push({ label, value: /^\d{4}-\d{2}-\d{2}$/.test(value) ? formatDateShort(value) : value });
    }
  }
  return fields;
}

function tenderFields(finding: FindingItem, withNames: boolean): RecordField[] {
  const rec = extractOnlyOneBidMetrics(finding.anomaly_metrics);
  if (!rec) return [];
  const fields: RecordField[] = [];
  const add = (label: string, value: string | number | null | undefined) => {
    if (value !== null && value !== undefined && String(value).trim()) {
      fields.push({ label, value: String(value) });
    }
  };
  add('Tender', rec.tenderId);
  add('Title', rec.tenderTitle);
  add('Authority', rec.authority);
  add('Method', rec.procurementMethod);
  add('Bids received', rec.bidsReceived);
  if (rec.awardValueInr) add('Award value', formatInrExact(rec.awardValueInr));
  else if (rec.tenderEstimateInr) add('Estimate', formatInrExact(rec.tenderEstimateInr));
  if (rec.publishDate) add('Published', formatDateShort(rec.publishDate));
  if (rec.awardDate) add('Awarded', formatDateShort(rec.awardDate));
  if (withNames) add('Winner', rec.winnerName);
  return fields;
}

/**
 * `withNames` adds the names of winning bidders. The finding's own page shows them, as the
 * published data does. Previews and the front page leave them out.
 */
export function recordView(
  cit: Citation,
  finding: FindingItem,
  { withNames = false }: { withNames?: boolean } = {},
): RecordView {
  const text = (cit.excerpt || cit.raw_excerpt || '').trim();
  const key = roleKey(cit);
  if (key === 'primary_tender') {
    const fields = tenderFields(finding, withNames);
    return fields.length > 0
      ? { kind: 'fields', caption: 'Fields in the published data', fields }
      : { kind: 'none' };
  }
  if (key === 'repeat_winner_cohort') {
    const ids = extractOnlyOneBidMetrics(finding.anomaly_metrics)?.relatedTenderIds ?? [];
    return ids.length > 0
      ? { kind: 'fields', caption: 'Tender numbers in the published data', fields: ids.map((id) => ({ label: '', value: id })) }
      : { kind: 'none' };
  }
  if (!text) return { kind: 'none' };
  if (key === 'follow_up_answer' || key === 'followup_answer') {
    // The hub writes this line itself when the linked report is a scan nobody can search.
    return /^digital sansad marks\b/i.test(text) ? { kind: 'remark', text } : { kind: 'quote', text };
  }
  const looksLikeFields = /(^|\s\|\s)[A-Za-z][^=|]{0,48}=[^|]+/.test(text) && text.split('=').length > 2;
  if (looksLikeFields && (finding.methodology_code === 'P5' || key === 'recorded_status')) {
    const fields = parseFields(text);
    if (fields.length > 0) {
      return {
        kind: 'fields',
        caption: key === 'recorded_status' ? 'Fields in the register' : 'Read from the printed tables',
        fields,
      };
    }
  }
  return { kind: 'quote', text };
}

/**
 * Exam notices and court orders can name private people: candidates, petitioners, prisoners. Their
 * copied text is shown only on the finding's own page, folded, and never in lists or on the front page.
 */
export function mayNamePeople(finding: Pick<FindingItem, 'methodology_code'>): boolean {
  return finding.methodology_code === 'P9' || finding.methodology_code === 'P10';
}

/** Citations that point at a document, in order. Rules we measured against are listed separately. */
export function recordCitations(finding: FindingItem): Citation[] {
  return (finding.citations ?? []).filter((c) => !isRuleCitation(c));
}

export function ruleCitations(finding: FindingItem): Citation[] {
  return (finding.citations ?? []).filter(isRuleCitation);
}

/**
 * Citations copied from the same page belong under one heading. A budget finding can add up six
 * lines from one page, and naming the document six times would bury the lines themselves.
 */
export function recordEntries(finding: FindingItem): Citation[][] {
  const groups = new Map<string, Citation[]>();
  for (const cit of recordCitations(finding)) {
    const key = [citationRole(cit), citationTitle(cit, finding), citationLink(cit, finding)?.href].join('|');
    const group = groups.get(key);
    if (group) group.push(cit);
    else groups.set(key, [cit]);
  }
  return [...groups.values()];
}

/** The law, order or guideline a finding was measured against, in the record's own name for it. */
export function ruleNames(finding: FindingItem): string[] {
  const names = ruleCitations(finding).map((cit) => {
    const name =
      cit.document ||
      cit.title ||
      metricText(finding, 'governing_instrument') ||
      metricText(finding, 'statutory_anchor') ||
      '';
    // "State:Assam State Public Procurement Rules" says the state twice.
    return name.replace(/^State:\s*/i, '').trim();
  });
  return [...new Set(names.filter(Boolean))];
}
