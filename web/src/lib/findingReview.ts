import type { FindingItem, PeerVerification } from '../types';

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
