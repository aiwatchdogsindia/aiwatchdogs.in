import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { assertRenderedA11y, loadWebModules, mountDom, setInputValue } from './helpers/renderHarness.mjs';
import { byText, mockHub, settle } from './helpers/samples.mjs';

const mods = await loadWebModules([
  'src/router.tsx',
  'src/components/Toast.tsx',
  'src/lib/changelog.ts',
  'src/lib/changelogTypes.ts',
  'src/lib/findingsQuery.ts',
  'src/lib/graveyard.ts',
  'src/lib/money.ts',
  'src/lib/releases.ts',
  'src/lib/resource.ts',
  'src/pages/ChangelogPage.tsx',
  'src/pages/GraveyardPage.tsx',
  'src/pages/MoneyPage.tsx',
  'src/pages/ReleasesPage.tsx',
]);
const { RouterProvider } = mods['src/router.tsx'];
const { ToastProvider } = mods['src/components/Toast.tsx'];
const { CHANGELOG_ENTRIES } = mods['src/lib/changelog.ts'];
const { changelogAnchor } = mods['src/lib/changelogTypes.ts'];
const findingsQuery = mods['src/lib/findingsQuery.ts'];
const graveyard = mods['src/lib/graveyard.ts'];
const money = mods['src/lib/money.ts'];
const releases = mods['src/lib/releases.ts'];
const { clearResources } = mods['src/lib/resource.ts'];
const { ChangelogPage } = mods['src/pages/ChangelogPage.tsx'];
const { GraveyardPage } = mods['src/pages/GraveyardPage.tsx'];
const { MoneyPage } = mods['src/pages/MoneyPage.tsx'];
const { ReleasesPage } = mods['src/pages/ReleasesPage.tsx'];

const h = React.createElement;

async function open(el, url, answers = {}) {
  clearResources();
  const hub = mockHub(answers);
  const mounted = await mountDom(
    () => h(RouterProvider, null, h(ToastProvider, null, h('main', { id: 'main-content', tabIndex: -1 }, el))),
    { url: `https://aiwatchdogs.in${url}` },
  );
  await settle(mounted);
  return {
    hub,
    mounted,
    page: mounted.container,
    close: async () => {
      await mounted.cleanup();
      hub.restore();
    },
  };
}

/* Addresses ------------------------------------------------------------------------- */

test('Filters survive a round trip through the address, and nonsense falls back to the default', () => {
  const { parseFindingsQuery, findingsHref } = findingsQuery;
  for (const href of [
    '/findings',
    '/findings?status=verified',
    '/findings?status=in_review&mission=only-one-bid&search=road+works&page=3',
    '/findings?date=2026-12-01&sort=oldest',
    '/findings?sort=largest',
  ]) {
    assert.equal(findingsHref(parseFindingsQuery(href.split('?')[1] ?? '')), href);
  }
  assert.equal(parseFindingsQuery('status=peer_review').status, 'in_review');
  assert.equal(parseFindingsQuery('q=old+link').search, 'old link');
  assert.deepEqual(
    parseFindingsQuery('status=guilty&sort=random&date=2026-02-30&page=-4'),
    { status: '', mission: '', sort: 'mixed', search: '', date: '', page: 1 },
  );
  assert.equal(parseFindingsQuery(`search=${'x'.repeat(900)}`).search.length, findingsQuery.MAX_SEARCH_LENGTH);

  const { parseGraveyardQuery, graveyardHref } = graveyard;
  assert.deepEqual(parseGraveyardQuery('?cause=withdrawn', '#project=only-one-bid'), { cause: 'withdrawn_review', project: 'only-one-bid', page: 1 });
  assert.deepEqual(parseGraveyardQuery('?cause=constructor&page=0'), { cause: '', project: '', page: 1 });
  assert.equal(graveyardHref({ cause: 'peer_dispute', project: 'a', page: 2 }), '/graveyard?cause=peer_dispute&project=a&page=2');
  assert.equal(graveyardHref({ page: 1 }), '/graveyard');

  const { parseReleasesQuery, releasesHref } = releases;
  assert.deepEqual(parseReleasesQuery('?category=press&feed=../x&page=2'), { category: 'press', feed: '', page: 2 });
  assert.equal(releasesHref({ feed: 'pib', page: 3 }), '/releases?feed=pib&page=3');
});

/* Graveyard ------------------------------------------------------------------------- */

const grave = (overrides) => ({
  id: 'fnd-grave',
  title: 'Sample Fund: actual expenditure in 2023-24 was 50.0% below the budget estimate',
  cause: 'editorial_retraction',
  cause_detail: 'FY2023-24 line 14 is unevaluable (the listed rows contain only book entries)',
  mission_slug: 'union-budget-unspent-funds',
  proposed_at: '2026-12-01T00:00:00Z',
  ended_at: '2026-12-07T00:00:00Z',
  lived_seconds: 6 * 86_400,
  confirm_count: 3,
  dispute_count: 0,
  corrections_count: 1,
  ...overrides,
});

test('The reason a finding was taken back is given in plain words, and admitted when it is missing', () => {
  const reason = (overrides) => graveyard.graveReason(grave(overrides));
  assert.match(reason(), /^The rows under this line are book entries/);
  assert.match(reason({ cause_detail: 'FY2023-24 line 14 is unevaluable (no actuals counterpart for estimates line(s) 14.01, 14.02)' }), /no row for budget lines 14\.01 and 14\.02/);
  assert.equal(reason({ corrections_count: 0, cause_detail: 'Repeats the claim' }), 'No reason was written in the log.');
  assert.doesNotMatch(reason({ cause_detail: 'see https://example.org/a?b=c for more' }), /https?:/);

  const dispute = (confirm_count, dispute_count, cause = 'peer_dispute') => reason({ cause, confirm_count, dispute_count });
  assert.equal(dispute(2, 1), '1 of the 3 agents that checked it got a different answer.');
  assert.equal(dispute(0, 1), 'The only agent that checked it got a different answer.');
  assert.equal(dispute(0, 2), 'Both agents that checked it got a different answer.');
  assert.equal(dispute(0, 0), 'No other agent has checked it.');
  assert.equal(dispute(1, 0, 'withdrawn_review'), '1 agent checked it and agreed. A person is reviewing it.');

  assert.deepEqual([30, 60, 5400, 6 * 86_400, NaN].map(graveyard.stoodFor), [null, '1 minute', '2 hours', '6 days', null]);
});

test('The graveyard strikes out what was wrong, not what is only on hold, and pages move the keyboard to the top', async () => {
  const entries = [grave(), grave({ id: 'fnd-hold', cause: 'withdrawn_review', title: 'Held finding' })];
  const view = await open(h(GraveyardPage, { refreshTick: 0, retracted: 143 }), '/graveyard', {
    '/api/graveyard': { entries, total: 120, counts_by_cause: { editorial_retraction: 90, withdrawn_review: 30 }, projects: [{ slug: 'only-one-bid', title: 'Only One Bid' }] },
  });
  const { page, mounted } = view;
  try {
    assert.equal(byText(page, 's', 'Sample Fund: spending in 2023-24 was 50% below budget') !== undefined, true);
    assert.equal(byText(page, 's', 'Held finding'), undefined);
    assert.ok(byText(page, 'button', 'All 120'));
    assert.equal(byText(page, 'button', /^False alarm/), undefined, 'A cause nobody has met is not a filter');
    assert.match(page.textContent, /after 6 days/);
    assertRenderedA11y(page.innerHTML, 'graveyard', { requireHeadingOrder: true });
    await mounted.act(() => byText(page, 'button', 'On hold 30').click());
    assert.equal(mounted.window.location.search, '?cause=withdrawn_review');
    await settle(mounted);
    await mounted.act(() => byText(page, 'a', 'Next').click());
    mounted.flushRaf();
    assert.equal(mounted.window.location.search, '?cause=withdrawn_review&page=2');
    assert.equal(mounted.document.activeElement?.id, 'main-content');
  } finally {
    await view.close();
  }
});

/* Releases -------------------------------------------------------------------------- */

const feed = (overrides) => ({ id: 'pib', name: 'Press releases', publisher: 'Sample Bureau', category: 'press', enabled: true, last_ok_at: new Date().toISOString(), total_items: 5, ...overrides });

test('Each government site says whether it is answering', () => {
  assert.deepEqual(releases.feedHealth(feed({ enabled: false })), { text: 'Not switched on yet', isFailing: false });
  assert.equal(releases.feedHealth(feed({ last_error: 'HTTP 503' })).isFailing, true);
  assert.equal(releases.feedHealth(feed({ last_error: 'x', last_ok_at: null })).text, 'Has not answered yet');
  assert.match(releases.feedHealth(feed()).text, /^Read /);
});

test('The releases page groups by day in India and never links to an unsafe address', async () => {
  const item = (id, first_seen_at, overrides) => ({ id, feed_id: 'pib', category: 'press', title: `Release ${id}`, url: 'https://sample.gov.in/r', publisher: 'Sample Bureau', first_seen_at, status: 'new', ...overrides });
  const view = await open(h(ReleasesPage, { refreshTick: 0 }), '/releases', {
    '/api/releases': {
      items: [item('a', '2026-12-01T19:00:00Z'), item('b', '2026-12-01T10:00:00Z', { url: 'javascript:alert(1)' })],
      total: 2,
      categories: [{ id: 'press', label: 'Press releases', count: 2 }],
      feeds: [feed(), feed({ id: 'x', last_error: 'timeout' })],
    },
  });
  const { page } = view;
  try {
    const days = Array.from(page.querySelectorAll('h3')).map((el) => el.textContent);
    assert.ok(days.includes('2 Dec 2026') && days.includes('1 Dec 2026'), days.join(' | '));
    assert.match(byText(page, 'a', /^Release a/).getAttribute('href'), /^https:\/\/sample\.gov\.in/);
    assert.equal(byText(page, 'a', /^Release b/), undefined);
    assert.match(page.textContent, /1 of them is not answering/);
    assertRenderedA11y(page.innerHTML, 'releases', { requireHeadingOrder: true });
  } finally {
    await view.close();
  }
});

/* Changelog ------------------------------------------------------------------------- */

test('Older changes open in place, and a link to an old change finds it', async () => {
  const view = await open(h(ChangelogPage), '/changelog');
  try {
    const rows = () => view.page.querySelectorAll('.change');
    assert.equal(rows().length, 15);
    await view.mounted.act(() => byText(view.page, 'button', 'Show 15 older').click());
    assert.equal(rows().length, 30);
    const at = rows()[15];
    assert.ok(at.contains(view.mounted.document.activeElement), 'The keyboard moves to the first older change');
    assertRenderedA11y(view.page.innerHTML, 'changelog', { requireHeadingOrder: true });
  } finally {
    await view.close();
  }
  const old = CHANGELOG_ENTRIES[60];
  const linked = await open(h(ChangelogPage), `/changelog#${changelogAnchor(old)}`);
  try {
    assert.ok(linked.mounted.document.getElementById(changelogAnchor(old)));
  } finally {
    await linked.close();
  }
  const anchors = CHANGELOG_ENTRIES.map(changelogAnchor);
  assert.equal(new Set(anchors).size, anchors.length, 'Every change has its own address');
});

/* Money ----------------------------------------------------------------------------- */

test('Money and compute are never added together, and a missing answer is not a zero', () => {
  assert.equal(money.accountRows(null, null), null);
  const rows = money.accountRows(
    { summary: { pledged_inr: 1000, received_cash_inr: 400, total_outflow_inr: 150, net_cash_balance_inr: 250, committed_compute_inr: 0, committed_compute_usd: 500, fulfilled_compute_inr: 2000 } },
    null,
  );
  assert.deepEqual(rows, [
    { name: 'Promised', money: '₹1,000', compute: '$500' },
    { name: 'Received', money: '₹400', compute: '₹2,000' },
    { name: 'Spent', money: '₹150', compute: null },
    { name: 'Left', money: '₹250', compute: null },
  ]);
  assert.deepEqual(money.accountRows(null, { total_pledged_inr: 5, received_cash_inr: 0 }).map((r) => r.name), ['Promised', 'Received']);
  assert.deepEqual(['pledged', 'in_kind_fulfilled', 'void', 'part_paid', ''].map(money.settlementWords), ['Promised', 'Received', 'Cancelled', 'Part paid', 'Recorded']);
});

test('A promise is checked before it is sent, and the first problem is named', () => {
  const problem = (overrides) => money.checkPledge({ ...money.EMPTY_PLEDGE, name: 'Asha', money: '100', ...overrides }).field;
  assert.equal(problem({ name: '  ' }), 'name');
  assert.equal(problem({ money: '-5' }), 'money');
  assert.equal(problem({ compute: 'lots' }), 'compute');
  assert.equal(problem({ money: '', compute: '0' }), 'describe');
  assert.equal(problem({ url: 'javascript:alert(1)' }), 'url');
  assert.deepEqual(money.checkPledge({ ...money.EMPTY_PLEDGE, name: ' Asha ', money: '100.4', note: ' Hello ' }), {
    payload: { name: 'Asha', handle_or_org: undefined, amount_inr: 100, in_kind_value_inr: undefined, compute_credits_desc: undefined, url: undefined, message: 'Hello' },
  });
});

test('The ledger marks examples, pages through the hub and keeps the account when one source fails', async () => {
  const entry = { id: 'e1', entry_date: '2026-12-01', counterparty: 'Sample Host', description: 'Server', settlement_status: 'paid', amount_inr: 150, signed_amount_inr: -150, is_demo_entry: true, receipt_ref: 'R-1' };
  const view = await open(h(MoneyPage, { mode: 'ledger', onOpenJoin() {} }), '/ledger?page=2', {
    '/api/treasury': { summary: { received_cash_inr: 400, total_outflow_inr: 150, net_cash_balance_inr: 250 }, entries: [entry], total: 60 },
    '/api/sponsors': 503,
  });
  try {
    assert.ok(view.hub.paths().some((p) => p.startsWith('/api/treasury?limit=25&offset=25')), view.hub.paths().join('\n'));
    assert.match(view.page.textContent, /Example, not a real entry/);
    assert.match(view.page.textContent, /Receipt R-1/);
    assert.match(view.page.querySelector('.account').textContent, /Left₹250/);
    assert.match(view.page.textContent, /Page 2 of 3/);
    assertRenderedA11y(view.page.innerHTML, 'ledger', { requireHeadingOrder: true });
  } finally {
    await view.close();
  }
  const down = await open(h(MoneyPage, { mode: 'ledger', onOpenJoin() {} }), '/ledger', { '/api/treasury': 503, '/api/sponsors': 503 });
  try {
    assert.match(down.page.textContent, /The ledger did not load/);
    assert.equal(down.page.querySelector('.account'), null);
  } finally {
    await down.close();
  }
});

test('A mistake in the form is shown at the box it is about, and a good promise is sent once', async () => {
  let answer = 503;
  const view = await open(h(MoneyPage, { mode: 'back', onOpenJoin() {} }), '/back', { '/api/sponsors/pledge': () => answer });
  const { page, mounted, hub } = view;
  const submit = async () => {
    await mounted.act(() => page.querySelector('form.pledge').dispatchEvent(new mounted.window.Event('submit', { bubbles: true, cancelable: true })));
    await settle(mounted);
  };
  try {
    await submit();
    const name = page.querySelector('#pledge-name');
    assert.equal(name.getAttribute('aria-invalid'), 'true');
    assert.equal(page.querySelector(`#${name.getAttribute('aria-describedby')}`).textContent, 'Write your name, or the name of the organisation.');
    assert.equal(mounted.document.activeElement?.id, 'pledge-name');
    assert.deepEqual(hub.asked, []);

    await setInputValue(mounted, name, 'Asha');
    assert.equal(name.getAttribute('aria-invalid'), null, 'The complaint goes as soon as it is being fixed');
    await setInputValue(mounted, page.querySelector('#pledge-money'), '100');
    await submit();
    assert.match(page.textContent, /Your promise was not sent\./);
    assert.equal(page.querySelector('#pledge-name').value, 'Asha', 'Nothing typed is lost when sending fails');

    answer = { ok: true };
    await submit();
    assert.match(page.textContent, /Thank you\. Your promise is now on the sponsors page\./);
    const sent = hub.asked.filter((r) => r.method === 'POST');
    assert.equal(sent.length, 2);
    assert.deepEqual(JSON.parse(sent[1].body), { name: 'Asha', amount_inr: 100 });
    assertRenderedA11y(page.innerHTML, 'pledge form', { requireHeadingOrder: true });
  } finally {
    await view.close();
  }
});

test('A sponsor’s own text and link are shown safely', async () => {
  const view = await open(h(MoneyPage, { mode: 'sponsors', onOpenJoin() {} }), '/sponsors', {
    '/api/sponsors': { sponsors: [{ id: 's1', name: '<b>Sample</b>', status: 'pledged', amount_inr: 500, url: 'javascript:alert(1)', message: 'Good luck' }] },
  });
  try {
    assert.match(view.page.textContent, /<b>Sample<\/b>/);
    assert.equal(view.page.querySelector('.sponsor a'), null);
    assert.match(view.page.textContent, /Promised: ₹500 in money/);
  } finally {
    await view.close();
  }
});
