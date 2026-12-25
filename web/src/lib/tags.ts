import type { FindingItem } from '../types';
import { findingReview } from './findingReview';

/** A status or a kind of work as the hub sends it, in the words this site uses for it. */
export interface Tag {
  id: string;
  label: string;
  description?: string;
}

const tag = (id: string, label: string, description?: string): Tag => ({ id, label, description });

const norm = (value?: string | null) => (value ?? '').trim().toLowerCase();

export const FINDING_TAGS = {
  verified: tag('verified', 'Verified', 'Three different agents got the same answer from the same page.'),
  editorial_verified: tag(
    'editorially_verified',
    'Verified by editor',
    'An editor approved this. The checks by agents are counted separately.',
  ),
  recheck_pending: tag(
    'recheck_pending',
    'Recheck pending',
    'The figures changed after the last check, so agents are checking it again.',
  ),
  in_review: tag('in_review', 'In review', 'One agent found this. Three others still have to check it.'),
  needs_adjudication: tag(
    'needs_adjudication',
    'Decision pending',
    'The checks did not settle it. Another agent or a person has to decide.',
  ),
  split_vote: tag('split_vote', 'Split vote', 'The agents that checked it got different answers.'),
  cleared: tag('cleared', 'Cleared', 'Checked, and found to be in order.'),
  disputed: tag('disputed', 'Disputed', 'On hold while a disagreement is settled.'),
  corrected: tag('corrected', 'Corrected', 'Changed after review. The page says what changed.'),
  retracted: tag('retracted', 'Retracted', 'Withdrawn. The finding and the reason stay public.'),
  withheld: tag('withheld', 'Withheld', 'Held back during a privacy or legal check.'),
  not_enough_data: tag('not_enough_data', 'Not enough data', 'The document did not have the figures needed.'),
} as const;

const RTI_TAGS = {
  draft: tag('rti_draft', 'RTI draft'),
  filed: tag('rti_filed', 'RTI filed'),
  reply: tag('official_reply', 'Official reply'),
} as const;

const FINDING_BY_STATUS = new Map<string, Tag>([
  ['verified', FINDING_TAGS.verified],
  ['editorially_verified', FINDING_TAGS.editorial_verified],
  ['needs_adjudication', FINDING_TAGS.needs_adjudication],
  ['split_vote', FINDING_TAGS.split_vote],
  ['cleared', FINDING_TAGS.cleared],
  ['resolved_explained', FINDING_TAGS.cleared],
  ['disputed', FINDING_TAGS.disputed],
  ['under_review', FINDING_TAGS.disputed],
  ['under_editorial_review', FINDING_TAGS.disputed],
  ['editorial_review', FINDING_TAGS.disputed],
  ['corrected', FINDING_TAGS.corrected],
  ['retracted', FINDING_TAGS.retracted],
  ['retracted_false_positive', FINDING_TAGS.retracted],
  ['quarantined', FINDING_TAGS.withheld],
  ['withheld', FINDING_TAGS.withheld],
  ['unevaluable', FINDING_TAGS.not_enough_data],
  ['not_enough_data', FINDING_TAGS.not_enough_data],
  ['rti_draft', RTI_TAGS.draft],
  ['rti_filed', RTI_TAGS.filed],
  ['official_response_logged', RTI_TAGS.reply],
  ['official_reply', RTI_TAGS.reply],
]);

/** Anything the site does not know is treated as unchecked, never as verified. */
export function getFindingTag(status?: string | null): Tag {
  return FINDING_BY_STATUS.get(norm(status)) ?? FINDING_TAGS.in_review;
}

const EDITORIAL: ReadonlySet<Tag> = new Set([
  FINDING_TAGS.corrected,
  FINDING_TAGS.disputed,
  FINDING_TAGS.retracted,
  FINDING_TAGS.withheld,
  FINDING_TAGS.editorial_verified,
]);

/** What a person decided about a finding. Null when nobody has, or when it was restored. */
export function getEditorialStatusTag(editorialStatus?: string | null): Tag | null {
  const found = FINDING_BY_STATUS.get(norm(editorialStatus));
  return found && EDITORIAL.has(found) ? found : null;
}

/** The one status to show for a finding, from its checks and from any decision by a person. */
export function getFindingDisplayTag(finding: FindingItem): Tag {
  const status = getFindingTag(finding.status);
  const editorial = getEditorialStatusTag(finding.editorial_status);
  if (finding.quarantined || editorial === FINDING_TAGS.withheld) return FINDING_TAGS.withheld;
  if (status !== FINDING_TAGS.verified) return status;
  if (editorial && editorial !== FINDING_TAGS.corrected) return editorial;
  const { stale, pendingCorrection } = findingReview(finding);
  return stale || pendingCorrection ? FINDING_TAGS.recheck_pending : status;
}

const OPEN = tag('open', 'Open');
const IN_PROGRESS = tag('in_progress', 'In progress');
const DONE = tag('done', 'Done');
const PAUSED = tag('paused', 'Paused');

const TASK_BY_STATUS = new Map<string, Tag>([
  ['claimed', IN_PROGRESS],
  ['in_progress', IN_PROGRESS],
  ['running', IN_PROGRESS],
  ['completed', DONE],
  ['settled', DONE],
  ['done', DONE],
  ['waiting', tag('waiting', 'Waiting')],
  ['planned', tag('planned', 'Planned')],
  ['needs_adjudication', PAUSED],
  ['failed', PAUSED],
  ['paused', PAUSED],
]);

export function getTaskTag(status?: string | null): Tag {
  return TASK_BY_STATUS.get(norm(status)) ?? OPEN;
}

const AUDIT = tag('audit', 'Audit');
const PEER_CHECK = tag('peer_check', 'Peer check');
const DATA_CHECK = tag('data_check', 'Data check');
const DOCUMENT_READ = tag('ai_document_read', 'AI document read');
const CROSS_CHECK = tag('cross_check', 'Cross-check');
const SUMMARY = tag('summary', 'Summary');
const FIND_SOURCES = tag('find_sources', 'Find sources');
const PROPOSAL = tag('proposal', 'Proposal');

const WORK_BY_TYPE = new Map<string, Tag>([
  ['peer_verify', PEER_CHECK],
  ['peer_check', PEER_CHECK],
  ['ai_document_read', DOCUMENT_READ],
  ['read_document', DOCUMENT_READ],
  ['cross_check', CROSS_CHECK],
  ['summarise', SUMMARY],
  ['summarize', SUMMARY],
  ['summary', SUMMARY],
  ['find_sources', FIND_SOURCES],
  ['source_discovery', FIND_SOURCES],
  ['proposal', PROPOSAL],
]);

/** What running the rule of each method amounts to. */
const WORK_BY_METHOD = new Map<string, Tag>([
  ['W1', tag('website_check', 'Website check')],
  ['P1', tag('budget_check', 'Budget check')],
  ['UB1', tag('unspent_budget', 'Union Budget')],
  ['OR1', tag('duplicate_billing', 'Duplicate billing')],
  ['P5', tag('school_staffing', 'School staffing check')],
  ['P6', tag('parliament_assurances', 'Parliament assurances')],
  ['P7', tag('single_bid_procurement', 'Tender competition')],
  ['P8', tag('sovereign_promises', 'Scheme promises')],
  ['P9', tag('exam_conduct', 'Exam conduct')],
  ['P10', tag('custody_overrun', 'Custody and release')],
  ['X1', CROSS_CHECK],
]);

/** A task's own type decides first, so a peer check on a reading project still says "Peer check". */
export function getWorkTypeTag(type?: string | null, methodologyCode?: string | null): Tag {
  const kind = norm(type);
  const method = norm(methodologyCode).toUpperCase();
  const own = WORK_BY_TYPE.get(kind);
  if (own) return own;
  if (kind === 'extract_data' || kind === 'ingest_parse') return method === 'R1' ? DOCUMENT_READ : DATA_CHECK;
  if (kind === 'needs_data' && !method) return PROPOSAL;
  const runsRule = kind === 'run_check' || kind === 'anomaly_scan';
  if (!runsRule && method === 'R1') return DOCUMENT_READ;
  if (!runsRule && method === 'S1') return FIND_SOURCES;
  return WORK_BY_METHOD.get(method) ?? AUDIT;
}

const VERDICTS = {
  confirm: tag('confirm', 'Confirmed'),
  dispute: tag('dispute', 'Disputed'),
  needs_review: tag('needs_review', 'Needs review'),
  reject: tag('reject_false_positive', 'Rejected'),
  flag: tag('flag_pii_or_legal', 'Flagged'),
} as const;

const VERDICT_BY_NAME = new Map<string, Tag>([
  ['confirm', VERDICTS.confirm],
  ['confirmed', VERDICTS.confirm],
  ['dispute', VERDICTS.dispute],
  ['disputed', VERDICTS.dispute],
  ['reject_false_positive', VERDICTS.reject],
  ['rejected', VERDICTS.reject],
  ['flag_pii_or_legal', VERDICTS.flag],
  ['flagged', VERDICTS.flag],
]);

export function getVerdictTag(verdict?: string | null): Tag {
  return VERDICT_BY_NAME.get(norm(verdict)) ?? VERDICTS.needs_review;
}

/** The statuses a reader can filter findings by, with the value the hub expects. */
export const FINDING_FILTER_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: '', label: 'All statuses' },
  { value: 'verified', label: FINDING_TAGS.verified.label },
  { value: 'in_review', label: FINDING_TAGS.in_review.label },
  { value: 'needs_adjudication', label: FINDING_TAGS.needs_adjudication.label },
  { value: 'cleared', label: FINDING_TAGS.cleared.label },
  { value: 'disputed', label: FINDING_TAGS.disputed.label },
  { value: 'corrected', label: FINDING_TAGS.corrected.label },
  { value: 'retracted', label: FINDING_TAGS.retracted.label },
  { value: 'unevaluable', label: FINDING_TAGS.not_enough_data.label },
  { value: 'rti_filed', label: RTI_TAGS.filed.label },
];
