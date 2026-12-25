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

test('P9 project metadata helpers resolve slug, code, work type, pillar, WebMCP, and official Indian exam agency URLs', () => {
  assert.equal(utilsMod.projectCodeFor({ slug: 'auditing-government-exams' }), 'P9');
  assert.equal(utilsMod.projectCodeFor({ methodology_code: 'P9' }), 'P9');
  assert.equal(utilsMod.pillarLabel('audit'), 'CAG & PAC Audits');
  assert.equal(tagsMod.getWorkTypeTag('anomaly_scan', 'P9').label, 'Exam conduct');
  assert.equal(tagsMod.getWorkTypeTag(undefined, 'P9').id, 'exam_conduct');
  assert.ok(utilsMod.METHODOLOGY_DESCRIPTIONS.P9?.name.includes('Auditing Government Exams'));

  // Official Indian exam conducting bodies & parliamentary portals
  const officialUrls = [
    'https://nta.ac.in/Download/Notice/Notice_20240619225242.pdf',
    'https://exams.nta.ac.in/UGC-NET/images/public-notice.pdf',
    'https://upsc.gov.in/sites/default/files/ExamCal-2024.pdf',
    'https://ssc.gov.in/api/attachment/uploads/masterData/NoticeBoards/notice.pdf',
    'https://ssc.nic.in/Portal/Notices',
    'https://natboard.edu.in/viewNotice.php?Nid=123',
    'https://nbe.edu.in/',
    'https://www.aiimsexams.ac.in/',
    'https://www.ibps.in/',
    'https://sbi.co.in/web/careers',
    'https://afcat.cdac.in/AFCAT/',
    'https://www.ugc.ac.in/',
    'https://csirhrdg.res.in/',
    'https://sansad.in/getFile/loksabhaquestions/annex/185/AU999.pdf',
    'https://bucketapi.rajyasabha.digital/RSQ/267/AU456.pdf',
    'https://static.pib.gov.in/WriteReadData/specificdocs/documents/2024/jun/doc.pdf',
    'https://uppsc.up.nic.in/',
    'https://bpsc.bih.nic.in/',
  ];
  for (const url of officialUrls) {
    assert.equal(utilsMod.isOfficialGovUrl(url), true, `Expected official host: ${url}`);
  }

  // Non-official / insecure / spoofed hosts must return false
  const nonOfficialUrls = [
    'http://nta.ac.in/insecure.pdf',
    'https://fake-nta.ac.in.example.com/notice.pdf',
    'https://fake-natboard.edu.in.attacker.org/doc.pdf',
    'https://prsindia.org/billtrack/public-examinations-bill-2024',
    'https://news.example.com/exam-update',
  ];
  for (const url of nonOfficialUrls) {
    assert.equal(utilsMod.isOfficialGovUrl(url), false, `Expected non-official host: ${url}`);
  }

  // WebMCP tool manifest documents auditing-government-exams and P9
  const getProjectTool = webmcpMod.WEBMCP_TOOL_MANIFEST.find((t) => t.name === 'get_project');
  const getJoinTool = webmcpMod.WEBMCP_TOOL_MANIFEST.find((t) => t.name === 'get_task_join_prompt');
  assert.match(getProjectTool.inputSchema.properties.slug.description, /auditing-government-exams/);
  assert.match(getJoinTool.inputSchema.properties.methodology_code.description, /P9/);
});

test('extractAuditingGovernmentExamsMetrics parses full P9 UGC-NET June 2024 payload and returns null for unrelated metrics', () => {
  const extracted = utilsMod.extractAuditingGovernmentExamsMetrics({
    case_key: 'p9-union-ugc-net-june-2024-0001',
    verdict: 'flagged_disruption',
    signal_category: 'cancelled_after_conduct',
    triggered_rules: ['P9-CANCELLED-AFTER-CONDUCT'],
    exam_name: 'UGC-NET June 2024',
    exam_slug: 'ugc-net-june-2024',
    cycle_or_stage: 'June 2024 Cycle (Pen-and-Paper OMR)',
    exam_year: 2024,
    jurisdiction: 'Union of India',
    jurisdiction_level: 'union',
    state_or_ut: null,
    authority: 'National Testing Agency (NTA)',
    authority_key: 'nta',
    authority_type: 'central_testing_agency',
    exam_category: 'teaching_and_faculty',
    scheduled_date: '2024-06-18',
    actual_or_event_date: '2024-06-19',
    delay_days: 64,
    disruption_type: 'cancelled_after_conduct',
    disruption_reason_category: 'paper_integrity_compromise',
    students_took_exam_before_cancellation: true,
    schedule_summary: 'NTA conducted UGC-NET June 2024 across 317 cities on 18 June 2024 in OMR mode.',
    schedule_document_ref: 'NTA Public Notice dated 18.06.2024',
    schedule_excerpt: 'National Testing Agency conducted the UGC-NET June 2024 Examination on 18 June 2024.',
    schedule_locator: 'Page 1, Para 1',
    schedule_tokens_matched: ['UGC-NET June 2024', '18 June 2024'],
    outcome_summary: 'Ministry of Education cancelled the examination on 19 June 2024 following I4C integrity inputs and ordered a fresh exam.',
    outcome_document_ref: 'MoE / PIB Press Release dated 19.06.2024',
    outcome_excerpt: 'Government has decided to cancel the UGC-NET June 2024 Examination and conduct a fresh examination.',
    outcome_locator: 'Release ID 2026752',
    outcome_tokens_matched: ['cancel', 'UGC-NET June 2024', 'fresh examination'],
    affected_candidates_count: 908580,
    affected_candidates_basis: 'PIB Press Release (9.08 lakh candidates appeared on 18 June 2024)',
    statutory_anchor: 'Public Examinations (Prevention of Unfair Means) Act, 2024',
    secondary_role: 'outcome_document',
    is_anchor_case: true,
    as_of_date: '2026-11-28',
    source_locator: 'Page 1',
  });

  assert.ok(extracted);
  assert.equal(extracted.examName, 'UGC-NET June 2024');
  assert.equal(extracted.examYear, 2024);
  assert.equal(extracted.disruptionType, 'cancelled_after_conduct');
  assert.equal(extracted.studentsTookExamBeforeCancellation, true);
  assert.equal(extracted.delayDays, 64);
  assert.equal(extracted.affectedCandidatesCount, 908580);
  assert.equal(extracted.isAnchorCase, true);
  assert.deepEqual(extracted.scheduleTokensMatched, ['UGC-NET June 2024', '18 June 2024']);
  assert.deepEqual(extracted.outcomeTokensMatched, ['cancel', 'UGC-NET June 2024', 'fresh examination']);
  assert.deepEqual(extracted.triggeredRules, ['P9-CANCELLED-AFTER-CONDUCT']);

  assert.equal(utilsMod.extractAuditingGovernmentExamsMetrics({ unrelated: true }), null);
});

test('API client normalizes P9 mission fallback code and 3 structured citation roles + secondary provenance', () => {
  const mission = clientMod.normalizeMission({
    slug: 'auditing-government-exams',
    title: 'Auditing Government Exams: 3-year schedule vs. conduct audit across India',
    methodology_code: 'P9',
    pillar: 'audit',
    total_tasks: 1000,
    completed_tasks: 0,
    verified_findings_count: 0,
  });
  assert.equal(mission.project_code, 'P9');
  assert.equal(mission.pillar, 'audit');
  assert.equal(typeof clientMod.api.getAuditingGovernmentExamsSummary, 'function');

  const finding = clientMod.normalizeFinding({
    id: 'f-p9-ugc-net-1',
    methodology_code: 'P9',
    pillar: 'audit',
    title: 'UGC-NET June 2024 cancelled after conduct',
    summary: 'Conducted on 18 June 2024 and cancelled on 19 June 2024 following integrity inputs.',
    monetary_exposure_inr: null,
    secondary_url: 'https://static.pib.gov.in/WriteReadData/specificdocs/documents/2024/jun/doc.pdf',
    secondary_sha256: 'c'.repeat(64),
    citations: [
      {
        role: 'original_schedule',
        title: 'NTA UGC-NET June 2024 Schedule Notice',
        source_url: 'https://nta.ac.in/Download/Notice/Notice_20240618.pdf',
        sha256: 'a'.repeat(64),
        excerpt: 'UGC-NET June 2024 Examination conducted on 18 June 2024.',
      },
      {
        role: 'conduct_outcome',
        title: 'MoE / PIB Cancellation Notice 19 June 2024',
        source_url: 'https://static.pib.gov.in/WriteReadData/specificdocs/documents/2024/jun/doc.pdf',
        sha256: 'c'.repeat(64),
        excerpt: 'Government has decided to cancel the UGC-NET June 2024 Examination.',
      },
      {
        role: 'statutory_benchmark',
        title: 'Public Examinations (Prevention of Unfair Means) Act, 2024',
        source_url: 'https://www.indiacode.nic.in/',
        excerpt: 'Statutory safeguard framework for public examinations.',
      },
    ],
  });
  assert.equal(finding.citations.length, 3);
  assert.deepEqual(
    finding.citations.map((c) => c.role),
    ['original_schedule', 'conduct_outcome', 'statutory_benchmark'],
  );
  assert.equal(
    finding.provenance.secondary_url,
    'https://static.pib.gov.in/WriteReadData/specificdocs/documents/2024/jun/doc.pdf',
  );
  assert.equal(finding.provenance.secondary_sha256, 'c'.repeat(64));
});
