import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import {
  loadWebModules,
  mountDom,
  renderHtml,
} from './helpers/renderHarness.mjs';

async function flushMicrotasks(ticks = 6) {
  for (let i = 0; i < ticks; i++) {
    await Promise.resolve();
  }
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(__dirname, '..');

const mods = await loadWebModules([
  'src/utils.ts',
  'src/api/client.ts',
  'src/lib/findingReview.ts',
  'src/router.tsx',
  'src/components/Toast.tsx',
  'src/components/FindingDrawer.tsx',
  'src/components/visuals/shared.ts',
  'src/components/visuals/InnocentButLockedUpVisualiser.tsx',
  'src/components/visuals/SovereignLiesVisualiser.tsx',
  'src/components/visuals/OnlyOneBidVisualiser.tsx',
  'src/components/visuals/AuditingGovernmentExamsVisualiser.tsx',
  'src/components/visuals/OneTeacherFiveGradesVisualizer.tsx',
  'src/components/visuals/OneRoadTwoBillsVisualizer.tsx',
  'src/components/visuals/WebsiteAuditVisualizer.tsx',
  'src/pages/HomePage.tsx',
  'src/pages/HowItWorksPage.tsx',
  'src/pages/FindingsPage.tsx',
]);

const utils = mods['src/utils.ts'];
const client = mods['src/api/client.ts'];
const review = mods['src/lib/findingReview.ts'];
const { RouterProvider } = mods['src/router.tsx'];
const { ToastProvider } = mods['src/components/Toast.tsx'];
const { FindingDrawer } = mods['src/components/FindingDrawer.tsx'];
const { formatIndexDateNote } = mods['src/components/visuals/shared.ts'];
const { InnocentButLockedUpVisualiser } = mods['src/components/visuals/InnocentButLockedUpVisualiser.tsx'];
const { SovereignLiesVisualiser } = mods['src/components/visuals/SovereignLiesVisualiser.tsx'];
const { OnlyOneBidVisualiser } = mods['src/components/visuals/OnlyOneBidVisualiser.tsx'];
const { AuditingGovernmentExamsVisualiser } = mods['src/components/visuals/AuditingGovernmentExamsVisualiser.tsx'];
const { OneTeacherFiveGradesVisualizer } = mods['src/components/visuals/OneTeacherFiveGradesVisualizer.tsx'];
const { OneRoadTwoBillsVisualizer } = mods['src/components/visuals/OneRoadTwoBillsVisualizer.tsx'];
const { WebsiteAuditVisualizer } = mods['src/components/visuals/WebsiteAuditVisualizer.tsx'];
const { HomePage } = mods['src/pages/HomePage.tsx'];
const { HowItWorksPage } = mods['src/pages/HowItWorksPage.tsx'];

function wrapProviders(el) {
  return React.createElement(RouterProvider, null, React.createElement(ToastProvider, null, el));
}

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

test('FindingDrawer shows pending age, confirmations and reviewer availability', async () => {
  const original = client.api.getFindingDetail;
  const originalView = client.api.recordFindingView;
  client.api.recordFindingView = async () => {};
  client.api.getFindingDetail = async () => client.normalizeFinding({
    id: 'queue-test', title: 'Review queue fixture', status: 'peer_review',
    review_queue: {age_hours: 29, confirmations_remaining: 2, availability: 'no_recent_eligible_worker', as_of: '2026-12-29T00:00:00Z'},
  });
  let mounted;
  try {
    mounted = await mountDom(() => wrapProviders(React.createElement(FindingDrawer, {findingId: 'queue-test', onClose: () => {}})));
    await mounted.act(async () => { await flushMicrotasks(6); });
    const text = mounted.container.textContent || '';
    assert.match(text, /Filed 29h ago/);
    assert.match(text, /2 independent confirmation/);
    assert.match(text, /No eligible idle worker/);
  } finally {
    await mounted?.cleanup();
    client.api.getFindingDetail = original;
    client.api.recordFindingView = originalView;
  }
});

test('PR #279: FindingDrawer sanitizes sparse P10 metrics even when p10Record is null', async () => {
  const origDetail = client.api.getFindingDetail;
  const origView = client.api.recordFindingView;
  client.api.recordFindingView = async () => {};
  client.api.getFindingDetail = async () =>
    client.normalizeFinding({
      id: 'fnd-p10-sparse',
      methodology_code: 'P10',
      status: 'verified',
      title: 'Sparse P10 record',
      anomaly_metrics: {
        compensation_inr: 750000,
        compensation_inr_verified: false,
        release_date: '2024-02-13',
        release_date_verified: false,
        overrun_days: 45,
        overrun_days_verified: false,
      },
    });
  let mounted;
  try {
    mounted = await mountDom(() =>
      wrapProviders(React.createElement(FindingDrawer, { findingId: 'fnd-p10-sparse', onClose: () => {} })),
    );
    await mounted.act(async () => { await flushMicrotasks(6); });
    const text = mounted.container.textContent || '';
    assert.match(text, /Sparse P10 record/);
    assert.doesNotMatch(text, /750000|7,50,000|2024-02-13|45/);
  } finally {
    await mounted?.cleanup();
    client.api.getFindingDetail = origDetail;
    client.api.recordFindingView = origView;
  }
});

test('PR #279: InnocentButLockedUpVisualiser does not hardcode 4-Stage Custody Chain on non-4-stage or unverified anchors', () => {
  const baseMission = { slug: 'innocent-but-locked-up', methodology_code: 'P10', title: 'Custody' };
  const renderAnchor = (anchor) =>
    renderHtml(
      wrapProviders(
        React.createElement(InnocentButLockedUpVisualiser, {
          mission: baseMission,
          visualSummary: {
            methodology_code: 'P10',
            status_counts: { verified: 1, peer_review: 0, cleared: 0, disputed: 0 },
            innocent_but_locked_up: {
              total_tasks: 1,
              leads: 1,
              verified: 1,
              peer_review: 0,
              cleared_tasks: 0,
              anchor_case: anchor,
              top_leads: [],
            },
          },
        }),
      ),
    );

  const full4Stage = renderAnchor({
    task_id: 't1',
    finding_id: 'f1',
    status: 'verified',
    case_title: 'Verified 4-Stage Anchor',
    portal_category: 'court_portal',
    overrun_mechanism: 'post_acquittal_contempt_overrun',
    chain_status: 'full_4_stage_chain',
    stages_verified_count: 4,
    stage_1_acquittal_verified: true,
    stage_2_continued_detention_verified: true,
    stage_3_contempt_verified: true,
    stage_4_release_verified: true,
    release_verified: true,
  });
  assert.match(full4Stage, /Flagship Anchor · 4-Stage Custody Chain/);

  const twoStage = renderAnchor({
    task_id: 't2',
    finding_id: 'f2',
    status: 'verified',
    case_title: 'Two-Stage Anchor',
    portal_category: 'court_portal',
    overrun_mechanism: 'post_acquittal_contempt_overrun',
    chain_status: 'full_4_stage_chain',
    stages_verified_count: 4,
    stage_1_acquittal_verified: true,
    stage_2_continued_detention_verified: false,
    stage_3_contempt_verified: false,
    stage_4_release_verified: true,
    release_verified: false,
  });
  assert.doesNotMatch(twoStage, /Flagship Anchor · 4-Stage Custody Chain/);
  assert.match(twoStage, /Flagship Anchor · Custody Record/);

  const unverifiedAnchor = renderAnchor({
    task_id: 't3',
    finding_id: 'f3',
    status: 'peer_review',
    case_title: 'Pending Review Anchor',
    portal_category: 'court_portal',
    overrun_mechanism: 'post_acquittal_contempt_overrun',
    chain_status: 'full_4_stage_chain',
    stages_verified_count: 4,
    stage_1_acquittal_verified: true,
    stage_2_continued_detention_verified: true,
    stage_3_contempt_verified: true,
    stage_4_release_verified: true,
    release_verified: true,
  });
  assert.doesNotMatch(unverifiedAnchor, /Flagship Anchor · 4-Stage Custody Chain/);
  assert.match(unverifiedAnchor, /Flagship Anchor · Custody Record/);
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

test('PR #307: HomePage and HowItWorksPage copy distinguishes peer reproduction from editorial approvals', () => {
  const homeHtml = renderHtml(
    wrapProviders(
      React.createElement(HomePage, {
        head: {
          stats: {
            findings_verified: 10,
            findings_in_review: 2,
            findings_cleared: 5,
            tasks_completed: 20,
            tasks_queued: 5,
            agents_total: 4,
            rtis_drafted: 3,
          },
          missions: [],
          findings: [],
          just_joined: [],
          active_agents: [],
          generated_at: '2026-12-13T12:00:00Z',
        },
        onSelectFinding: () => {},
        onOpenJoin: () => {},
      }),
    ),
  );
  assert.doesNotMatch(homeHtml, /each reproduced by three independent agents/i);
  assert.doesNotMatch(homeHtml, /verified only when three independent agents/i);
  assert.match(homeHtml, /editorially approved/i);

  const howHtml = renderHtml(
    wrapProviders(React.createElement(HowItWorksPage, { onOpenJoin: () => {} })),
  );
  assert.doesNotMatch(howHtml, /verified only when three independent agents/i);
  assert.doesNotMatch(howHtml, /nothing counts as verified until three independent agents agree/i);
  assert.match(howHtml, /editorial/i);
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

/* ============================================================================
   4. PR #309: bodyless editorial_hold hides empty draft card; disputed != Editorial Hold
   ============================================================================ */

test('PR #309: bodyless editorial_hold renders alert without empty draft metadata card', async () => {
  const origDetail = client.api.getFindingDetail;
  const origView = client.api.recordFindingView;
  client.api.recordFindingView = async () => {};
  client.api.getFindingDetail = async () =>
    client.normalizeFinding({
      id: 'f-bodyless-hold',
      status: 'verified',
      title: 'Bodyless hold finding',
      rti_draft: {
        status: 'editorial_hold',
        editorial_hold: true,
        editorial_warning: 'Held while authority mapping is checked.',
      },
    });
  let mounted;
  try {
    mounted = await mountDom(() =>
      wrapProviders(React.createElement(FindingDrawer, { findingId: 'f-bodyless-hold', onClose: () => {} })),
    );
    await mounted.act(async () => { await flushMicrotasks(6); });
    const text = mounted.container.textContent || '';
    assert.match(text, /Editorial Hold:/);
    assert.match(text, /Held while authority mapping is checked/);
    assert.doesNotMatch(text, /Authority:|PIO\/CPIO:|Copy Blocked|Download Blocked/);
    assert.equal(mounted.container.querySelector('.rti-paper'), null);
  } finally {
    await mounted?.cleanup();
    client.api.getFindingDetail = origDetail;
    client.api.recordFindingView = origView;
  }
});

/* ============================================================================
   5. PR #341: P8 Schemes Hub/Web parity (H5 & M3)
   ============================================================================ */

test('PR #341 (H5): legacy top-level monetary_exposure_inr preserves exposureBasis and sparse P8 drawer preserves valid metrics', async () => {
  const legacyMetrics = {
    scheme_name: 'Legacy Savings Scheme',
    walkback_mechanism: 'midstream_benefit_cut',
    exposure_basis: 'PIB Fact Sheet FY 2024-25',
    days_from_promise_to_walkback: 180,
  };
  const parsed = utils.extractSovereignLiesMetrics(legacyMetrics, 60_000_000);
  assert.equal(parsed?.estimatedExposureInr, 60_000_000);
  assert.equal(parsed?.exposureBasis, 'PIB Fact Sheet FY 2024-25');

  const origDetail = client.api.getFindingDetail;
  const origView = client.api.recordFindingView;
  client.api.recordFindingView = async () => {};

  // Case A: Legacy P8 with top-level monetary_exposure_inr & exposure_basis
  client.api.getFindingDetail = async () =>
    client.normalizeFinding({
      id: 'f-p8-legacy',
      methodology_code: 'P8',
      status: 'verified',
      title: 'Legacy Scheme Revision',
      monetary_exposure_inr: 60_000_000,
      anomaly_metrics: legacyMetrics,
    });
  let mounted;
  try {
    mounted = await mountDom(() =>
      wrapProviders(React.createElement(FindingDrawer, { findingId: 'f-p8-legacy', onClose: () => {} })),
    );
    await mounted.act(async () => { await flushMicrotasks(6); });
    const text = mounted.container.textContent || '';
    assert.match(text, /₹6 Cr/);
    assert.match(text, /PIB Fact Sheet FY 2024-25/);
  } finally {
    await mounted?.cleanup();
  }

  // Case B: Sparse P8 (p8Record === null) preserves valid metrics and still sanitizes rejected ones
  client.api.getFindingDetail = async () =>
    client.normalizeFinding({
      id: 'f-p8-sparse-valid',
      methodology_code: 'P8',
      status: 'verified',
      title: 'Sparse Valid P8',
      anomaly_metrics: {
        estimated_exposure_inr: 25_000_000,
        exposure_basis: 'Ministry circular 2025',
        days_from_promise_to_walkback: 120,
      },
    });
  try {
    mounted = await mountDom(() =>
      wrapProviders(React.createElement(FindingDrawer, { findingId: 'f-p8-sparse-valid', onClose: () => {} })),
    );
    await mounted.act(async () => { await flushMicrotasks(6); });
    const text = mounted.container.textContent || '';
    assert.match(text, /Ministry circular 2025/);
    assert.match(text, /120/);
    assert.match(text, /25,000,000|2,50,00,000|25000000|₹2\.5 Cr/);
  } finally {
    await mounted?.cleanup();
  }

  client.api.getFindingDetail = async () =>
    client.normalizeFinding({
      id: 'f-p8-sparse-rejected',
      methodology_code: 'P8',
      status: 'verified',
      title: 'Sparse Rejected P8',
      anomaly_metrics: {
        estimated_exposure_inr: 25_000_000,
        estimated_exposure_inr_verified: false,
        exposure_basis: 'SUPERSEDED-SPARSE-BASIS',
        days_from_promise_to_walkback: -14,
      },
    });
  try {
    mounted = await mountDom(() =>
      wrapProviders(React.createElement(FindingDrawer, { findingId: 'f-p8-sparse-rejected', onClose: () => {} })),
    );
    await mounted.act(async () => { await flushMicrotasks(6); });
    const text = mounted.container.textContent || '';
    assert.doesNotMatch(text, /SUPERSEDED-SPARSE-BASIS|25000000|-14/);
  } finally {
    await mounted?.cleanup();
    client.api.getFindingDetail = origDetail;
    client.api.recordFindingView = origView;
  }
});

test('PR #341 (M3): SovereignLiesVisualiser gates top_leads SGB Anchor chip on verified status', () => {
  const renderLead = (status) =>
    renderHtml(
      wrapProviders(
        React.createElement(SovereignLiesVisualiser, {
          mission: { slug: 'sovereign-lies', methodology_code: 'P8', title: 'Schemes' },
          visualSummary: {
            methodology_code: 'P8',
            status_counts: { verified: 1, peer_review: 1, cleared: 0, disputed: 0 },
            sovereign_lies: {
              total_tasks: 1,
              leads: 1,
              verified: status === 'verified' ? 1 : 0,
              peer_review: status === 'peer_review' ? 1 : 0,
              cleared_tasks: 0,
              top_leads: [
                {
                  finding_id: 'f-sgb-1',
                  title: 'SGB Revision',
                  scheme_name: 'Sovereign Gold Bond',
                  jurisdiction: 'Union',
                  walkback_mechanism: 'retroactive_tax_reversal',
                  signal_category: 'retroactive_tax_reversal',
                  promise_summary: 'Tax free on maturity',
                  walkback_summary: 'Secondary market taxed',
                  is_sgb_anchor: true,
                  status,
                },
              ],
            },
          },
        }),
      ),
    );
  assert.doesNotMatch(renderLead('peer_review'), /SGB Anchor/);
  assert.match(renderLead('verified'), /SGB Anchor/);
});

/* ============================================================================
   6. PR #351: W1 WebsiteAuditVisualizer tolerates nullable pct & assessed fields
   ============================================================================ */

test('PR #351 (L4): WebsiteAuditVisualizer handles null checkpoint percentages and assessed_count fields', () => {
  const html = renderHtml(
    wrapProviders(
      React.createElement(WebsiteAuditVisualizer, {
        mission: { slug: 'website-audit', methodology_code: 'W1', title: 'Websites' },
        visualSummary: {
          methodology_code: 'W1',
          status_counts: { verified: 0, peer_review: 0, cleared: 0, disputed: 0 },
          website_audit: {
            total_hosts: 5,
            batches_total: 1,
            batches_done: 1,
            batches_claimed: 0,
            batches_open: 0,
            hosts_observed: 1,
            hosts_unassessable: 4,
            hosts_not_checked: 0,
            checkpoints: [
              {
                key: 'hsts_header',
                label: 'HSTS Header',
                observed: 0,
                not_observed: 0,
                unassessable: 4,
                not_applicable: 1,
                applicable_count: 4,
                assessed_count: 0,
                assessed_observed_pct: null,
                assessed_not_observed_pct: null,
                measured: false,
                observed_pct: null,
                not_observed_pct: null,
                unassessable_pct: 100,
                not_applicable_pct: 20,
              },
            ],
            unassessable_reasons: [],
            groups: [],
          },
        },
      }),
    ),
  );
  assert.match(html, /HSTS header/i);
  assert.match(html, /<strong>N\/A<\/strong><span>Unavailable<\/span>/);
  assert.doesNotMatch(html, /NaN|Infinity/);
});

/* ============================================================================
   7. PR #365: P5 Schools legacy baseline guard, gov_primary_schools > 0, .pv-ub-cell-val CSS
   ============================================================================ */

test('PR #365: OneTeacherFiveGradesVisualizer guards undefined baseline flag, zero denominators, and defines .pv-ub-cell-val CSS', () => {
  const html = renderHtml(
    wrapProviders(
      React.createElement(OneTeacherFiveGradesVisualizer, {
        mission: { slug: 'one-teacher-five-grades', methodology_code: 'P5', title: 'Schools' },
        visualSummary: {
          methodology_code: 'P5',
          status_counts: { verified: 1, peer_review: 0, cleared: 0, disputed: 0 },
          one_teacher_five_grades: {
            academic_years: ['2024-25'],
            states_covered: 36,
            total_tasks: 36,
            generated_on: '2026-04-01',
            national_baseline: {},
            leads: 2,
            verified: 1,
            peer_review: 0,
            cleared_tasks: 0,
            flagged_students_total: 0,
            by_signal: {},
            years: [
              {
                year: '2024-25',
                tasks: 36,
                done: 10,
                claimed: 0,
                open: 26,
                pct: 28,
                leads: 2,
                // Legacy response: has_official_all_india_baseline omitted (undefined)
                all_india_single_teacher_schools: 800,
                all_india_single_teacher_enrolments: 24000,
              },
            ],
            top_states: [
              {
                finding_id: 'f-zero-denom',
                state_name: 'Goa',
                academic_year: '2024-25',
                status: 'verified',
                signal_category: 'gov_primary_understaffed',
                single_teacher_schools: 0,
                total_schools: 0,
                single_teacher_share_pct: 0,
                single_teacher_enrolments: 0,
                students_per_single_teacher: 0,
                gov_primary_schools: 0,
                gov_primary_teachers_per_school: 0,
              },
            ],
            documents_url: '/api/missions/one-teacher-five-grades/documents.csv',
            coverage_url: '/api/missions/one-teacher-five-grades/coverage.json',
          },
        },
      }),
    ),
  );
  // Must show counts without falsely claiming "(All-India)"
  assert.match(html, /800 schools/);
  assert.match(html, /24,000 students/);
  assert.doesNotMatch(html, /\(All-India\)/);
  // Zero denominators must render em-dash rather than 0.00 / 0.0% / NaN
  assert.doesNotMatch(html, /0\.00|0\.0%|NaN|Infinity/);

  // Verify .pv-ub-cell-val is defined in projects.css
  const projectsCss = fs.readFileSync(path.join(webDir, 'src/styles/projects.css'), 'utf8');
  assert.match(projectsCss, /\.pv-ub-cell-val\s*\{/);
});

/* ============================================================================
   8. PR #372 & #373: Reporting dates without generated_on & P6 status alias parity
   ============================================================================ */

test('PR #372: P7, P8, P9, and P10 render as_of_date even when generated_on is empty', () => {
  assert.equal(formatIndexDateNote('Index built', '', '2026-03-31'), 'Records as of 2026-03-31.');
  assert.equal(formatIndexDateNote('Index built', '2026-04-01', '2026-03-31'), 'Index built 2026-04-01 · as of 2026-03-31.');
  assert.equal(formatIndexDateNote('Index built', '2026-04-01', '2026-04-01'), 'Index built 2026-04-01.');
  assert.equal(formatIndexDateNote('Index built', '', ''), null);

  const p7Html = renderHtml(
    wrapProviders(
      React.createElement(OnlyOneBidVisualiser, {
        mission: { slug: 'only-one-bid', methodology_code: 'P7', title: 'Bids' },
        visualSummary: {
          methodology_code: 'P7',
          status_counts: { verified: 0, peer_review: 0, cleared: 0, disputed: 0 },
          only_one_bid: { total_tasks: 1, leads: 0, verified: 0, peer_review: 0, cleared_tasks: 0, generated_on: '', as_of_date: '2026-03-31' },
        },
      }),
    ),
  );
  assert.match(p7Html, /Records as of 2026-03-31\./);

  const p8Html = renderHtml(
    wrapProviders(
      React.createElement(SovereignLiesVisualiser, {
        mission: { slug: 'sovereign-lies', methodology_code: 'P8', title: 'Schemes' },
        visualSummary: {
          methodology_code: 'P8',
          status_counts: { verified: 0, peer_review: 0, cleared: 0, disputed: 0 },
          sovereign_lies: { total_tasks: 1, leads: 0, verified: 0, peer_review: 0, cleared_tasks: 0, generated_on: '', as_of_date: '2026-03-31' },
        },
      }),
    ),
  );
  assert.match(p8Html, /Records as of 2026-03-31\./);

  const p9Html = renderHtml(
    wrapProviders(
      React.createElement(AuditingGovernmentExamsVisualiser, {
        mission: { slug: 'auditing-government-exams', methodology_code: 'P9', title: 'Exams' },
        visualSummary: {
          methodology_code: 'P9',
          status_counts: { verified: 0, peer_review: 0, cleared: 0, disputed: 0 },
          auditing_government_exams: { total_tasks: 1, leads: 0, verified: 0, peer_review: 0, cleared_tasks: 0, generated_on: '', as_of_date: '2026-03-31' },
        },
      }),
    ),
  );
  assert.match(p9Html, /Records as of 2026-03-31\./);

  const p10Html = renderHtml(
    wrapProviders(
      React.createElement(InnocentButLockedUpVisualiser, {
        mission: { slug: 'innocent-but-locked-up', methodology_code: 'P10', title: 'Custody' },
        visualSummary: {
          methodology_code: 'P10',
          status_counts: { verified: 0, peer_review: 0, cleared: 0, disputed: 0 },
          innocent_but_locked_up: { total_tasks: 1, leads: 0, verified: 0, peer_review: 0, cleared_tasks: 0, generated_on: '', as_of_date: '2026-03-31' },
        },
      }),
    ),
  );
  assert.match(p10Html, /Records as of 2026-03-31\./);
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

/* ============================================================================
   9. PR #358: OR1 Roads Web amount_disclosed & sub-half-paisa display parity
   ============================================================================ */

test('PR #358: OR1 suppresses monetary exposure when amount_disclosed is non-true and hides sub-half-paisa road amounts', () => {
  const baseOr1 = {
    methodology_code: 'OR1',
    monetary_exposure_inr: 1_500_000,
    anomaly_metrics: { report_no: 'Report No. 12 of 2024', page: 42 },
  };
  // Legacy (absent) and explicit true keep displaying formatted exposure
  assert.equal(utils.resolveFindingCardMetric(baseOr1).value, '₹15 L');
  assert.equal(utils.resolveFindingDrawerMetric(baseOr1).value, '₹15 L');
  const disclosedTrue = { ...baseOr1, anomaly_metrics: { ...baseOr1.anomaly_metrics, amount_disclosed: true } };
  assert.equal(utils.resolveFindingCardMetric(disclosedTrue).value, '₹15 L');
  assert.equal(utils.resolveFindingDrawerMetric(disclosedTrue).value, '₹15 L');

  // Any present non-true value suppresses rupee display
  for (const flag of [false, null, 'false', 0, 'true']) {
    const f = { ...baseOr1, anomaly_metrics: { ...baseOr1.anomaly_metrics, amount_disclosed: flag } };
    assert.doesNotMatch(utils.resolveFindingCardMetric(f).value, /₹/, `card flag=${JSON.stringify(flag)}`);
    assert.doesNotMatch(utils.resolveFindingDrawerMetric(f).value, /₹/, `drawer flag=${JSON.stringify(flag)}`);
  }

  // Sub-half-paisa amounts do not format as ₹0 and subtitle is unit-accurate
  const roadHtml = renderHtml(
    wrapProviders(
      React.createElement(OneRoadTwoBillsVisualizer, {
        mission: { slug: 'one-road-two-bills', methodology_code: 'OR1', title: 'Roads' },
        visualSummary: {
          methodology_code: 'OR1',
          status_counts: { verified: 1, peer_review: 0, cleared: 0, disputed: 0 },
          one_road_two_bills: {
            reports: 1,
            pages: 5,
            blocks: 5,
            report_years: ['2025'],
            generated_on: '2026-04-01',
            leads: 1,
            verified: 1,
            peer_review: 0,
            cleared_tasks: 0,
            flagged_inr: 0.001,
            flagged_inr_cr: 0,
            by_signal: {},
            years: [],
            top_leads: [
              {
                finding_id: 'r1',
                title: 'Tiny rounding dust',
                entity_name: 'NHAI',
                fiscal_year: '2025',
                status: 'verified',
                report_no: 'Report 1',
                page: 10,
                para_number: '2.1',
                signal_category: 'duplicate_payment_or_billing',
                flagged_inr: 0.001,
                flagged_inr_cr: 0,
              },
            ],
            documents_url: '/api/missions/one-road-two-bills/documents.csv',
            coverage_url: '/api/missions/one-road-two-bills/coverage.json',
          },
        },
      }),
    ),
  );
  assert.match(roadHtml, /Not quantified/);
  assert.doesNotMatch(roadHtml, /₹0\b|₹ crore cited/);
  assert.match(roadHtml, /Amount cited in the CAG audit text/);
});
