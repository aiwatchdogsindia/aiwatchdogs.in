import type { FindingItem, RtiDraft } from '../types';
import { safeExternalUrl } from '../utils';

/**
 * Rules for the Right to Information letter. The part that matters most is where a letter may be
 * filed: the central portal returns applications meant for state offices and keeps the fee, so a
 * state or unresolved letter must never be sent there.
 */
export const CENTRAL_RTI_PORTAL = 'https://rtionline.gov.in/';
export const MAX_AUTHORITY_LENGTH = 160;
export const MAX_RTI_WORDS = 500;

const UNION_JURISDICTIONS = new Set([
  'union',
  'union of india',
  'all-india',
  'all india',
  'central',
  'government of india',
  'india',
]);

export type RtiJurisdictionKind = 'central' | 'state' | 'unresolved';

function isCentralRtiPortalUrl(rawUrl?: string | null): boolean {
  if (!rawUrl) return false;
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return host === 'rtionline.gov.in' || host === 'www.rtionline.gov.in';
  } catch {
    return false;
  }
}

export function resolveRtiJurisdictionKind(
  draft: RtiDraft | null | undefined,
  finding: Pick<FindingItem, 'jurisdiction'> | null | undefined,
): RtiJurisdictionKind {
  const level = (draft?.jurisdiction_level || '').trim().toLowerCase();
  if (level === 'unresolved') return 'unresolved';
  if (level === 'state') return 'state';
  if (level === 'central' || level === 'union') return 'central';
  if (draft?.state_name || draft?.central_portal_warning) return 'state';
  const portal = safeExternalUrl(draft?.rti_portal_url);
  if (portal) return isCentralRtiPortalUrl(portal) ? 'central' : 'state';
  const place = (draft?.jurisdiction || finding?.jurisdiction || '').trim().toLowerCase();
  if (!place || place === 'unresolved' || place === 'unknown') return 'unresolved';
  return UNION_JURISDICTIONS.has(place) ? 'central' : 'state';
}

export function hasLetter(draft: RtiDraft | null | undefined): draft is RtiDraft {
  return Boolean(draft && draft.status !== 'quarantined' && draft.body_text.trim().length > 0);
}

/** The office a letter is addressed to until the reader changes it. */
export function defaultAuthority(finding: FindingItem, draft?: RtiDraft | null): string {
  return (draft?.public_authority || finding.suggested_authority || finding.entity_name || '').slice(
    0,
    MAX_AUTHORITY_LENGTH,
  );
}

export interface FilingGuide {
  kind: RtiJurisdictionKind;
  /** Where to file, when there is a portal that takes this letter. */
  portal: string | null;
  /** How to file when there is no portal, or how else it can be done. */
  channel: string;
  /** What the central portal does with letters it does not cover. Empty for central offices. */
  warning: string;
  fee: string;
}

export function filingGuide(draft: RtiDraft, finding: Pick<FindingItem, 'jurisdiction'>): FilingGuide {
  const kind = resolveRtiJurisdictionKind(draft, finding);
  const portal = safeExternalUrl(draft.rti_portal_url);
  const state = draft.state_name || draft.jurisdiction || finding.jurisdiction || 'State';
  if (kind === 'central') {
    return {
      kind,
      portal: portal || CENTRAL_RTI_PORTAL,
      channel: draft.filing_channel || '',
      warning: draft.central_portal_warning || '',
      fee: draft.fee_note || '₹10. Applicants below the poverty line pay nothing under Section 7(5).',
    };
  }
  if (kind === 'state') {
    return {
      kind,
      // A state letter that somehow carries the central address must not link there.
      portal: portal && !isCentralRtiPortalUrl(portal) ? portal : null,
      channel:
        draft.filing_channel ||
        `Use the ${state} RTI portal if there is one, or send it by registered or speed post to the State Public Information Officer.`,
      warning:
        draft.central_portal_warning ||
        'Do not use the central portal, rtionline.gov.in. It returns applications meant for state offices without a refund.',
      fee:
        draft.fee_note ||
        'The fee and how to pay it are set by the state’s own RTI rules. Applicants below the poverty line pay nothing under Section 7(5).',
    };
  }
  return {
    kind,
    portal: portal && !isCentralRtiPortalUrl(portal) ? portal : null,
    channel:
      draft.filing_channel ||
      'File through the state or local RTI portal, or send it by registered or speed post to the Public Information Officer.',
    warning:
      draft.central_portal_warning ||
      'We could not tell whether this is a central, state or local office. Find out before you file, and do not assume that rtionline.gov.in covers it.',
    fee:
      draft.fee_note ||
      'The fee depends on which rules apply to the office. Applicants below the poverty line pay nothing under Section 7(5).',
  };
}

/** The letter as copied. A caution from the editors travels with it. */
export function letterToCopy(draft: RtiDraft): string {
  const notice = draft.editorial_warning?.trim();
  return notice && !draft.body_text.includes(notice)
    ? `EDITORIAL NOTICE: ${notice}\n\n${draft.body_text}`
    : draft.body_text;
}

/** The letter as a text file, with where to file it and what it costs. */
export function letterAsFile(draft: RtiDraft, finding: FindingItem): string {
  const guide = filingGuide(draft, finding);
  const rule = '-'.repeat(68);
  const lines = [
    'APPLICATION UNDER SECTION 6(1) OF THE RIGHT TO INFORMATION ACT, 2005',
    `Public Authority: ${draft.public_authority}`,
    `PIO / CPIO: ${draft.cpio_designation}`,
    guide.portal ? `Filing Portal: ${guide.portal}` : `Filing Channel: ${guide.channel}`,
    guide.warning ? `Before you file: ${guide.warning}` : '',
    `Statutory Sections: ${draft.statutory_sections.join(', ')}`,
    `Subject: ${draft.subject}`,
    `Word Count: ${draft.word_count} / ${MAX_RTI_WORDS}`,
    `Finding Reference: ${finding.id} (${finding.methodology_code})`,
    draft.editorial_warning ? `Editorial Notice: ${draft.editorial_warning}` : '',
    rule,
    '',
    draft.body_text,
    '',
    rule,
    'Note: Generated by AI Watchdogs India (aiwatchdogs.in) as a citizen draft. Read it and file it yourself.',
    `Fee: ${guide.fee}`,
  ];
  return lines.filter((line, i) => line !== '' || (i > 0 && lines[i - 1] !== '')).join('\n');
}
