import assert from 'node:assert/strict';
import test from 'node:test';
import { loadWebModules } from './helpers/renderHarness.mjs';

const mods = await loadWebModules([
  'src/utils.ts',
  'src/api/client.ts',
  'src/lib/tags.ts',
]);

const utilsMod = mods['src/utils.ts'];
const clientMod = mods['src/api/client.ts'];
const tagsMod = mods['src/lib/tags.ts'];

test('P6 project metadata helpers resolve slug, code, work type, pillar, and official Digital Sansad hosts', () => {
  assert.equal(utilsMod.projectCodeFor({ slug: 'parliaments-to-do-list' }), 'P6');
  assert.equal(utilsMod.projectCodeFor({ methodology_code: 'P6' }), 'P6');
  assert.equal(utilsMod.pillarLabel('parliament'), 'Parliament & RTI');
  assert.equal(tagsMod.getWorkTypeTag('anomaly_scan', 'P6').label, 'Parliament assurances');
  assert.ok(utilsMod.METHODOLOGY_DESCRIPTIONS.P6?.name.includes("Parliament's To-Do List"));

  // Digital Sansad hosts must be recognized as official government sources
  assert.equal(
    utilsMod.isOfficialGovUrl(
      'https://sansad.in/api_ls/govtAssurance/assurances?loksabha=18&session=7&qNo=544&qType=SQ&page=1&size=20&locale=en',
    ),
    true,
  );
  assert.equal(
    utilsMod.isOfficialGovUrl('https://eparlib.sansad.in/handle/123456789/1'),
    true,
  );
  assert.equal(utilsMod.isOfficialGovUrl('https://oams.nic.in/'), true);
  assert.equal(utilsMod.isOfficialGovUrl('https://evil-sansad.in/fake'), false);
  assert.equal(utilsMod.isOfficialGovUrl('http://sansad.in/insecure'), false);
});

test('formatAssuranceStatus and extractAssuranceMetrics parse Jhunjhunu-Fatehpur P6 payload cleanly', () => {
  assert.equal(utilsMod.formatAssuranceStatus('PENDING').key, 'pending');
  assert.equal(utilsMod.formatAssuranceStatus('FULLY IMPLEMENTED').key, 'fulfilled');
  assert.equal(utilsMod.formatAssuranceStatus('FIMP').key, 'fulfilled');
  assert.equal(utilsMod.formatAssuranceStatus('PARTLY IMPLEMENTED').key, 'partly');
  assert.equal(utilsMod.formatAssuranceStatus('DROPPED').key, 'dropped');

  const extracted = utilsMod.extractAssuranceMetrics({
    ministry: 'Road Transport and Highways',
    house: 'Lok Sabha',
    session: '7',
    assurance_ref: 'SQ-18/07/544',
    promise_date: '2026-04-02',
    recorded_status: 'pending',
    days_elapsed: 239,
    original_promise:
      '(a) to (c) The process for preparation of Detailed Project Report (DPR) for development of NH-11 from Jhunjhunu to Fatehpur to four-lanes has been initiated in January, 2026.',
    followup_answer:
      'No Implementation Statement has been laid on the Table of the Lok Sabha; Digital Sansad still lists SQ-18/07/544 as PENDING.',
    member: 'Shri Brijendra Singh Ola',
    minister: 'Shri Nitin Jairam Gadkari',
    signal_category: 'overdue_pending_assurance',
  });

  assert.ok(extracted);
  assert.equal(extracted.assuranceRef, 'SQ-18/07/544');
  assert.equal(extracted.daysElapsed, 239);
  assert.equal(extracted.recordedStatus, 'pending');
  assert.match(extracted.originalPromise, /Jhunjhunu to Fatehpur/);
  assert.match(extracted.followupAnswer, /No Implementation Statement/);

  assert.equal(utilsMod.extractAssuranceMetrics({ unrelated: 1 }), null);
});

test('API client normalizes P6 mission fallback code and citation role cleanly', () => {
  const mission = clientMod.normalizeMission({
    slug: 'parliaments-to-do-list',
    title: "Parliament's To-Do List",
    methodology_code: 'P6',
    pillar: 'parliament',
    total_tasks: 1000,
    completed_tasks: 0,
    verified_findings_count: 0,
  });
  assert.equal(mission.project_code, 'P6');
  assert.equal(mission.pillar, 'parliament');

  const finding = clientMod.normalizeFinding({
    id: 'f-p6-1',
    methodology_code: 'P6',
    title: 'Pending assurance SQ-18/07/544',
    summary: 'Original promise vs recorded status vs follow-up.',
    citations: [
      {
        role: 'original_promise',
        document: 'Original Promise',
        source_url: 'https://sansad.in/api_ls/govtAssurance/assurances?loksabha=18&session=7&qNo=544&qType=SQ&page=1&size=20&locale=en',
        printed_line: 'DPR initiated in January 2026.',
      },
    ],
  });
  assert.equal(finding.citations[0].role, 'original_promise');
  assert.equal(finding.citations[0].title, 'Original Promise');
  assert.equal(finding.citations[0].excerpt, 'DPR initiated in January 2026.');
});

