import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { loadWebModules } from './helpers/renderHarness.mjs';

const mods = await loadWebModules([
  'src/utils.ts',
  'src/api/client.ts',
  'src/lib/findingReview.ts',
  'src/router.tsx',
  'src/components/Toast.tsx',
  'src/pages/HomePage.tsx',
  'src/pages/FindingsPage.tsx',
]);

const utils = mods['src/utils.ts'];
const client = mods['src/api/client.ts'];
const review = mods['src/lib/findingReview.ts'];

function makeJsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/* ============================================================================
   1. PR #279: P10 Custody Hub/Web parity, sparse FindingDrawer sanitization, anchor chip
   ============================================================================ */

test('PR #279: normalizeCustodyEvidence aliases legacy stage_4_release_verified <-> release_verified in parity with Hub', () => {
  const legacyStage4Only = utils.normalizeCustodyEvidence({
    stage_4_release_verified: true,
  });
  assert.equal(legacyStage4Only.stage_4_release_verified, true);
  assert.equal(legacyStage4Only.release_verified, true);

  const legacyStage4False = utils.normalizeCustodyEvidence({
    stage_4_release_verified: false,
    release_date: '2025-05-29',
  });
  assert.equal(legacyStage4False.stage_4_release_verified, false);
  assert.equal(legacyStage4False.release_verified, false);
  assert.equal(legacyStage4False.release_date, null);

  const modernRemedialOnly = utils.normalizeCustodyEvidence({
    stage_4_release_verified: true,
    release_verified: false,
    release_date: '2025-05-29',
  });
  assert.equal(modernRemedialOnly.stage_4_release_verified, true);
  assert.equal(modernRemedialOnly.release_verified, false);
  assert.equal(modernRemedialOnly.release_date, null);

  const legacyReleaseOnly = utils.normalizeCustodyEvidence({
    release_verified: true,
  });
  assert.equal(legacyReleaseOnly.stage_4_release_verified, true);
  assert.equal(legacyReleaseOnly.release_verified, true);
});

/* ============================================================================
   2. PR #307: quorum_stale precedence, editorial_review_count fallback, copy alignment
   ============================================================================ */

test('PR #307: reproduction_summary.quorum_stale takes precedence over outer quorum_stale and partial summary preserves editorial_review_count', () => {
  const freshAfterReverify = client.normalizeFinding({
    id: 'f-stale-precedence',
    status: 'verified',
    quorum_stale: true,
    reproduction_summary: {
      computational_confirm_count: 3,
      required_quorum: 3,
      quorum_stale: false,
    },
  });
  assert.equal(freshAfterReverify.quorum_stale, false);
  assert.equal(freshAfterReverify.reproduction_summary?.quorum_stale, false);
  assert.equal(review.findingReview(freshAfterReverify).stale, false);

  // Also test direct findingReview with mismatched outer/summary fields
  assert.equal(
    review.findingReview({
      status: 'corrected',
      quorum_stale: true,
      reproduction_summary: { computational_confirm_count: 3, required_quorum: 3, quorum_stale: false },
    }).stale,
    false,
  );

  // Fallback to outer quorum_stale when summary omits it
  const outerStale = client.normalizeFinding({
    id: 'f-outer-stale',
    status: 'corrected',
    quorum_stale: true,
    reproduction_summary: { computational_confirm_count: 2, required_quorum: 3 },
  });
  assert.equal(outerStale.quorum_stale, true);
  assert.equal(review.findingReview(outerStale).stale, true);

  // Partial reproduction_summary must not clobber top-level editorial_review_count to 0
  const withTopLevelEditorial = client.normalizeFinding({
    id: 'f-top-editorial',
    editorial_review_count: 2,
    reproduction_summary: { computational_confirm_count: 1, required_quorum: 3 },
  });
  assert.equal(withTopLevelEditorial.reproduction_summary?.editorial_review_count, 2);

  // Partial reproduction_summary falls back to editorial verifications when present
  const withEditorialVote = client.normalizeFinding({
    id: 'f-vote-editorial',
    reproduction_summary: { computational_confirm_count: 1, required_quorum: 3 },
    verifications: [{ verdict: 'confirm', review_kind: 'editorial_review', verifier_handle: 'ed1' }],
  });
  assert.equal(withEditorialVote.reproduction_summary?.editorial_review_count, 1);

  // Partial reproduction_summary without top-level or votes stays undefined instead of clobbering to 0
  const emptyPartial = client.normalizeFinding({
    id: 'f-empty-partial',
    reproduction_summary: { computational_confirm_count: 1, required_quorum: 3 },
  });
  assert.equal(emptyPartial.reproduction_summary?.editorial_review_count, undefined);
});

/* ============================================================================
   3. PR #308: api.getFindingDetail mission forwarding & safe string-boolean coercion
   ============================================================================ */

test('PR #308: getFindingDetail forwards outer raw.mission on withheld findings and avoids Boolean("false") coercion', async () => {
  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () =>
      makeJsonResponse({
        finding: {
          id: 'f-withheld-env',
          status: 'quarantined',
          title: 'secret-text',
          summary: 'secret-text',
          is_demo_sample: 'false',
        },
        mission: {
          id: 42,
          slug: 'custody-audit',
          pillar: 'justice',
        },
      });
    const withheld = await client.api.getFindingDetail('f-withheld-env');
    assert.equal(withheld.quarantined, true);
    assert.equal(withheld.mission_id, 42);
    assert.equal(withheld.mission_slug, 'custody-audit');
    assert.equal(withheld.pillar, 'justice');
    assert.equal(withheld.is_demo_sample, false);
    assert.doesNotMatch(JSON.stringify(withheld), /secret-text/);

    // Explicit string "false" / "0" must NOT be coerced to true
    const live = client.normalizeFinding({
      id: 'f-string-false',
      status: 'verified',
      title: 'Live Public Record',
      quarantined: 'false',
      is_demo_sample: '0',
      quorum_stale: 'false',
      has_corrections: 'false',
      legal_lint_passed: 'false',
      has_rti_draft: '0',
    });
    assert.equal(live.quarantined, false);
    assert.equal(live.status, 'verified');
    assert.equal(live.title, 'Live Public Record');
    assert.equal(live.is_demo_sample, false);
    assert.equal(live.quorum_stale, false);
    assert.equal(live.has_corrections, false);
    assert.equal(live.legal_lint_passed, false);
    assert.equal(live.has_rti_draft, false);

    const draft = client.normalizeRtiDraft({
      status: 'draft',
      body_text: 'Section 6(1) request text',
      editorial_hold: 'false',
      filing_blocked: '0',
      is_preview: 'false',
      persisted: '0',
    });
    assert.equal(draft?.editorial_hold, false);
    assert.equal(draft?.filing_blocked, false);
    assert.equal(draft?.is_preview, false);
    assert.equal(draft?.persisted, false);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('PR #373: formatAssuranceStatus aligns legacy and canonical P6 status aliases with core parliament.rs', () => {
  for (const [raw, expectedKey] of [
    ['pending', 'pending'],
    ['p', 'pending'],
    ['in progress', 'pending'],
    ['in_progress', 'pending'],
    ['under consideration', 'pending'],
    ['under-consideration', 'pending'],
    ['not fulfilled', 'pending'],
    ['not_fulfilled', 'pending'],
    ['not_implemented', 'pending'],
    ['unfulfilled', 'pending'],
    ['unimplemented', 'pending'],
    ['overdue_pending', 'pending'],
    ['overdue_pending_assurance', 'pending'],
    ['partly_fulfilled', 'partly'],
    ['partially fulfilled', 'partly'],
    ['partially-implemented', 'partly'],
    ['partly_implemented_assurance', 'partly'],
    ['PARTLY IMPLEMENTED (PENDING)', 'partly'],
    ['implemented', 'fulfilled'],
    ['fulfilled', 'fulfilled'],
    ['fully-fulfilled', 'fulfilled'],
    ['delayed_or_unreadable_followup', 'fulfilled'],
    ['dropped', 'dropped'],
    ['dropped_without_fulfillment', 'dropped'],
    ['DROPPED (PENDING CONFIRMATION)', 'dropped'],
    ['withdrawn', 'dropped'],
    ['lapsed', 'dropped'],
    ['NOT PENDING', 'other'],
    ['DROP REQUEST PENDING', 'other'],
    ['unknown', 'other'],
  ]) {
    assert.equal(utils.formatAssuranceStatus(raw).key, expectedKey, `Expected ${raw} -> ${expectedKey}`);
  }
});
