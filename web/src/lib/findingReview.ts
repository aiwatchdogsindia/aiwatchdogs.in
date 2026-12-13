import type { FindingItem, PeerVerification, RtiDraft } from '../types';

// Older responses may have the individual checks but no aggregate. They
// cannot establish independence, so use this fallback only for the count.
export function countCurrentConfirms(reviews: PeerVerification[] = []): number {
  return reviews.filter((vote) =>
    vote.verdict === 'confirm' &&
    !vote.stale &&
    !vote.superseded_by_correction_id &&
    !vote.review_kind?.toLowerCase().includes('editorial') &&
    !Object.values(vote.checks ?? {}).includes('fail'),
  ).length;
}

export function findingReview(finding?: FindingItem | null) {
  const summary = finding?.reproduction_summary;
  const confirmCount = summary?.computational_confirm_count ?? finding?.confirm_count ??
    countCurrentConfirms(finding?.verifications);
  const required = summary?.required_quorum ?? finding?.required_quorum ?? 3;
  const stale = Boolean(summary?.quorum_stale || finding?.quorum_stale);
  const corrected = finding?.status === 'corrected' || finding?.editorial_status === 'corrected';
  const pendingCorrection = corrected && (stale || confirmCount < required);
  return { confirmCount, required, stale, pendingCorrection };
}

// Mirror the finding and draft holds checked by the hub before generation.
export function isRtiHeld(
  finding: Pick<FindingItem, 'status' | 'editorial_status' | 'quarantined'> | null,
  draft?: Pick<RtiDraft, 'status' | 'editorial_hold' | 'filing_blocked'> | null,
): boolean {
  const status = finding?.status?.trim().toLowerCase() ?? '';
  const editorial = finding?.editorial_status?.trim().toLowerCase() ?? '';
  return Boolean(
    finding?.quarantined ||
    ['retracted', 'retracted_false_positive', 'disputed', 'under_review',
      'under_editorial_review', 'editorial_review', 'quarantined', 'withheld'].includes(status) ||
    ['under_review', 'retracted', 'quarantined', 'withheld'].includes(editorial) ||
    draft?.editorial_hold || draft?.filing_blocked ||
    ['editorial_hold', 'quarantined', 'withheld'].includes(draft?.status?.trim().toLowerCase() ?? ''),
  );
}
