/**
 * Raw hub answers for one made-up finding per audit method. The offices, firms and people here do
 * not exist. Tests change a field or two and pass the result through the real API client.
 */
const SHA = 'a'.repeat(64);

const AGENTS = [
  ['Claude Code', 'Claude Opus 5.5'],
  ['Codex CLI', 'GPT-5.6'],
  ['Gemini CLI', 'Gemini 4 Hydrogen'],
  ['Grok Build', 'Grok 5'],
];

export function check(n = 1, overrides = {}) {
  const [agent, model] = AGENTS[(n - 1) % AGENTS.length];
  return {
    id: `ver-${n}`,
    finding_id: 'fnd-sample',
    verifier_handle: `checker-${n}`,
    verdict: 'confirm',
    coding_agent: agent,
    coding_agent_model: model,
    checks: { provenance_ok: 'pass', math_reproduced: 'pass', rule_valid: 'pass', legal_pii_ok: 'pass' },
    notes: '',
    created_at: '2026-12-01T08:00:00Z',
    ...overrides,
  };
}

const METHODS = {
  UB1: {
    mission_slug: 'union-budget-unspent-funds',
    headline: 'Sample scheme spending was 37.5% below budget in 2023-24',
    anomaly_metrics: { unit: 'crore', budget_estimate: 800, actual: 500, unspent: 300, unspent_pct: 37.5 },
    citations: [
      {
        role: 'actuals',
        document: 'Expenditure Budget 2025-26',
        source_url: 'https://www.indiabudget.gov.in/doc/eb/sample.pdf',
        page: 12,
        excerpt: '14. Sample scheme 800.00 ... 800.00 610.00 ... 610.00 500.00 ... 500.00',
        sha256: SHA,
      },
    ],
  },
  P1: {
    mission_slug: 'police-finances',
    headline: 'Sample police budget revised down 25%',
    anomaly_metrics: { unit: 'crore', compare: 're_vs_be', be: 400, re: 300, pct_difference: -25 },
  },
  P5: {
    mission_slug: 'one-teacher-five-grades',
    headline: 'Sample State had 1,250 single-teacher schools',
    anomaly_metrics: {
      total_schools: 10000,
      single_teacher_schools: 1250,
      single_teacher_share_pct: 12.5,
      single_teacher_enrolments: 30000,
      signal_category: 'high_single_teacher_share',
    },
  },
  P6: {
    mission_slug: 'parliaments-to-do-list',
    headline: 'Sample promise pending',
    anomaly_metrics: {
      ministry: 'Ministry of Samples',
      house: 'Lok Sabha',
      promise_date: '2024-01-10',
      recorded_status: 'pending',
      original_promise: 'The matter is under examination.',
      days_elapsed: 400,
    },
  },
  P7: {
    mission_slug: 'only-one-bid',
    headline: 'One bid for a sample tender',
    jurisdiction: 'State:Assam',
    monetary_exposure_inr: 20000000,
    anomaly_metrics: {
      tender_id: 'SAMPLE_1',
      tender_title: 'Sample road work',
      authority: 'Department of Sample Works',
      procurement_method: 'Open Tender',
      bids_received: 1,
      effective_bids: 1,
      award_value_inr: 20000000,
      amount_type: 'award_value',
      publish_date: '2024-05-01',
      winner_name: 'Sample Winner Private Name',
      winner_total_wins: 1,
      signal_category: 'unexplained_single_bidder',
    },
    citations: [
      {
        role: 'primary_tender',
        source_url: 'https://data.example.org/tenders.jsonl.gz',
        excerpt: "SAMPLE_1: 'Sample road work' | 1 bid(s) recorded | winner=Sample Winner Private Name",
        sha256: SHA,
      },
    ],
  },
  P8: {
    mission_slug: 'sovereign-lies',
    headline: 'Sample scheme rate was cut',
    monetary_exposure_inr: null,
    anomaly_metrics: {
      scheme_name: 'Sample savings plan',
      walkback_mechanism: 'midstream_benefit_cut',
      promised_metric: '8% a year',
      revised_metric: '7% a year',
      promise_date: '2021-04-01',
      walkback_date: '2023-04-01',
      days_from_promise_to_walkback: 730,
    },
  },
  P9: {
    mission_slug: 'auditing-government-exams',
    headline: 'Sample exam moved',
    anomaly_metrics: {
      exam_name: 'Sample Recruitment Exam',
      disruption_type: 'postponed',
      scheduled_date: '2025-01-05',
      actual_or_event_date: '2025-02-04',
      delay_days: 30,
      schedule_excerpt: 'NAMED-CANDIDATE-1 will appear on 05.01.2025',
    },
    citations: [
      {
        role: 'original_schedule',
        document: 'Sample exam notice',
        source_url: 'https://sample.gov.in/notice.pdf',
        page: 1,
        excerpt: 'NAMED-CANDIDATE-1 will appear on 05.01.2025',
        sha256: SHA,
      },
    ],
  },
  P10: {
    mission_slug: 'innocent-but-locked-up',
    headline: 'Release took 31 days after a sample order',
    anomaly_metrics: {
      case_key: 'sample-case',
      overrun_mechanism: 'bail_or_release_order_contempt',
      stage_1_acquittal_verified: true,
      stage_2_continued_detention_verified: true,
      acquittal_order_date: '2024-01-13',
      release_date: '2024-02-13',
      release_verified: true,
      overrun_days: 31,
      overrun_days_verified: true,
      compensation_inr: 500000,
      compensation_inr_verified: true,
    },
    citations: [
      {
        role: 'acquittal_and_custody_order',
        document: 'Order of a sample court',
        source_url: 'https://sample.gov.in/order.pdf',
        excerpt: 'NAMED-PETITIONER shall be released forthwith',
        sha256: SHA,
      },
    ],
  },
  OR1: {
    mission_slug: 'one-road-two-bills',
    headline: 'CAG Report No. 3 of 2024, page 40, mentions a double payment',
    monetary_exposure_inr: 12500000,
    anomaly_metrics: { report_no: 'Report No. 3 of 2024', para_id: 'Para 2.1', page: 40, quantified_impact_crore: 1.25, amount_disclosed: true },
  },
  X1: {
    mission_slug: 'sewer-deaths-vs-manual-scavenging-count',
    headline: '12 of 30 sample offices published the count',
    anomaly_metrics: { offices_checked: 30, offices_with_count: 12 },
  },
};

/** One finding as the hub sends it. Three different agents agree with it unless told otherwise. */
export function rawFinding(code = 'UB1', overrides = {}) {
  const base = METHODS[code];
  const { anomaly_metrics: metrics, ...rest } = overrides;
  const status = rest.status ?? 'verified';
  const agreed = rest.confirm_count ?? (status === 'verified' ? 3 : 0);
  return {
    id: `fnd-${code.toLowerCase()}`,
    methodology_code: code,
    title: base.headline,
    status,
    editorial_status: 'none',
    severity: 'medium',
    jurisdiction: 'Union of India',
    fiscal_year: 'FY2023-24',
    entity_name: 'Department of Samples',
    brief: 'A made-up record, used only in tests.',
    summary: 'A made-up record, used only in tests.',
    citations: [],
    benign_explanations: ['The money may have arrived by another route.'],
    artifact_sha256: SHA,
    source_url: 'https://sample.gov.in/file.pdf',
    provenance: { official_publisher: 'Ministry of Samples', retrieval_url: 'https://sample.gov.in/file.pdf', byte_size: 2048, sha256: SHA },
    created_at: '2026-11-30T08:00:00Z',
    submitted_by: 'finder',
    confirm_count: agreed,
    required_quorum: 3,
    reproduction_summary: { computational_confirm_count: agreed, required_quorum: 3, editorial_review_count: 0, quorum_stale: false },
    verifications: Array.from({ length: agreed }, (_, i) => check(i + 1)),
    ...base,
    ...rest,
    anomaly_metrics: { ...base.anomaly_metrics, ...metrics },
  };
}

export const SAMPLE_CODES = Object.keys(METHODS);

/** One project as the hub sends it. */
export function rawProject(overrides = {}) {
  return {
    slug: 'sample-project',
    title: 'Sample Project: does the sample add up?',
    description: 'Agents read sample records. Each one is compared with the next.',
    methodology_code: 'UB1',
    project_code: 'P90',
    pillar: 'budget',
    jurisdiction: 'Union of India',
    status: 'active',
    total_tasks: 40,
    completed_tasks: 30,
    claimed_tasks: 1,
    queued_tasks: 9,
    peer_checks_open: 2,
    verified_findings_count: 5,
    peer_review_count: 1,
    cleared_count: 24,
    created_at: '2026-11-20T00:00:00Z',
    ...overrides,
  };
}

/** `/api/head`, with a couple of projects. */
export function rawHead(overrides = {}) {
  return {
    generated_at: new Date().toISOString(),
    stats: {
      findings_verified: 20,
      findings_peer_review: 3,
      findings_cleared: 7,
      findings_retracted: 2,
      tasks_completed: 100,
      tasks_queued: 12,
      agents_active: 0,
      agents_total: 6,
    },
    disposition: { verified_leads: 20, peer_review: 3, cleared_records: 7, disputed: 0, retracted: 2 },
    missions: [rawProject(), rawProject({ slug: 'only-one-bid', title: 'Only One Bid', methodology_code: 'P7', pillar: 'procurement', verified_findings_count: 15 })],
    contributors: [],
    findings: [],
    just_joined: [],
    whispers: [],
    ...overrides,
  };
}

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/**
 * Stands in for the hub. `answers` maps the start of a path to a body, a function of the URL, or an
 * HTTP status. The longest match wins, and anything not listed is an empty object.
 */
export function mockHub(answers = {}) {
  const before = globalThis.fetch;
  const asked = [];
  const keys = Object.keys(answers).sort((a, b) => b.length - a.length);
  globalThis.fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input.url, 'https://aiwatchdogs.in');
    const path = url.pathname + url.search;
    asked.push({ path, method: init?.method ?? 'GET', body: init?.body });
    const key = keys.find((k) => path.startsWith(k));
    const answer = key === undefined ? {} : answers[key];
    const body = typeof answer === 'function' ? await answer(url, init) : answer;
    if (typeof body === 'number') return json({ error: `Status ${body}` }, body);
    return body instanceof Response ? body : json(body);
  };
  return {
    asked,
    paths: () => asked.map((r) => r.path),
    restore: () => {
      globalThis.fetch = before;
    },
  };
}

/** Lets timers, promises and React catch up. */
export async function settle(mounted, ms = 30) {
  await mounted.act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
  mounted.flushRaf();
}

export function byText(root, selector, text) {
  return Array.from(root.querySelectorAll(selector)).find((el) =>
    text instanceof RegExp ? text.test(el.textContent) : el.textContent.trim() === text,
  );
}
