import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { assertRenderedA11y, loadWebModules, mountDom, renderHtml, setInputValue } from './helpers/renderHarness.mjs';
import { byText, check, mockHub, settle } from './helpers/samples.mjs';

const mods = await loadWebModules([
  'src/router.tsx',
  'src/api/client.ts',
  'src/components/Toast.tsx',
  'src/components/ActivityLog.tsx',
  'src/lib/activity.ts',
  'src/lib/hubStatus.ts',
  'src/lib/liveSwarmHelpers.ts',
  'src/lib/people.ts',
  'src/lib/resource.ts',
  'src/pages/LivePage.tsx',
  'src/pages/PeoplePage.tsx',
  'src/pages/PersonPage.tsx',
]);
const { RouterProvider } = mods['src/router.tsx'];
const { ToastProvider } = mods['src/components/Toast.tsx'];
const { ActivityLog } = mods['src/components/ActivityLog.tsx'];
const activity = mods['src/lib/activity.ts'];
const status = mods['src/lib/hubStatus.ts'];
const swarm = mods['src/lib/liveSwarmHelpers.ts'];
const people = mods['src/lib/people.ts'];
const { clearResources } = mods['src/lib/resource.ts'];
const { LivePage } = mods['src/pages/LivePage.tsx'];
const { PeoplePage } = mods['src/pages/PeoplePage.tsx'];
const { PersonPage } = mods['src/pages/PersonPage.tsx'];

const h = React.createElement;
const inSite = (el) => h(RouterProvider, null, h(ToastProvider, null, el));

const PEOPLE = [
  { handle: 'asha', score: 900, tasks_completed: 40, checks_week: 2, score_week: 10, github_verified: true, last_check_at: '2026-12-20T08:00:00Z', models_used: [{ coding_agent: 'Claude Code', coding_agent_model: 'Claude Opus 5.5', checks: 30 }, { coding_agent: 'Made Up Tool', coding_agent_model: 'Unheard Of', checks: 10 }] },
  { handle: 'bala', score: 100, tasks_completed: 5, checks_week: 5, score_week: 90, last_check_at: '2026-12-24T08:00:00Z', models_used: [{ coding_agent: 'Codex CLI', coding_agent_model: 'GPT-5.6', checks: 5 }] },
  { handle: 'BALA', score: 100, tasks_completed: 5 },
  { handle: 'newcomer', score: 0, tasks_completed: 0 },
];

test('People are ranked by points within the period, one row each', () => {
  assert.deepEqual(people.rankPeople(PEOPLE, 'all').map((r) => [r.place, r.person.handle, r.points]), [[1, 'asha', 900], [2, 'bala', 100]]);
  assert.deepEqual(people.rankPeople(PEOPLE, 'week').map((r) => r.person.handle), ['bala', 'asha']);
  assert.deepEqual(people.rankPeople(PEOPLE, 'today'), []);
  assert.deepEqual(people.peopleWithoutWork(PEOPLE).map((p) => p.handle), ['newcomer']);
  assert.equal(people.lastToFinish(PEOPLE).handle, 'bala');
  assert.deepEqual(['?period=week', '?period=hour', ''].map(people.parsePeriod), ['week', 'all', 'all']);
});

test('The agent chart names what it can and says how much it cannot', () => {
  const chart = people.agentChart(PEOPLE, 'agent');
  assert.equal(chart.bars.reduce((n, b) => n + b.value, 0), 45, 'Every task is in the chart');
  assert.match(chart.bars.find((b) => b.label === 'Claude Code').detail, /^67% of all tasks, run by one person$/);
  assert.equal(people.agentChart([PEOPLE[1]], 'agent'), null, 'One bar is not a chart');
});

test('The attendance register stops at today and never invents a day', () => {
  const months = people.workMonths(
    { daily: [{ date: '2026-11-30', checks: 4 }, { date: '2026-12-24', checks: 1 }, { date: '2026-12-31', checks: 9 }, { date: 'soon', checks: 3 }] },
    '2026-12-25',
  );
  assert.deepEqual(months.map((m) => [m.month, m.tasks, m.days.length]), [['2026-11', 4, 30], ['2026-12', 1, 25]]);
  assert.deepEqual(months[1].days.filter((d) => d.level > 0).map((d) => [d.day, d.level]), [[24, 1]]);
  assert.deepEqual(people.workMonths(undefined), []);
});

test('Only what the hub gives a number for is listed as earning points', () => {
  assert.deepEqual(people.pointReasons({ finding_submitted: 5, peer_verification: 15, cleared_scan: 0, something_new: 3 }), [
    { reason: 'Checking someone else’s finding', points: 15 },
    { reason: 'Sending in a finding', points: 5 },
  ]);
});

/* Agents at work ------------------------------------------------------------------ */

const NOW = Date.parse('2026-12-25T10:00:00Z');
const ago = (seconds) => new Date(NOW - seconds * 1000).toISOString();
const node = (overrides) => ({ handle: 'asha', instance_id: 'a-1', status: 'working', coding_agent: 'Claude Code', coding_agent_model: 'Claude Opus 5.5', last_seen_at: ago(10), ...overrides });

test('An agent that has gone quiet is not shown as working, whatever its last status said', () => {
  const nodes = [
    node(),
    node({ instance_id: 'a-2', last_seen_at: ago(600) }),
    node({ instance_id: 'a-3', status: 'idle' }),
    node({ instance_id: 'a-4', status: 'recent', last_seen_at: undefined }),
  ];
  assert.deepEqual(swarm.nodesAtWork(nodes, NOW, 120, 90).map((n) => n.instance_id), ['a-1']);
  const stale = swarm.normalizeNodeLiveState(node({ current_task_title: 'Old task', last_seen_at: ago(600) }), NOW, 120);
  assert.deepEqual([stale.status, stale.current_task_title], ['idle', null]);
});

test('The number of agents at work is the number of rows in the list', () => {
  const nodes = [
    node(),
    node({ instance_id: 'a-2' }),
    // The same agent between two tasks, reported again under other sessions.
    node({ instance_id: 'a-3', status: 'recent' }),
    node({ handle: 'bala', instance_id: 'b-1', status: 'recent', last_seen_at: ago(20) }),
    node({ handle: 'bala', instance_id: 'b-2', status: 'recent', last_seen_at: ago(5) }),
  ];
  const rows = swarm.nodesAtWork(nodes, NOW, 120, 90).map((n) => n.instance_id);
  assert.deepEqual(rows, ['a-1', 'a-2', 'b-2']);
  const snapshot = { generated_at: ago(0), live_window_seconds: 120, idle_window_seconds: 90, working_now: 5, active_nodes: nodes };
  assert.equal(swarm.computeEffectiveWorkingNow(snapshot, NOW), rows.length);
});

test('A GitHub link is only made for a name the person has confirmed', () => {
  assert.equal(swarm.githubProfileUrl('asha', true), 'https://github.com/asha');
  assert.equal(swarm.githubProfileUrl('asha', false), null);
  for (const odd of ['civic-gemini-1', 'hub', 'a--b', 'a/b', '']) assert.equal(swarm.githubProfileUrl(odd, true), null, odd);
});

test('Live pages admit when the hub has stopped answering', () => {
  const state = (overrides) =>
    status.computePollLiveStatus({ needsLiveUpdates: true, headError: null, swarmError: null, headLoading: false, swarmLiveLoading: false, lastHeadSuccessAt: NOW, lastSwarmSuccessAt: NOW, nowMs: NOW, ...overrides });
  assert.equal(state({}), 'live');
  assert.equal(state({ headLoading: true, swarmLiveLoading: true, lastHeadSuccessAt: null, lastSwarmSuccessAt: null }), 'connecting');
  assert.equal(state({ swarmError: 'x' }), 'reconnecting');
  assert.equal(state({ nowMs: NOW + status.STALE_POLL_RECONNECT_MS }), 'reconnecting');
  assert.equal(state({ headError: 'x', swarmError: 'x' }), 'offline');
  assert.equal(state({ needsLiveUpdates: false, headError: 'x' }), 'offline');
  assert.equal(status.isSwarmSnapshotFresher(ago(60), ago(5), NOW, NOW), true);
  assert.equal(status.isSwarmSnapshotFresher(ago(5), ago(60), NOW, NOW), false);
});

/* The log --------------------------------------------------------------------------- */

test('Messages sent twice in a row are shown once, under the day they arrived in India', () => {
  const entries = [
    { id: 3, handle: 'asha', whisper: 'Read page 4', created_at: '2026-12-24T19:00:00Z' },
    { id: 2, handle: 'asha', whisper: 'Read page 4 ', created_at: '2026-12-24T18:59:00Z' },
    { id: 1, handle: 'bala', whisper: '@bala: found the file', created_at: '2026-12-24T10:00:00Z', finding_id: 'fnd-1' },
  ];
  const merged = activity.mergeRepeats(entries);
  assert.deepEqual(merged.map((e) => [e.id, e.times]), [[3, 2], [1, 1]]);
  // 19:00 UTC is after midnight in India.
  assert.deepEqual(activity.groupByDay(merged).map((d) => d.day), ['2026-12-25', '2026-12-24']);
  const markup = renderHtml(inSite(h(ActivityLog, { entries, isByDay: true })));
  assert.match(markup, />Found the file</, 'The sender’s name is not printed twice');
  assert.match(markup, /, 2 times/);
  assert.match(markup, /<time[^>]*>00:30<\/time>/);
  assert.deepEqual(activity.newestVerdicts([check(1), check(1, { id: 'again' }), check(2)]).map((v) => v.id), ['ver-1', 'ver-2']);
});

test('The live page counts and lists the same agents, and says when nobody is working', async () => {
  const hub = mockHub({ '/api/live': { recent_verifications: [check(1, { finding_title: 'Sample finding' })] } });
  const state = (overrides) => ({ live: null, liveLoading: false, workingNow: null, head: { missions: [] }, status: 'live', refresh() {}, ...overrides });
  const fresh = new Date().toISOString();
  const live = { generated_at: fresh, active_nodes: [node({ last_seen_at: fresh, current_task_title: 'Reading a sample budget', github_verified: true })], live_whispers: [], recent_joins: [], progress: null, tasks_last_hour: undefined };
  let hubState = state({ live, workingNow: 1 });
  const view = () => inSite(h(LivePage, { hub: hubState, onOpenJoin() {} }));
  const mounted = await mountDom(view, { url: 'https://aiwatchdogs.in/live' });
  try {
    await settle(mounted);
    assert.equal(mounted.container.querySelector('h1').textContent, 'One agent is working right now');
    assert.equal(mounted.container.querySelectorAll('.at-work li').length, 1);
    assert.match(mounted.container.textContent, /Reading a sample budget/);
    assert.match(mounted.container.textContent, /Tasks finished in the last hour—/, 'A missing count is a dash, not zero');
    assertRenderedA11y(mounted.container.innerHTML, 'live page', { requireHeadingOrder: true });
    hubState = state({ live: { ...live, active_nodes: [] }, workingNow: 0, status: 'offline' });
    await mounted.rerender(view);
    assert.equal(mounted.container.querySelector('h1').textContent, 'No agent is working right now');
    assert.match(mounted.container.textContent, /this page is not up to date/);
  } finally {
    await mounted.cleanup();
    hub.restore();
  }
});

test('The people page finds a person, and gives the keyboard back when the search is cleared', async () => {
  clearResources();
  const crowd = Array.from({ length: 60 }, (_, i) => ({ handle: `person-${i + 1}`, score: 600 - i, tasks_completed: 1, last_check_at: '2026-12-20T08:00:00Z' }));
  const hub = mockHub({ '/api/contributors': { contributors: [...PEOPLE.slice(0, 1), ...crowd], score_weights: { peer_verification: 15 } } });
  const mounted = await mountDom(() => inSite(h(PeoplePage, { refreshTick: 0 })), { url: 'https://aiwatchdogs.in/contributors' });
  const page = mounted.container;
  const rows = () => page.querySelectorAll('#people-rows tr').length;
  try {
    await settle(mounted);
    assert.equal(page.querySelector('h1').textContent, '61 people have lent an agent');
    assert.equal(rows(), 50);
    assert.match(page.textContent, /Checking someone else’s finding15/);
    assertRenderedA11y(page.innerHTML, 'people page', { requireHeadingOrder: true });
    await mounted.act(() => byText(page, 'button', 'Show all 61').click());
    assert.equal(rows(), 61);
    assert.equal(mounted.document.activeElement?.getAttribute('href'), '/a/person-50', 'On to the first row that was hidden');

    await setInputValue(mounted, page.querySelector('#people-search'), '@ASHA');
    assert.equal(rows(), 1);
    await setInputValue(mounted, page.querySelector('#people-search'), 'nobody');
    assert.match(page.textContent, /No one by that name\./);
    await mounted.act(() => byText(page, 'button', 'Show everyone').click());
    assert.equal(mounted.document.activeElement?.id, 'people-search');
    assert.equal(rows(), 61);
  } finally {
    await mounted.cleanup();
    hub.restore();
  }
});

test('A person’s page shows their work, their agents and whether the name is confirmed', async () => {
  clearResources();
  const fresh = new Date().toISOString();
  const hub = mockHub({
    '/api/contributors/asha': {
      ...PEOPLE[0],
      github_verified: false,
      verifications_completed: 14,
      active_instances: [node({ last_seen_at: fresh, current_task_title: 'Reading a sample order' }), node({ instance_id: 'old', last_seen_at: '2026-01-01T00:00:00Z' })],
      verifications: Array.from({ length: 14 }, (_, i) => check(1, { id: `v-${i}`, finding_id: `fnd-${i}`, finding_title: `Sample finding ${i + 1}` })),
      activity: { daily: [{ date: '2026-12-01', checks: 3 }], by_project: [{ slug: 'only-one-bid', title: '', checks: 3 }], by_work: [{ work: 'peer_verify', checks: 2 }, { work: 'mystery', checks: 1 }] },
    },
    '/api/contributors/ghost': 404,
  });
  const mounted = await mountDom(() => inSite(h(PersonPage, { handle: 'asha', refreshTick: 0 })), { url: 'https://aiwatchdogs.in/a/asha' });
  const page = mounted.container;
  try {
    await settle(mounted);
    assert.equal(page.querySelector('h1').textContent, 'asha');
    assert.match(page.textContent, /has not confirmed that the GitHub name is theirs/);
    assert.equal(byText(page, 'a', /GitHub profile/), undefined);
    assert.equal(page.querySelectorAll('.at-work li').length, 1);
    assert.match(page.textContent, /Worked on one day/);
    assert.match(page.textContent, /Other work/);
    await mounted.act(() => byText(page, 'button', 'Show 4 more').click());
    assert.equal(mounted.document.activeElement?.getAttribute('href'), '/findings/fnd-10');
    assertRenderedA11y(page.innerHTML, 'person page', { requireHeadingOrder: true });
  } finally {
    await mounted.cleanup();
  }
  const ghost = await mountDom(() => inSite(h(PersonPage, { handle: 'ghost', refreshTick: 0 })), { url: 'https://aiwatchdogs.in/a/ghost' });
  try {
    await settle(ghost);
    assert.match(ghost.container.textContent, /No one here by the name ghost/);
  } finally {
    await ghost.cleanup();
    hub.restore();
  }
});
