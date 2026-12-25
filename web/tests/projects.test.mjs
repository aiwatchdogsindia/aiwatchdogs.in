import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { assertRenderedA11y, loadWebModules, mountDom, setInputValue } from './helpers/renderHarness.mjs';
import { byText, mockHub, rawFinding, rawProject, settle } from './helpers/samples.mjs';

const mods = await loadWebModules([
  'src/router.tsx',
  'src/api/client.ts',
  'src/components/Toast.tsx',
  'src/components/ProjectTasks.tsx',
  'src/components/WebsiteChecklist.tsx',
  'src/lib/projects.ts',
  'src/lib/projectCharts.ts',
  'src/lib/resource.ts',
  'src/pages/ProjectsPage.tsx',
  'src/pages/ProjectPage.tsx',
]);
const { RouterProvider } = mods['src/router.tsx'];
const { ToastProvider } = mods['src/components/Toast.tsx'];
const { normalizeMission } = mods['src/api/client.ts'];
const { ProjectTasks, normalizeServerTaskSearchQuery, pageOfTasks } = mods['src/components/ProjectTasks.tsx'];
const { checklistSections } = mods['src/components/WebsiteChecklist.tsx'];
const projects = mods['src/lib/projects.ts'];
const { chartColumns, projectCharts } = mods['src/lib/projectCharts.ts'];
const { clearResources } = mods['src/lib/resource.ts'];
const { ProjectsPage, parseListingSourceParam } = mods['src/pages/ProjectsPage.tsx'];
const { ProjectPage, projectDownloads, projectFacts, projectSources } = mods['src/pages/ProjectPage.tsx'];

const h = React.createElement;
const project = (overrides) => normalizeMission(rawProject(overrides));
const mount = (el, url) =>
  mountDom(() => h(RouterProvider, null, h(ToastProvider, null, h('main', { id: 'main-content', tabIndex: -1 }, el))), { url });

const LIST = [
  project({ slug: 'quiet-one', title: 'Quiet One', verified_findings_count: 0, peer_review_count: 0 }),
  project({ slug: 'waiting-one', title: 'Waiting One', verified_findings_count: 0, peer_review_count: 4 }),
  project({ slug: 'answered-one', title: 'Answered One: did it add up?', verified_findings_count: 9 }),
  project({ slug: 'answered-two', title: 'Answered Two', verified_findings_count: 90, queued_tasks: 0, peer_checks_open: 0, completed_tasks: 40 }),
  project({ slug: 'feed-one', title: 'Feed One', verified_findings_count: 0, peer_review_count: 0, listing_source: 'auto', description: 'Continuously monitors one website.' }),
  project({ slug: 'proposed-one', title: 'Proposed One', status: 'needs_data', total_tasks: 0, completed_tasks: 0, queued_tasks: 0, peer_checks_open: 0, verified_findings_count: 0 }),
];

test('Projects are grouped by what they have to show, and proposals are kept apart from work under way', () => {
  const groups = projects.groupProjects(LIST);
  const slugs = Object.fromEntries(Object.entries(groups).map(([name, list]) => [name, list.map((m) => m.slug)]));
  assert.deepEqual(slugs, {
    verified: ['answered-two', 'answered-one'],
    waiting: ['waiting-one'],
    quiet: ['quiet-one'],
    trackers: ['feed-one'],
    proposals: ['proposed-one'],
  });
});

test('Open tasks and checks still needed are counted apart, so no project has more open than it has', () => {
  assert.equal(projects.openWords({ queued_tasks: 6395, peer_checks_open: 9316 }), '6,395 open, 9,316 checks needed');
  assert.equal(projects.openWords({ queued_tasks: 87 }), '87 open');
  assert.equal(projects.openWords({ queued_tasks: 0, peer_checks_open: 1 }), '1 check needed');
  assert.equal(projects.openWords({}), '');
});

test('A project is headed by its question, and by its name when it has none', () => {
  const known = { slug: 'only-one-bid', title: 'Only One Bid: 10,000 deterministic checks' };
  assert.equal(projects.projectName(known), 'Only One Bid');
  assert.equal(projects.projectHeading(known), 'Which government tenders got only one bid?');
  assert.equal(projects.projectName({ slug: 'new-listing', title: 'New Listing: was it paid?' }), 'New Listing');
  assert.equal(projects.projectHeading({ slug: 'new-listing', title: 'New Listing: was it paid?' }), 'was it paid?');
  assert.equal(projects.projectName({ slug: 'only-a-slug' }), 'Only a slug');
  assert.equal(projects.projectHeading(LIST[4]), 'Feed One');
  // Sentences about how the agents are run mean nothing to a reader.
  const about = projects.projectAbout({ slug: 'x', description: 'It reads school records. Runs in SHA-256 pinned batches. It compares two years.' });
  assert.equal(about, 'It reads school records. It compares two years.');
  assert.equal(projects.projectPlace({ jurisdiction: 'Karnataka, India' }), 'Karnataka');
  assert.equal(projects.projectPlace({ jurisdiction: 'Union of India (28 States)' }), 'All India');
});

test('Old links that show only one kind of listing still work', () => {
  assert.equal(parseListingSourceParam('?source=AUTO'), 'auto');
  assert.equal(parseListingSourceParam('?source=manual'), 'manual');
  assert.equal(parseListingSourceParam('?source=<script>'), 'all');
});

test('Projects can be searched and narrowed, and "Show all" gives the keyboard back to the search box', async () => {
  const mounted = await mount(h(ProjectsPage, { missions: LIST }), 'https://aiwatchdogs.in/projects?source=auto');
  const page = mounted.container;
  const titles = () => Array.from(page.querySelectorAll('.projects-group a')).map((a) => a.textContent);
  try {
    assert.deepEqual(titles(), ['Feed One']);
    await mounted.act(() => byText(page, 'button', 'Show all').click());
    assert.equal(mounted.window.location.search, '');
    assert.equal(titles().length, LIST.length);
    assert.equal(mounted.document.activeElement?.id, 'project-search');

    await mounted.act(() => byText(page, 'button', 'Needs agents').click());
    assert.equal(titles().includes('Answered Two'), false);
    await setInputValue(mounted, page.querySelector('#project-search'), 'answered');
    assert.deepEqual(titles(), ['did it add up?']);
    assert.match(page.querySelector('[aria-live="polite"]').textContent, /^1 project /);
    await setInputValue(mounted, page.querySelector('#project-search'), 'nothing like this');
    assert.match(page.textContent, /No project matches\./);
    assertRenderedA11y(page.innerHTML, 'projects list', { requireHeadingOrder: true });
  } finally {
    await mounted.cleanup();
  }
});

test('The facts beside a project leave out what it does not have', () => {
  const labels = (overrides) => Object.fromEntries(projectFacts(project(overrides)));
  assert.deepEqual(labels({ verified_findings_count: 0, peer_review_count: 0, cleared_count: 0, completed_tasks: 40 }), {
    'Verified findings': 'None yet',
    'Tasks done': '40',
  });
  assert.equal(labels({ completed_tasks: 1200, total_tasks: 14000 })['Tasks done'], '1,200 of 14,000');
});

test('Each source is listed once, and only safe addresses are linked', () => {
  const sources = projectSources({
    project_sources: [
      { name: 'Sample portal', publisher: 'Ministry of Samples', url: 'https://sample.gov.in/' },
      { name: 'Paper register', publisher: '', url: '' },
      { name: 'Odd link', publisher: '', url: 'javascript:alert(1)' },
    ],
    sources: [{ name: 'The same portal', authority: 'Ministry', base_url: 'https://sample.gov.in' }],
  });
  assert.deepEqual(sources.map((s) => [s.name, s.url]), [
    ['Sample portal', 'https://sample.gov.in/'],
    ['Paper register', null],
    ['Odd link', null],
  ]);
});

test('Downloads point only at files the hub serves itself', () => {
  const hrefs = (part) => projectDownloads(project({ slug: 'sample', visual_summary: { sample_part: part } })).map((d) => d.href);
  assert.deepEqual(hrefs({ documents_url: '/api/files/documents.csv', coverage_url: '/files/coverage.json' }), [
    '/api/files/documents.csv',
    '/files/coverage.json',
    '/projects/sample.md',
  ]);
  for (const bad of ['https://elsewhere.example/a.csv', '//elsewhere.example/a.csv', '/files/a.exe', '/\\elsewhere.example/a.csv', 'javascript:x.csv', 7]) {
    assert.deepEqual(hrefs({ documents_url: bad }), ['/projects/sample.md'], String(bad));
  }
});

const TASKS = Array.from({ length: 33 }, (_, i) => ({
  id: `task-${i + 1}`,
  title: `Read page ${i + 1}`,
  status: i < 31 ? 'queued' : 'completed',
  claimed_by_handle: i < 31 ? undefined : 'finder',
}));

test('The tasks of a small project are paged and searched without asking the hub', async () => {
  assert.deepEqual(pageOfTasks(TASKS, 'open', '', 30).tasks.map((t) => t.id), ['task-31']);
  assert.deepEqual(pageOfTasks(TASKS, 'all', 'FINDER', 0).counts, { all: 2, open: 0, claimed: 0, completed: 2 });

  const hub = mockHub();
  const mounted = await mount(h(ProjectTasks, { project: { ...project(), tasks: TASKS }, openCount: 31 }), 'https://aiwatchdogs.in/projects/sample-project');
  const page = mounted.container;
  try {
    const next = byText(page, 'button', 'Next');
    const isOff = (name) => byText(page, 'button', name).getAttribute('aria-disabled') === 'true';
    assert.equal(isOff('Previous'), true);
    next.focus();
    await mounted.act(() => next.click());
    await mounted.act(() => next.click());
    assert.match(page.querySelector('.pager').textContent, /31 to 31 of 31/);
    // The button that reached the end can still hold the keyboard, and pressing it again does nothing.
    assert.equal(isOff('Next'), true);
    assert.equal(mounted.document.activeElement?.textContent, 'Next');
    await mounted.act(() => next.click());
    assert.match(page.querySelector('.pager').textContent, /31 to 31 of 31/);
    assertRenderedA11y(page.innerHTML, 'project tasks');
    assert.deepEqual(hub.paths(), []);
  } finally {
    await mounted.cleanup();
    hub.restore();
  }
});

test('A long task list is paged by the hub, which is never asked for a one-letter search', async () => {
  assert.equal(normalizeServerTaskSearchQuery(' a '), null);
  assert.equal(normalizeServerTaskSearchQuery('अआ'), 'अआ');
  assert.equal(normalizeServerTaskSearchQuery('  '), '');

  clearResources();
  const hub = mockHub({
    '/api/missions/sample-project/tasks': (url) => ({
      tasks: [{ id: 'task-1', title: `Found by ${url.searchParams.get('q') || 'nothing'}`, status: 'queued' }],
      total: 900,
      counts: { all: 900, open: 900, claimed: 0, completed: 0 },
      offset: Number(url.searchParams.get('offset') ?? 0),
      limit: 15,
    }),
  });
  const mounted = await mount(h(ProjectTasks, { project: { ...project(), tasks: [], tasks_truncated: true }, openCount: 900 }), 'https://aiwatchdogs.in/projects/sample-project');
  const box = () => mounted.container.querySelector('input[type="search"]');
  try {
    await settle(mounted);
    await setInputValue(mounted, box(), 'r');
    await settle(mounted, 320);
    assert.equal(hub.asked.length, 1);
    await setInputValue(mounted, box(), 'road');
    await settle(mounted, 320);
    assert.match(mounted.container.textContent, /Found by road/);
    assert.ok(hub.paths().every((p) => !/[?&]q=.(&|$)/.test(p)), hub.paths().join('\n'));
    // Clearing the box keeps the keyboard in it.
    await mounted.act(() => byText(mounted.container, 'button', 'Clear').click());
    assert.ok(mounted.document.activeElement === box());
  } finally {
    await mounted.cleanup();
    hub.restore();
  }
});

test('Charts leave out a count the hub did not send, and are not drawn for a single bar or all zeros', () => {
  const charts = (summary) => projectCharts({ slug: 'only-one-bid', visual_summary: { has_summary_data: true, ...summary } });
  const [signals, ...others] = charts({
    only_one_bid: {
      by_signal: { repeat_winner_concentration: 30, unexplained_single_bidder: null, short_window_or_process_gap: 10 },
      years: [{ fiscal_year: 'FY2023-24', leads: 5 }],
      jurisdictions: [{ jurisdiction: 'State:Assam', leads: 0 }, { jurisdiction: 'State:Odisha', leads: 0 }],
    },
  });
  assert.deepEqual(signals.bars.map((b) => [b.id, b.value, b.detail]), [
    ['repeat_winner_concentration', 30, '75% of the findings here'],
    ['short_window_or_process_gap', 10, '25% of the findings here'],
  ]);
  assert.deepEqual(others, []);
  assert.deepEqual(projectCharts({ slug: 'x', visual_summary: { has_summary_data: false, only_one_bid: { by_signal: { a: 1 } } } }), []);
  assert.deepEqual(projectCharts({ slug: 'x' }), []);

  const spec = (id, rows) => ({ id, form: 'bars', bars: Array.from({ length: rows }, () => ({})) });
  const columns = chartColumns([spec('a', 10), spec('b', 2), spec('c', 3), spec('d', 1)]);
  assert.deepEqual(columns.map((c) => c.map((s) => s.id)), [['a'], ['b', 'c', 'd']]);
});

test('The website checklist is grouped by section', () => {
  const groups = checklistSections([
    { id: 1, section_name: 'Contact', section_id: 'zz' },
    { id: 2, section_name: 'Privacy', section_id: 'yy' },
    { id: 3, section_name: 'Contact', section_id: 'zz' },
    { id: 4 },
  ]);
  assert.deepEqual(groups.map(([name, items]) => [name, items.length]), [['Contact', 2], ['Privacy', 1], ['Other', 1]]);
});

test('A project page answers its question, shows its findings and offers the open tasks', async () => {
  clearResources();
  const hub = mockHub({
    '/api/missions/sample-project': rawProject({ tasks: TASKS, tasks_total: 33, findings_total: 5, contributors_total_count: 14, contributors_all: [{ handle: 'finder', tasks_completed: 2 }] }),
    '/api/findings': { items: [rawFinding('UB1')], total: 5 },
  });
  const titles = [];
  const mounted = await mount(h(ProjectPage, { slug: 'sample-project', onTitle: (t) => titles.push(t) }), 'https://aiwatchdogs.in/projects/sample-project');
  const page = mounted.container;
  try {
    await settle(mounted);
    await settle(mounted);
    assert.equal(page.querySelector('h1').textContent, 'does the sample add up?');
    assert.equal(titles.at(-1), 'does the sample add up?');
    assert.match(page.textContent, /Sample scheme spending was 37\.5% below budget/);
    assert.match(page.textContent, /11 open tasks/);
    assert.match(page.textContent, /9 new tasks, and 2 checks still needed on findings/);
    assert.match(page.textContent, /14 people have lent an agent/);
    assert.match(page.textContent, /and 13 more/);
    assertRenderedA11y(page.innerHTML, 'project page', { requireHeadingOrder: true });
  } finally {
    await mounted.cleanup();
    hub.restore();
  }
});

test('A renamed project moves to its new address, and a missing one says so', async () => {
  clearResources();
  const hub = mockHub({ '/api/missions/old-name': rawProject({ slug: 'new-name' }), '/api/missions/nowhere': 404 });
  const renamed = await mount(h(ProjectPage, { slug: 'old-name' }), 'https://aiwatchdogs.in/projects/old-name?ref=x');
  try {
    await settle(renamed);
    assert.equal(renamed.window.location.pathname + renamed.window.location.search, '/projects/new-name?ref=x');
  } finally {
    await renamed.cleanup();
  }
  const missing = await mount(h(ProjectPage, { slug: 'nowhere' }), 'https://aiwatchdogs.in/projects/nowhere');
  try {
    await settle(missing);
    assert.match(missing.container.textContent, /There is no project here/);
    assert.equal(byText(missing.container, 'button', 'Try again'), undefined);
  } finally {
    await missing.cleanup();
    hub.restore();
  }
});
