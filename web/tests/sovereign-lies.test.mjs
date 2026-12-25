import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { assertRenderedA11y, loadWebModules, mountDom, renderHtml } from './helpers/renderHarness.mjs';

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

test('P8 project metadata helpers resolve slug, code, work type, pillar, WebMCP, and official scheme URLs', () => {
  assert.equal(utilsMod.projectCodeFor({ slug: 'sovereign-lies' }), 'P8');
  assert.equal(utilsMod.projectCodeFor({ methodology_code: 'P8' }), 'P8');
  assert.equal(utilsMod.pillarLabel('scheme'), 'Welfare & Social Audits');
  assert.equal(tagsMod.getWorkTypeTag('anomaly_scan', 'P8').label, 'Scheme promises');
  assert.equal(tagsMod.getWorkTypeTag(undefined, 'P8').id, 'sovereign_promises');
  assert.ok(utilsMod.METHODOLOGY_DESCRIPTIONS.P8?.name.includes('Sovereign Lies'));

  // Official Indian scheme/statutory hosts including RBI, IndiaBudget, IndiaCode, PFRDA, Sansad, PIB
  assert.equal(utilsMod.isOfficialGovUrl('https://www.rbi.org.in/commonperson/English/Scripts/FAQs.aspx?Id=1658'), true);
  assert.equal(utilsMod.isOfficialGovUrl('https://rbi.org.in/'), true);
  assert.equal(utilsMod.isOfficialGovUrl('https://www.indiabudget.gov.in/doc/Finance_Bill.pdf'), true);
  assert.equal(utilsMod.isOfficialGovUrl('https://www.indiacode.nic.in/'), true);
  assert.equal(utilsMod.isOfficialGovUrl('https://www.pfrda.org.in/'), true);
  assert.equal(utilsMod.isOfficialGovUrl('https://sansad.in/getFile/loksabhaquestions/annex/185/AU123.pdf'), true);
  assert.equal(utilsMod.isOfficialGovUrl('https://bucketapi.rajyasabha.digital/RSQ/267/AU123.pdf'), true);
  assert.equal(utilsMod.isOfficialGovUrl('https://rajyasabha.digital/'), true);
  assert.equal(utilsMod.isOfficialGovUrl('https://fake-rajyasabha.digital.example.com/q.pdf'), false);
  assert.equal(utilsMod.isOfficialGovUrl('http://bucketapi.rajyasabha.digital/insecure.pdf'), false);
  assert.equal(utilsMod.isOfficialGovUrl('https://fake-rbi.org.in.example.com/sgb'), false);
  assert.equal(utilsMod.isOfficialGovUrl('http://www.rbi.org.in/insecure'), false);

  // WebMCP tool manifest documents sovereign-lies and P8
  const getProjectTool = webmcpMod.WEBMCP_TOOL_MANIFEST.find((t) => t.name === 'get_project');
  const getJoinTool = webmcpMod.WEBMCP_TOOL_MANIFEST.find((t) => t.name === 'get_task_join_prompt');
  assert.match(getProjectTool.inputSchema.properties.slug.description, /sovereign-lies/);
  assert.match(getJoinTool.inputSchema.properties.methodology_code.description, /P8/);
});

test('extractSovereignLiesMetrics parses full SGB anchor payload and returns null for unrelated metrics', () => {
  const sgbExtracted = utilsMod.extractSovereignLiesMetrics({
    case_key: 'p8-union-sgb-anchor-0001',
    scheme_name: 'Sovereign Gold Bond (SGB) Scheme',
    scheme_slug: 'sovereign-gold-bond-scheme',
    tranche_or_phase: 'All 67 Tranches (2015-16 Series I to 2023-24 Series IV)',
    jurisdiction: 'Union of India',
    jurisdiction_level: 'union',
    state_or_ut: null,
    authority: 'Department of Economic Affairs, Ministry of Finance & RBI',
    authority_key: 'mof-dea-rbi',
    scheme_category: 'sovereign_bonds_small_savings',
    government_era_or_launch_year: '2015',
    launch_year: '2015',
    walkback_year: '2026',
    promise_date: '2015-10-30',
    promise_summary:
      'Original Gazette notification and Finance Act 2016 Sec 47(viic) exempted capital gains tax on redemption of SGBs by any individual holder at maturity.',
    promise_document_ref: 'Finance Act 2016 Sec 47(viic) & GoI Notification F.No.4(19)-W&M/2014',
    promise_excerpt: 'any transfer of Sovereign Gold Bond issued by the Reserve Bank of India by way of redemption, by an assessee being an individual',
    promise_locator: 'Section 47(viic)',
    promise_tokens_matched: ['Sovereign Gold Bond', 'redemption', '47(viic)'],
    walkback_date: '2026-02-01',
    walkback_summary:
      'Finance Bill / Finance Act 2026 Clause 35 restricted capital gains tax exemption on maturity redemption exclusively to original primary subscribers holding continuously until maturity.',
    walkback_document_ref: 'Union Budget 2026-27 Finance Bill Clause 35 / Memorandum',
    walkback_excerpt: 'subscribed to by an individual at the time of original issue and has been held continuously until redemption on maturity',
    walkback_locator: 'Clause 35, p. 22',
    walkback_tokens_matched: ['original issue', 'continuously', 'redemption on maturity'],
    days_from_promise_to_walkback: 3747,
    walkback_mechanism: 'retroactive_tax_reversal',
    retroactive_impact: 'retroactive_existing_holders',
    signal_category: 'retroactive_tax_reversal',
    verdict: 'flagged',
    triggered_rules: ['P8-RETROACTIVE-TAX-REVERSAL'],
    promised_metric: '0% LTCG on redemption for all individual holders',
    revised_metric: 'Exemption restricted to original primary subscribers only',
    metric_unit: 'tax_exemption_scope',
    affected_group: 'Secondary-market retail SGB holders',
    estimated_exposure_inr: null,
    exposure_basis: null,
    statutory_anchor: 'Income-tax Act 1961 Sec 47(viic); Finance Act 2026',
    secondary_role: 'walkback_document',
    is_sgb_anchor: true,
    is_anchor_case: true,
    as_of_date: '2026-11-28',
  });

  assert.ok(sgbExtracted);
  assert.equal(sgbExtracted.isSgbAnchor, true);
  assert.equal(sgbExtracted.daysFromPromiseToWalkback, 3747);
  assert.equal(sgbExtracted.walkbackMechanism, 'retroactive_tax_reversal');
  assert.equal(sgbExtracted.retroactiveImpact, 'retroactive_existing_holders');
  assert.deepEqual(sgbExtracted.promiseTokensMatched, ['Sovereign Gold Bond', 'redemption', '47(viic)']);
  assert.deepEqual(sgbExtracted.triggeredRules, ['P8-RETROACTIVE-TAX-REVERSAL']);
  assert.equal(utilsMod.extractSovereignLiesMetrics({ unrelated_key: 123 }), null);
});

const schemeFinding = {
  id: 'fnd-scheme-76',
  mission_slug: 'sovereign-lies',
  methodology_code: 'P8',
  title: 'Scheme changes',
  headline: 'Audit of a scheme',
  summary: 'Review of the published terms.',
  entity_name: 'Department',
  jurisdiction: 'Union of India',
  fiscal_year: '2024-25',
  monetary_exposure_inr: 60_000_000,
  severity: 'medium',
  status: 'peer_review',
  confirm_count: 0,
  required_quorum: 3,
  created_at: '2026-12-01T00:00:00Z',
  anomaly_metrics: {
    scheme_name: 'Savings plan',
    walkback_mechanism: 'midstream_benefit_cut',
    estimated_exposure_inr_verified: false,
    estimated_exposure_inr: 60_000_000,
    exposure_basis: 'SUPERSEDED-BASIS',
    days_from_promise_to_walkback: -17,
    is_sgb_anchor: true,
  },
};


test('API client normalizes P8 mission fallback code and 3 structured citation roles + secondary provenance', () => {
  const mission = clientMod.normalizeMission({
    slug: 'sovereign-lies',
    title: 'Sovereign Lies: launch promises vs. subsequent walk-backs across Indian schemes',
    methodology_code: 'P8',
    pillar: 'scheme',
    total_tasks: 1000,
    completed_tasks: 0,
    verified_findings_count: 0,
  });
  assert.equal(mission.project_code, 'P8');
  assert.equal(mission.pillar, 'scheme');

  const finding = clientMod.normalizeFinding({
    id: 'f-p8-sgb-1',
    methodology_code: 'P8',
    pillar: 'scheme',
    title: 'Sovereign Gold Bond (SGB): Sec 47(viic) maturity tax exemption restricted to primary subscribers',
    summary: 'Original launch terms exempted all individual holders; Finance Act 2026 restricted exemption to original primary subscribers.',
    monetary_exposure_inr: null,
    secondary_url: 'https://www.indiabudget.gov.in/doc/Finance_Bill.pdf',
    secondary_sha256: 'b'.repeat(64),
    citations: [
      {
        role: 'original_promise',
        title: 'Finance Act 2016 Sec 47(viic)',
        source_url: 'https://www.indiacode.nic.in/',
        sha256: 'a'.repeat(64),
        excerpt: 'Transfer of Sovereign Gold Bond by way of redemption by an individual.',
      },
      {
        role: 'subsequent_walkback',
        title: 'Finance Bill 2026 Clause 35',
        source_url: 'https://www.indiabudget.gov.in/doc/Finance_Bill.pdf',
        sha256: 'b'.repeat(64),
        excerpt: 'Subscribed to by an individual at the time of original issue and held continuously.',
      },
      {
        role: 'statutory_benchmark',
        title: 'Income-tax Act 1961 Sec 47(viic)',
        source_url: 'https://incometaxindia.gov.in/',
        excerpt: 'Statutory capital-gains redemption rule.',
      },
    ],
  });
  assert.equal(finding.citations.length, 3);
  assert.deepEqual(
    finding.citations.map((c) => c.role),
    ['original_promise', 'subsequent_walkback', 'statutory_benchmark'],
  );
  assert.equal(finding.provenance.secondary_url, 'https://www.indiabudget.gov.in/doc/Finance_Bill.pdf');
  assert.equal(finding.provenance.secondary_sha256, 'b'.repeat(64));
});
