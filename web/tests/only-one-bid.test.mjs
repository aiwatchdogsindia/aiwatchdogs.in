import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { loadWebModules, webDir } from './helpers/renderHarness.mjs';

const mods = await loadWebModules([
  'src/utils.ts',
  'src/api/client.ts',
  'src/lib/tags.ts',
  'src/lib/webmcp.ts',
]);

const utilsMod = mods['src/utils.ts'];
const clientMod = mods['src/api/client.ts'];
const tagsMod = mods['src/lib/tags.ts'];
const webmcpMod = mods['src/lib/webmcp.ts'];

test('P7 project metadata helpers resolve slug, code, work type, pillar, WebMCP, and official procurement URLs', () => {
  assert.equal(utilsMod.projectCodeFor({ slug: 'only-one-bid' }), 'P7');
  assert.equal(utilsMod.projectCodeFor({ methodology_code: 'P7' }), 'P7');
  assert.equal(utilsMod.pillarLabel('procurement'), 'Procurement & Tenders');
  assert.equal(tagsMod.getWorkTypeTag('anomaly_scan', 'P7').label, 'Tender competition');
  assert.equal(tagsMod.getWorkTypeTag(undefined, 'P7').id, 'single_bid_procurement');
  assert.ok(utilsMod.METHODOLOGY_DESCRIPTIONS.P7?.name.includes('Only One Bid'));

  // Official Indian procurement portals must be recognized as official government hosts
  assert.equal(utilsMod.isOfficialGovUrl('https://eprocure.gov.in/eprocure/app'), true);
  assert.equal(utilsMod.isOfficialGovUrl('https://assamtenders.gov.in/nicgep/app'), true);
  assert.equal(utilsMod.isOfficialGovUrl('https://gem.gov.in/'), true);
  assert.equal(utilsMod.isOfficialGovUrl('https://etenders.gov.in/eprocure/app'), true);
  assert.equal(utilsMod.isOfficialGovUrl('https://fake-eprocure.example.com/tenders'), false);
  assert.equal(utilsMod.isOfficialGovUrl('http://assamtenders.gov.in/insecure'), false);

  // WebMCP tool manifest documents only-one-bid and P7
  const getProjectTool = webmcpMod.WEBMCP_TOOL_MANIFEST.find((t) => t.name === 'get_project');
  const getJoinTool = webmcpMod.WEBMCP_TOOL_MANIFEST.find((t) => t.name === 'get_task_join_prompt');
  assert.match(getProjectTool.inputSchema.properties.slug.description, /only-one-bid/);
  assert.match(getJoinTool.inputSchema.properties.methodology_code.description, /P7/);
});

test('formatCitationRoleLabel and extractOnlyOneBidMetrics parse P7 payloads with bid-count hygiene and separated values', () => {
  // resolveCitationHref prefers official landing/source URL for statutory_benchmark even when sha256 matches
  const primarySha = 'a'.repeat(64);
  assert.equal(
    utilsMod.resolveCitationHref(
      {
        role: 'statutory_benchmark',
        source_ref: 'https://raw.githubusercontent.com/org/repo/sha/all_tenders.csv',
        source_url: 'https://doe.gov.in/manuals',
        source_landing_page: 'https://doe.gov.in/general-financial-rules',
        sha256: primarySha,
      },
      primarySha,
    ),
    'https://doe.gov.in/general-financial-rules',
  );
  assert.equal(
    utilsMod.resolveCitationHref(
      {
        role: 'statutory_benchmark',
        source_ref: 'https://raw.githubusercontent.com/org/repo/sha/all_tenders.csv',
        source_url: 'https://doe.gov.in/manuals',
        sha256: primarySha,
      },
      primarySha,
    ),
    'https://doe.gov.in/manuals',
  );
  assert.equal(
    utilsMod.resolveCitationHref(
      {
        role: 'primary_tender',
        source_ref: 'https://data.open-contracting.org/en/publication/77/download?name=full.jsonl.gz',
        source_url: 'https://hptenders.gov.in/',
        sha256: primarySha,
      },
      primarySha,
    ),
    'https://data.open-contracting.org/en/publication/77/download?name=full.jsonl.gz',
  );

  assert.equal(utilsMod.formatCitationRoleLabel('primary_tender'), 'Primary Tender Record');
  assert.equal(utilsMod.formatCitationRoleLabel('repeat_winner_cohort'), 'Repeat-Winner Cohort');
  assert.equal(utilsMod.formatCitationRoleLabel('statutory_benchmark'), 'Statutory Benchmark');

  const extracted = utilsMod.extractOnlyOneBidMetrics({
    case_key: 'p7-bo-2021-00001',
    audit_mode: 'both',
    verdict: 'flagged',
    signal_category: 'single_bidder_repeat_winner',
    triggered_rules: ['P7-COMBINED-SB-RW', 'P7-SINGLE-QUALIFIED-AFTER-TECH-REJECTION'],
    portal: 'assamtenders.gov.in',
    authority: 'Public Works Roads Department, Assam',
    authority_key: 'assam-pwrd',
    jurisdiction: 'State:Assam',
    jurisdiction_level: 'state',
    tender_id: '2021_PWRD_24109_1',
    ocid: 'ocds-assam-2021-24109',
    tender_title: 'Strengthening of State Highway stretch Km 12–28',
    item_category: 'Civil Works',
    procurement_method: 'open',
    exemption_status: 'non_exempt',
    bids_received: 3,
    technically_qualified_bids: 1,
    effective_bids: 1,
    single_bid_mechanism: 'single_qualified_after_rejection',
    bid_window_days: 10,
    publish_date: '2021-08-01',
    close_date: '2021-08-11',
    award_date: '2021-09-15',
    fiscal_year: 'FY2021-22',
    amount_type: 'awarded_contract_values',
    award_value_inr: 45_000_000,
    tender_estimate_inr: 46_200_000,
    winner_name: 'ABC Infra Projects Pvt Ltd',
    normalized_winner_key: 'abc infra projects',
    winner_total_wins: 7,
    winner_single_bid_wins: 4,
    winner_cohort_total_inr: 280_000_000,
    winner_share_by_count_pct: 38.9,
    winner_share_by_value_pct: 44.2,
    consecutive_win_streak: 4,
    authority_cohort_tenders: 18,
    authority_single_bid_rate_pct: 50.0,
    related_tender_ids: ['2021_PWRD_24109_1', '2021_PWRD_23901_1'],
    governing_instrument: 'Assam Public Procurement Rules & GFR 2017 R173(xx) benchmark',
    is_anchor_case: true,
  });

  assert.ok(extracted);
  assert.equal(extracted.bidsReceived, 3);
  assert.equal(extracted.technicallyQualifiedBids, 1);
  assert.equal(extracted.effectiveBids, 1);
  // Anti-double-counting: targetTenderValueInr MUST equal the target tender value, never cohort total
  assert.equal(extracted.targetTenderValueInr, 45_000_000);
  assert.equal(extracted.winnerCohortTotalInr, 280_000_000);
  assert.deepEqual(extracted.triggeredRules, [
    'P7-COMBINED-SB-RW',
    'P7-SINGLE-QUALIFIED-AFTER-TECH-REJECTION',
  ]);
  assert.equal(extracted.isAnchorCase, true);

  // Bid-count hygiene: strictly preserve 0 vs null
  const zeroBids = utilsMod.extractOnlyOneBidMetrics({
    tender_id: 'T-ZERO-1',
    bids_received: 0,
    technically_qualified_bids: null,
    effective_bids: 0,
  });
  assert.equal(zeroBids.bidsReceived, 0);
  assert.equal(zeroBids.technicallyQualifiedBids, null);
  assert.equal(zeroBids.effectiveBids, 0);

  assert.equal(utilsMod.extractOnlyOneBidMetrics({ unrelated_metric: 42 }), null);
});

test('API client normalizes P7 mission fallback code and 3 structured citation roles cleanly', () => {
  const mission = clientMod.normalizeMission({
    slug: 'only-one-bid',
    title: 'Only One Bid: single-bidder tenders and repeat-winner procurement patterns (2016–2026)',
    methodology_code: 'P7',
    pillar: 'procurement',
    total_tasks: 10000,
    completed_tasks: 0,
    verified_findings_count: 0,
  });
  assert.equal(mission.project_code, 'P7');
  assert.equal(mission.pillar, 'procurement');

  const finding = clientMod.normalizeFinding({
    id: 'f-p7-1',
    methodology_code: 'P7',
    pillar: 'procurement',
    title: 'Single-bidder repeat-winner procurement pattern at PWRD Assam',
    summary: 'Target tender drew 1 qualified bid; awardee holds 7 awards in cohort.',
    monetary_exposure_inr: 45_000_000,
    citations: [
      {
        role: 'primary_tender',
        title: 'OCDS Award Release 2021_PWRD_24109_1',
        source_url: 'https://assamtenders.gov.in/nicgep/app',
        sha256: 'a'.repeat(64),
        excerpt: 'Bids received: 3; technically qualified: 1; awarded to ABC Infra.',
      },
      {
        role: 'repeat_winner_cohort',
        title: 'PWRD Assam 2016–2026 Award Cohort',
        source_url: 'https://assamtenders.gov.in/nicgep/app',
        sha256: 'b'.repeat(64),
        excerpt: '7 distinct awards totalling Rs 28.0 Cr across FY2018-19 to FY2023-24.',
      },
      {
        role: 'statutory_benchmark',
        title: 'GFR 2017 Rule 173(xx) & CVC Single-Bid Guidelines',
        source_url: 'https://doe.gov.in/manuals',
        excerpt: 'Competition, fairness, and rate-reasonableness check for single-bid tenders.',
      },
    ],
  });
  assert.equal(finding.citations.length, 3);
  assert.deepEqual(
    finding.citations.map((c) => c.role),
    ['primary_tender', 'repeat_winner_cohort', 'statutory_benchmark'],
  );
  assert.equal(finding.citations[0].sha256, 'a'.repeat(64));
});
