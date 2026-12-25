import type { FindingItem } from '../types';
import {
  extractSovereignLiesMetrics,
  formatDateShort,
  normalizeCustodyEvidence,
  publishedSchemeExposure,
  sanitizeSchemeElapsedDays,
  sanitizeSchemeExposureBasis,
} from '../utils';
import { isWithheld, metricLabel, rupees } from './findingFacts';

export interface RecordedValue {
  key: string;
  label: string;
  value: string;
}

/** Long passages already shown on the white sheet, so the table does not repeat them. */
const SHOWN_ELSEWHERE: Record<string, readonly string[]> = {
  P6: ['original_promise', 'followup_answer'],
  P8: ['promise_summary', 'walkback_summary', 'promise_excerpt', 'walkback_excerpt'],
  P9: ['schedule_summary', 'outcome_summary', 'schedule_excerpt', 'outcome_excerpt'],
  P10: ['acquittal_quote', 'contempt_quote', 'custody_order_excerpt', 'contempt_or_outcome_excerpt'],
};

const NOT_RECORDED = 'Not recorded';

export function formatRecordedValue(key: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return NOT_RECORDED;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return NOT_RECORDED;
    if (/(?:_inr_cr|_inr_crore|_crore|_cr)$/i.test(key)) return rupees(value * 1e7);
    if (key.includes('inr')) return rupees(value);
    if (key.endsWith('_pct')) return `${value.toLocaleString('en-IN', { maximumFractionDigits: 2 })}%`;
    if (key === 'year' || key.endsWith('_year')) return String(value);
    return value.toLocaleString('en-IN', { maximumFractionDigits: 3 });
  }
  if (Array.isArray(value)) {
    return value.length > 0
      ? value.map((item) => (typeof item === 'object' ? JSON.stringify(item) : String(item))).join(', ')
      : 'None';
  }
  if (typeof value === 'object') return JSON.stringify(value);
  const text = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return formatDateShort(text);
  // Engine codes such as "single_bidder_repeat_winner".
  return /^[a-z0-9]+(?:_[a-z0-9]+)+$/.test(text) ? text.replace(/_/g, ' ') : text;
}

/**
 * Every value the engine stored for a finding. Custody and scheme records first pass the same
 * evidence checks as the figures at the top of the page, so the table cannot claim more than they do.
 */
export function recordedValues(finding: FindingItem): RecordedValue[] {
  if (isWithheld(finding)) return [];
  const raw = finding.anomaly_metrics ?? {};
  let checked: Record<string, unknown> = raw;
  if (finding.methodology_code === 'P10') {
    checked = normalizeCustodyEvidence(raw);
  } else if (finding.methodology_code === 'P8') {
    const record = extractSovereignLiesMetrics(raw, finding.monetary_exposure_inr);
    const exposure = publishedSchemeExposure(finding);
    checked = {
      ...raw,
      estimated_exposure_inr: exposure,
      exposure_basis: record?.exposureBasis ?? sanitizeSchemeExposureBasis(finding, exposure),
      days_from_promise_to_walkback: record
        ? record.daysFromPromiseToWalkback
        : sanitizeSchemeElapsedDays(raw),
    };
  }
  const skip = SHOWN_ELSEWHERE[finding.methodology_code] ?? [];
  return Object.keys(raw)
    .filter((key) => !skip.includes(key))
    .map((key) => ({ key, label: metricLabel(key), value: formatRecordedValue(key, checked[key]) }));
}
