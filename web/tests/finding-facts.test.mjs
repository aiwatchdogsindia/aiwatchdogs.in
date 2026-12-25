import assert from 'node:assert/strict';
import test from 'node:test';
import { loadWebModules } from './helpers/renderHarness.mjs';
import { rawFinding, SAMPLE_CODES } from './helpers/samples.mjs';

const mods = await loadWebModules([
  'src/api/client.ts',
  'src/lib/findingFacts.ts',
  'src/lib/recordedValues.ts',
  'src/lib/titles.ts',
  'src/lib/openers.ts',
]);
const { normalizeFinding } = mods['src/api/client.ts'];
const facts = mods['src/lib/findingFacts.ts'];
const { recordedValues, formatRecordedValue } = mods['src/lib/recordedValues.ts'];
const { plainTitle } = mods['src/lib/titles.ts'];

const finding = (code, overrides) => normalizeFinding(rawFinding(code, overrides));
const figure = (code, overrides) => {
  const { figure: f } = facts.findingFacts(finding(code, overrides));
  return f && `${f.value} ${f.label}`.trim();
};
const working = (code, overrides) =>
  Object.fromEntries(facts.findingFacts(finding(code, overrides)).working.map((r) => [r.label, r.value]));

test('Each audit method turns into one figure and a sum the reader can follow', () => {
  assert.deepEqual(Object.fromEntries(SAMPLE_CODES.map((code) => [code, figure(code)])), {
    UB1: '37.5% below budget',
    P1: '25% below the first budget',
    P5: '1,250 schools with one teacher',
    P6: '400 days and still pending',
    P7: '1 bid for ₹2 crore',
    P8: '730 days between promise and change',
    P9: '30 days later than announced',
    P10: '31 days of extra custody',
    OR1: '₹1.25 crore cited by the auditor',
    X1: '12 of 30',
  });
  assert.deepEqual(working('UB1'), { Budgeted: '₹800 crore', Spent: '₹500 crore', 'Not spent': '₹300 crore' });
  assert.deepEqual(working('P1'), { Budgeted: '₹400 crore', 'Revised to': '₹300 crore', 'Lower by': '₹100 crore' });
  assert.equal(working('P9')['Moved to'], '4 Feb 2025');
});

test('Spending over the budget is not described as a shortfall', () => {
  const over = { anomaly_metrics: { budget_estimate: 500, actual: 600, unspent: -100, unspent_pct: -20 } };
  assert.equal(figure('UB1', over), '20% above budget');
  assert.equal(working('UB1', over)['Spent over budget'], '₹100 crore');
  const revised = { anomaly_metrics: { compare: 'revised_vs_budget_estimate', actual: null, revised_estimate: 600, revised_cut: 200, revised_cut_pct: 25 } };
  assert.equal(figure('UB1', revised), '25% cut in the revised budget');
  assert.deepEqual(working('UB1', revised), { Budgeted: '₹800 crore', 'Revised to': '₹600 crore', 'Cut by': '₹200 crore' });
});

test('The figure and the title never disagree over how a percentage was rounded', () => {
  // 6.61 of 13 is 50.846%: recorded as 50.85, and 50.8 in the title.
  const close = { title: 'Sample scheme spending was 50.8% below budget', anomaly_metrics: { budget_estimate: 13, actual: 6.39, unspent: 6.61, unspent_pct: 50.85 } };
  assert.equal(figure('UB1', close), '50.8% below budget');
  assert.equal(figure('UB1', { ...close, title: 'Sample scheme spending fell short' }), '50.9% below budget');
  // A title that says something else altogether does not change the recorded figure.
  assert.equal(figure('UB1', { ...close, title: 'A 45% share of the sample scheme' }), '50.9% below budget');
});

test('A missing number leaves its row out and is never shown as zero', () => {
  const partial = { anomaly_metrics: { actual: null, unspent: null, unspent_pct: null } };
  assert.equal(figure('UB1', partial), null);
  assert.deepEqual(working('UB1', partial), { Budgeted: '₹800 crore' });
  for (const code of SAMPLE_CODES) {
    const empty = facts.findingFacts({ ...finding(code), anomaly_metrics: {}, monetary_exposure_inr: null });
    assert.doesNotMatch(JSON.stringify(empty), /₹0|NaN|undefined|Infinity/, code);
  }
});

test('A withheld finding yields no figure, sum or recorded value, whichever field says it is held', () => {
  for (const hold of [
    { status: 'quarantined' },
    { status: 'withheld' },
    { status: 'verified', editorial_status: ' Withheld ' },
    { status: 'cleared', editorial_status: 'quarantined' },
    { status: 'verified', quarantined: true },
  ]) {
    for (const code of ['P7', 'P9', 'P10']) {
      // Both as the API client passes it on, and as a page would see it if the client missed it.
      for (const held of [finding(code, hold), { ...finding(code), ...hold }]) {
        assert.equal(facts.isWithheld(held), true, JSON.stringify(hold));
        assert.deepEqual(facts.findingFacts(held), { figure: null, working: [], marks: { numbers: [], dates: [] } });
        assert.deepEqual(recordedValues(held), []);
        assert.deepEqual(mods['src/lib/openers.ts'].pickOpeners([held]), []);
      }
    }
  }
});

test('A cleared record does not dress its inputs up as a result', () => {
  for (const code of SAMPLE_CODES) {
    const cleared = facts.findingFacts(finding(code, { status: 'cleared' }));
    assert.equal(cleared.figure, null, code);
    assert.deepEqual(cleared.working, [], code);
  }
});

test('P8: an amount the hub rejected never becomes the figure or a recorded value', () => {
  for (const rejected of [
    { estimated_exposure_inr_verified: false, estimated_exposure_inr: 60_000_000 },
    { estimated_exposure_inr_verified: 'true' },
    { unverified_estimated_exposure_claimed: 60_000_000 },
    { estimated_exposure_inr: null },
    { estimated_exposure_inr: 0 },
    { estimated_exposure_inr: '0x100' },
  ]) {
    const f = finding('P8', { monetary_exposure_inr: 60_000_000, anomaly_metrics: rejected });
    assert.equal(figure('P8', { monetary_exposure_inr: 60_000_000, anomaly_metrics: rejected }), '730 days between promise and change');
    const shown = recordedValues(f).filter((v) => ['estimated_exposure_inr', 'exposure_basis'].includes(v.key));
    assert.ok(shown.every((v) => v.value === 'Not recorded'), JSON.stringify(shown));
  }
  for (const [amount, metrics, words] of [
    [60_000_000, {}, '₹6 crore at issue'],
    [null, { estimated_exposure_inr: 40_000_000 }, '₹4 crore at issue'],
    [40_000_000, { estimated_exposure_inr: 40_000_000, estimated_exposure_inr_verified: true }, '₹4 crore at issue'],
  ]) {
    assert.equal(figure('P8', { monetary_exposure_inr: amount, anomaly_metrics: metrics }), words);
  }
});

test('P8: an impossible number of days is left out', () => {
  const early = { anomaly_metrics: { days_from_promise_to_walkback: -17 } };
  assert.equal(figure('P8', early), null);
  assert.equal('Time between' in working('P8', early), false);
  assert.equal(recordedValues(finding('P8', early)).find((v) => v.key === 'days_from_promise_to_walkback').value, 'Not recorded');
});

test('P10: days, dates and money that failed the evidence check are never shown', () => {
  const rejected = {
    stage_2_continued_detention_verified: false,
    overrun_days_verified: false,
    overrun_window: '31 days in custody',
    acquittal_order_date_verified: false,
    release_date_verified: false,
    release_verified: false,
    compensation_inr_verified: false,
    contempt_case_number: 'WITHDRAWN-DOCKET',
    stage_3_contempt_verified: false,
  };
  const f = finding('P10', { monetary_exposure_inr: 500_000, anomaly_metrics: rejected });
  const text = JSON.stringify([facts.findingFacts(f), recordedValues(f)]);
  assert.doesNotMatch(text, /₹|31 days|13 Jan 2024|13 Feb 2024|WITHDRAWN-DOCKET/);
  // An amount stored before these checks existed still counts, but only when nothing has rejected it.
  const old = { ...f, anomaly_metrics: { case_key: 'old', overrun_mechanism: 'bail_or_release_order_contempt' } };
  assert.equal(facts.findingFacts(old).figure.value, '₹5 lakh');
  assert.equal(facts.findingFacts({ ...old, anomaly_metrics: { ...old.anomaly_metrics, compensation_inr: 0 } }).figure, null);
});

test('P10: dates are laid out as a sum only when they add up to the days counted', () => {
  const rows = facts.findingFacts(finding('P10')).working;
  assert.deepEqual(rows.map((r) => r.label), ['Release ordered', 'Released', 'Extra custody', 'Compensation ordered']);
  assert.equal(rows[2].total, true);
  // The order looks back on custody that ended years before it.
  const later = facts.findingFacts(finding('P10', { anomaly_metrics: { acquittal_order_date: '2020-01-01' } })).working;
  assert.deepEqual(later.map((r) => r.label), ['Order dated', 'Extra custody', 'Compensation ordered']);
  assert.ok(later.every((r) => !r.total));
});

test('P6: a closed promise is timed to its follow-up and not to today', () => {
  for (const [status, days, words] of [
    ['FIMP', 13, '13 days to a follow-up'],
    ['DROPPED', 13, 'Dropped after 13 days'],
    ['PIMP', 1, 'Partly done after 1 day'],
    ['DROPPED', undefined, 'Dropped'],
  ]) {
    const metrics = { recorded_status: status, days_elapsed: 997, fulfillment_days: days };
    assert.equal(figure('P6', { anomaly_metrics: metrics }), words);
  }
  // Days that cannot be read are left out. The status is still what the register says.
  assert.equal(figure('P6', { anomaly_metrics: { recorded_status: 'pending', days_elapsed: '12 or so' } }), 'Pending');
});

test('OR1: an amount the report does not disclose is not shown', () => {
  assert.equal(figure('OR1', { anomaly_metrics: { amount_disclosed: false } }), null);
  assert.equal(figure('OR1', { anomaly_metrics: { amount_disclosed: 'yes' } }), null);
  assert.equal(figure('OR1', { monetary_exposure_inr: 0, anomaly_metrics: { quantified_impact_crore: 0 } }), null);
});

test('The printed line is marked where the figures are, and only where that is certain', () => {
  const marked = (text, numbers, dates = []) =>
    facts.markExcerpt(text, { numbers, dates }).filter((p) => p.marked).map((p) => p.text);
  assert.deepEqual(marked('14. Sample scheme 800.00 610.00 500.00', [800, 500]), ['800.00', '500.00']);
  assert.deepEqual(marked('Total 1,250 of 10,000 schools', [1250]), ['1,250']);
  // "12" could be a serial number, a page or a day.
  assert.deepEqual(marked('In para 12 the auditor said', [12]), []);
  assert.deepEqual(marked('1 Assam 12 40 90 15', [12]), ['12']);
  assert.deepEqual(marked('12 Assam 12 40 90 15', [12]), []);
  for (const line of ['held on 05.01.2025', 'held on 5th January, 2025', 'held on 5 Jan 2025', 'held on January 5, 2025', 'held on 2025-01-05']) {
    assert.equal(marked(line, [], ['2025-01-05']).length, 1, line);
  }
  assert.deepEqual(marked('held on 15.01.2025', [], ['2025-01-05']), []);
  // Nothing is added or lost by splitting the line.
  const line = '3. Sample 800.00 dated 05.01.2025, end';
  assert.equal(facts.markExcerpt(line, { numbers: [800], dates: ['2025-01-05'] }).map((p) => p.text).join(''), line);
});

test('Titles and briefs written for the engine are put in plain words', () => {
  assert.equal(
    plainTitle('Procurement Pattern Lead: Single-Bidder & Repeat-Winner Tender (6 wins) — PWD||Chief Engineer||Sample Division'),
    'Only one bid, and the winner’s name is on 6 contracts: PWD (Sample Division)',
  );
  assert.equal(
    plainTitle('Sample Fund: actual expenditure in 2023-24 was 50.0% below the budget estimate'),
    'Sample Fund: spending in 2023-24 was 50% below budget',
  );
  assert.equal(plainTitle('A title nobody wrote a rule for'), 'A title nobody wrote a rule for');

  const cut = { id: 1, headline: 'Spending on the sample scheme fell short in…', title: 'Spending on the sample scheme fell short in 2023-24 and in "2024-25"' };
  assert.equal(facts.findingHeadline(cut), 'Spending on the sample scheme fell short in 2023-24 and in “2024-25”');
  assert.equal(facts.findingHeadline({ id: 7, headline: '', title: '' }), 'Finding 7');

  const brief = facts.findingBrief(
    finding('UB1', { brief: 'UB1 read 3 of 3 budget lines for 2023-24 (Budget 2025-26): 0 below the estimate, 3 within it, 0 unread' }),
  );
  assert.match(brief, /^An agent read 3 budget lines for 2023-24/);
});

test('Places and years are written the way people say them', () => {
  const place = (jurisdiction) => facts.findingPlace({ jurisdiction });
  assert.equal(place('State:Assam'), 'Assam');
  assert.equal(place('ut: Ladakh'), 'Ladakh');
  assert.equal(place('Union of India (Modernisation of Police Forces)'), 'Union government');
  assert.equal(place('All India'), 'Union government');
  assert.equal(place(''), '');
  const years = (fiscal_year, start, end) =>
    facts.findingYears({ fiscal_year, fiscal_year_start: start, fiscal_year_end: end });
  assert.equal(years('FY2023-24'), '2023-24');
  assert.equal(years('FY2018-19', 'FY2018-19', 'FY2025-26'), '2018-19 to 2025-26');
  assert.equal(years('Unrecorded'), '');
});

test('Recorded values are readable, and long passages are not printed twice', () => {
  assert.equal(formatRecordedValue('budget_inr_cr', 1.5), '₹1.5 crore');
  assert.equal(formatRecordedValue('share_pct', 12.345), '12.35%');
  assert.equal(formatRecordedValue('launch_year', 2021), '2021');
  assert.equal(formatRecordedValue('promise_date', '2021-04-01'), '1 Apr 2021');
  assert.equal(formatRecordedValue('signal', 'midstream_benefit_cut'), 'midstream benefit cut');
  assert.equal(formatRecordedValue('x', NaN), 'Not recorded');
  assert.equal(formatRecordedValue('x', null), 'Not recorded');
  assert.equal(formatRecordedValue('x', false), 'No');
  const keys = recordedValues(finding('P9')).map((v) => v.key);
  assert.ok(keys.includes('delay_days'));
  assert.equal(keys.includes('schedule_excerpt'), false, 'The copied text can name candidates');
});
