import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { loadWebModules } from './helpers/renderHarness.mjs';

const mods = await loadWebModules([
  'src/utils.ts',
  'src/router.tsx',
  'src/components/Toast.tsx',
  'src/api/client.ts',
  'src/lib/tags.ts',
  'src/lib/webmcp.ts',
]);

const utilsMod = mods['src/utils.ts'];
const clientMod = mods['src/api/client.ts'];
const tagsMod = mods['src/lib/tags.ts'];
const webmcpMod = mods['src/lib/webmcp.ts'];

test('P10 project metadata helpers resolve slug, code, work type, justice pillar, WebMCP, and official court/prison URLs', () => {
  assert.equal(utilsMod.projectCodeFor({ slug: 'innocent-but-locked-up' }), 'P10');
  assert.equal(utilsMod.projectCodeFor({ methodology_code: 'P10' }), 'P10');
  assert.equal(utilsMod.pillarLabel('justice'), 'Courts & Custody');
  assert.equal(tagsMod.getWorkTypeTag('anomaly_scan', 'P10').label, 'Custody and release');
  assert.equal(tagsMod.getWorkTypeTag(undefined, 'P10').id, 'custody_overrun');
  assert.ok(utilsMod.METHODOLOGY_DESCRIPTIONS.P10?.name.includes('Innocent But Locked Up'));

  // Official court, prison, NHRC, NALSA, Parliament & ministry URLs
  assert.equal(utilsMod.isOfficialGovUrl('https://www.sci.gov.in/'), true);
  assert.equal(utilsMod.isOfficialGovUrl('https://api.sci.gov.in/supremecourt/2024/order.pdf'), true);
  assert.equal(utilsMod.isOfficialGovUrl('https://eprisons.nic.in/'), true);
  assert.equal(utilsMod.isOfficialGovUrl('https://nhrc.nic.in/press-release'), true);
  assert.equal(utilsMod.isOfficialGovUrl('https://nalsa.gov.in/'), true);
  assert.equal(utilsMod.isOfficialGovUrl('https://www.allahabadhighcourt.in/'), true);
  assert.equal(utilsMod.isOfficialGovUrl('https://dslsa.org/'), true);
  assert.equal(utilsMod.isOfficialGovUrl('https://jhalsa.org/'), true);
  assert.equal(utilsMod.isOfficialGovUrl('https://pshrc.net/'), true);
  assert.equal(utilsMod.isOfficialGovUrl('https://delhihighcourt.nic.in/'), true);
  assert.equal(utilsMod.isOfficialGovUrl('https://sansad.in/getFile/loksabhaquestions/annex/18/AU1.pdf'), true);
  assert.equal(utilsMod.isOfficialGovUrl('https://indian-supreme-court-judgments.s3.amazonaws.com/data/pdf/year=2025/a.pdf'), false);
  assert.equal(utilsMod.isOfficialGovUrl('https://fake-allahabadhighcourt.in.example.com/order.pdf'), false);
  assert.equal(utilsMod.isOfficialGovUrl('https://fake-dslsa.org.example.com/order.pdf'), false);
  assert.equal(utilsMod.isOfficialGovUrl('http://www.sci.gov.in/insecure.pdf'), false);

  // WebMCP tool manifest documents innocent-but-locked-up and P10
  const getProjectTool = webmcpMod.WEBMCP_TOOL_MANIFEST.find((t) => t.name === 'get_project');
  const getJoinTool = webmcpMod.WEBMCP_TOOL_MANIFEST.find((t) => t.name === 'get_task_join_prompt');
  assert.match(getProjectTool.inputSchema.properties.slug.description, /innocent-but-locked-up/);
  assert.match(getJoinTool.inputSchema.properties.methodology_code.description, /P10/);
});

test('extractInnocentButLockedUpMetrics parses full 4-stage anchor payload and returns null for unrelated metrics', () => {
  const extracted = utilsMod.extractInnocentButLockedUpMetrics({
    case_key: 'p10-court-2025-anchor-0001',
    case_title: 'Post-Acquittal Detention Contempt Review — District Jail Compliance',
    portal_category: 'court_portal',
    court_tier: 'high_court',
    state_ut: 'Uttar Pradesh',
    jurisdiction: 'State:Uttar Pradesh',
    year: 2025,
    document_date: '2025-06-18',
    document_ref: 'Contempt Application (Civil) No. 1234/2025',
    overrun_mechanism: 'post_acquittal_contempt_overrun',
    signal_category: 'post_acquittal_contempt_overrun',
    verdict: 'flagged_custody_overrun',
    triggered_rules: ['P10-POST-ACQUITTAL-CONTEMPT-OVERRUN'],
    stages_verified_count: 4,
    chain_status: 'full_4_stage_chain',
    stage_1_acquittal_verified: true,
    acquittal_order_date: '2025-05-01',
    acquittal_court: 'High Court of Judicature at Allahabad',
    acquittal_case_number: 'Criminal Appeal No. 410/2023',
    acquittal_order_type: 'acquittal',
    acquittal_quote: 'The appellant is acquitted of all charges and directed to be released forthwith.',
    stage_2_continued_detention_verified: true,
    prison_name: 'District Jail, Ghaziabad',
    custody_authority: 'Superintendent, District Jail',
    non_release_reason: 'Delay in electronic warrant verification despite FASTER transmission.',
    overrun_days: 28,
    overrun_window: '2025-05-01 to 2025-05-29',
    stage_3_contempt_verified: true,
    contempt_case_number: 'Contempt Application (Civil) No. 1234/2025',
    contempt_court: 'High Court of Judicature at Allahabad',
    contempt_filing_date: '2025-05-20',
    contempt_order_date: '2025-06-18',
    contempt_quote: 'Personal appearance of the Jail Superintendent directed; contempt notice issued.',
    stage_4_release_verified: true,
    release_date: '2025-05-29',
    release_verified: true,
    compensation_inr: 500000,
    judicial_direction_summary: 'Ordered Rs 5 lakh compensation and statewide FASTER release audit.',
    custody_order_excerpt: 'Acquitted of all charges; release warrant transmitted electronically.',
    custody_order_locator: 'Page 4, Para 12',
    custody_order_tokens_matched: ['acquitted', 'release forthwith', 'FASTER'],
    contempt_or_outcome_excerpt: 'Detainee released on 29.05.2025 following contempt notice; compensation awarded.',
    contempt_or_outcome_locator: 'Page 7, Para 19',
    contempt_or_outcome_tokens_matched: ['contempt', 'released', 'compensation'],
    statutory_anchor: 'Constitution of India Art. 21; Contempt of Courts Act 1971',
    is_anchor_case: true,
    as_of_date: '2026-11-28',
  });

  assert.ok(extracted);
  assert.equal(extracted.isAnchorCase, true);
  assert.equal(extracted.stagesVerifiedCount, 4);
  assert.equal(extracted.chainStatus, 'full_4_stage_chain');
  assert.equal(extracted.overrunDays, 28);
  assert.equal(extracted.compensationInr, 500000);
  assert.equal(extracted.releaseVerified, true);
  assert.deepEqual(extracted.triggeredRules, ['P10-POST-ACQUITTAL-CONTEMPT-OVERRUN']);
  assert.equal(utilsMod.extractInnocentButLockedUpMetrics({ unrelated_key: 42 }), null);
});

const rejectedEvidence = {
  overrun_mechanism: 'post_acquittal_contempt_overrun',
  chain_status: 'full_4_stage_chain',
  stages_verified_count: 4,
  stage_1_acquittal_verified: true,
  stage_2_continued_detention_verified: false,
  stage_3_contempt_verified: false,
  stage_4_release_verified: true,
  release_verified: false,
  acquittal_order_date: '2024-01-13',
  acquittal_order_date_verified: false,
  release_date: '2024-02-13',
  release_date_verified: false,
  overrun_days: 31,
  overrun_days_verified: false,
  overrun_window: '31 days in custody',
  compensation_inr: 500000,
  compensation_inr_verified: false,
  contempt_case_number: 'WITHDRAWN-DOCKET',
};

test('API client normalizes P10 mission fallback code and 3 structured citation roles + secondary provenance', () => {
  const mission = clientMod.normalizeMission({
    slug: 'innocent-but-locked-up',
    title: 'Innocent But Locked Up: Post-Acquittal Custody Overruns & Contempt Compliance (2021–2026)',
    methodology_code: 'P10',
    pillar: 'justice',
    total_tasks: 1000,
    completed_tasks: 0,
    verified_findings_count: 0,
  });
  assert.equal(mission.project_code, 'P10');
  assert.equal(mission.pillar, 'justice');

  const finding = clientMod.normalizeFinding({
    id: 'f-p10-anchor-1',
    methodology_code: 'P10',
    pillar: 'justice',
    title: 'Post-Acquittal Custody Overrun Audited via High Court Contempt Record',
    summary: 'Primary court order documents acquittal, continued jail detention, contempt notice, and subsequent release.',
    monetary_exposure_inr: 500000,
    secondary_url: 'https://www.allahabadhighcourt.in/contempt_order.pdf',
    secondary_sha256: 'd'.repeat(64),
    citations: [
      {
        role: 'acquittal_and_custody_order',
        title: 'Criminal Appeal Acquittal Judgment',
        source_url: 'https://www.allahabadhighcourt.in/acquittal_order.pdf',
        sha256: 'c'.repeat(64),
        excerpt: 'The appellant is acquitted of all charges and directed to be released forthwith.',
      },
      {
        role: 'contempt_and_release_outcome',
        title: 'Contempt Petition Compliance Order',
        source_url: 'https://www.allahabadhighcourt.in/contempt_order.pdf',
        sha256: 'd'.repeat(64),
        excerpt: 'Detainee released following contempt proceedings; compensation directed.',
      },
      {
        role: 'statutory_benchmark',
        title: 'Constitution of India Article 21 & Contempt of Courts Act 1971',
        source_url: 'https://www.indiacode.nic.in/',
        excerpt: 'Personal liberty and compliance with judicial release orders.',
      },
    ],
  });
  assert.equal(finding.citations.length, 3);
  assert.deepEqual(
    finding.citations.map((c) => c.role),
    ['acquittal_and_custody_order', 'contempt_and_release_outcome', 'statutory_benchmark'],
  );
  assert.equal(finding.provenance.secondary_url, 'https://www.allahabadhighcourt.in/contempt_order.pdf');
  assert.equal(finding.provenance.secondary_sha256, 'd'.repeat(64));
});
