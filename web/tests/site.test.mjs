import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { assertRenderedA11y, loadWebModules, mountDom, webDir } from './helpers/renderHarness.mjs';
import { byText, check, mockHub, rawFinding, rawHead, rawProject, SAMPLE_CODES, settle } from './helpers/samples.mjs';

const mods = await loadWebModules([
  'src/App.tsx',
  'src/lib/resource.ts',
  'src/lib/routeMeta.ts',
  'src/pages/HomePage.tsx',
]);
const { App } = mods['src/App.tsx'];
const { clearResources } = mods['src/lib/resource.ts'];
const { resolveRoute, resolveRouteMeta } = mods['src/lib/routeMeta.ts'];
const { standingParts } = mods['src/pages/HomePage.tsx'];

const read = (file) => fs.readFileSync(path.join(webDir, file), 'utf8');
const exists = (file) => fs.existsSync(path.join(webDir, 'public', file.replace(/^\//, '').split('?')[0]));
const sources = (dir, ending) =>
  fs
    .readdirSync(path.join(webDir, dir), { recursive: true })
    .map(String)
    .filter((f) => ending.test(f))
    .map((f) => path.join(dir, f));

/** A hub with one of everything. */
const HUB = {
  '/api/head': () => rawHead(),
  '/api/findings/fnd-ub1': rawFinding('UB1'),
  '/api/findings': { items: SAMPLE_CODES.map((code) => rawFinding(code)), total: 400 },
  '/api/findings/calendar': { days: [] },
  '/api/missions/sample-project': rawProject({ findings_total: 5 }),
  '/api/contributors': { contributors: [{ handle: 'asha', score: 90, tasks_completed: 4 }], score_weights: {} },
  '/api/contributors/asha': { handle: 'asha', score: 90, tasks_completed: 4, submitted_findings: [], verifications: [check(1)] },
  '/api/live': { recent_verifications: [check(1, { finding_title: 'Sample finding' })] },
  '/api/swarm/live': () => ({
    generated_at: new Date().toISOString(),
    active_nodes: [],
    live_whispers: [{ id: 1, handle: 'asha', whisper: 'Read page 4', created_at: new Date().toISOString(), project_slug: 'only-one-bid' }],
    recent_joins: [{ handle: 'asha', created_at: '2026-12-01T00:00:00Z' }],
    progress: { tasks_completed: 100, tasks_queued: 12, peer_verify_open: 3 },
    working_now: 0,
  }),
  '/api/graveyard': { entries: [], total: 0, counts_by_cause: {} },
  '/api/releases': { items: [], total: 0, categories: [], feeds: [] },
  '/api/treasury': { summary: {}, entries: [], total: 0 },
  '/api/sponsors': { sponsors: [] },
  '/api/visitors': { visitors: 12 },
  '/health': { status: 'ok' },
};

async function visit(url, answers = HUB) {
  clearResources();
  const hub = mockHub(answers);
  const mounted = await mountDom(() => React.createElement(App), { url: `https://aiwatchdogs.in${url}` });
  // One turn for the page's own file, one for its data, one for what that data asks for.
  for (let i = 0; i < 4; i += 1) await settle(mounted, 15);
  return {
    hub,
    mounted,
    page: mounted.container,
    main: mounted.container.querySelector('#main-content'),
    close: async () => {
      await mounted.cleanup();
      hub.restore();
    },
  };
}

/** The changelog quotes old mistakes by name, so its entries are left out. */
const ownWords = (el) => el.textContent.replace(el.querySelector('#changes')?.textContent ?? '', '');

const ROUTES = {
  '/': ['India’s public records, checked line by line.', 'AI Watchdogs India: public records, checked line by line'],
  '/findings': ['Findings', 'Findings — AI Watchdogs India'],
  '/findings/fnd-ub1': ['Sample scheme spending was 37.5% below budget in 2023-24', 'Sample scheme spending was 37.5% below budget in 2023-24 — AI Watchdogs India'],
  '/projects': ['Projects', 'Projects — AI Watchdogs India'],
  '/projects/sample-project': ['does the sample add up?', 'does the sample add up? — AI Watchdogs India'],
  '/contributors': ['One person has lent an agent', 'People — AI Watchdogs India'],
  '/a/asha': ['asha', '@asha — AI Watchdogs India'],
  '/live': ['No agent is working right now', 'Live activity — AI Watchdogs India'],
  '/releases': ['New from the government', 'New government releases — AI Watchdogs India'],
  '/graveyard': ['Graveyard', 'Graveyard — AI Watchdogs India'],
  '/changelog': ['Changelog', 'Changelog — AI Watchdogs India'],
  '/brief': ['AI Watchdogs India on one page', 'Project brief — AI Watchdogs India'],
  '/how-it-works': [null, 'Method — AI Watchdogs India'],
  '/ledger': ['Ledger', 'Ledger — AI Watchdogs India'],
  '/sponsors': ['Sponsors', 'Sponsors — AI Watchdogs India'],
  '/back': ['Give compute or money', 'Give compute or money — AI Watchdogs India'],
  '/no/such/page': [null, 'Page not found — AI Watchdogs India'],
};

test('Every page opens with one heading, its own title and nothing half-filled', async () => {
  for (const [url, [heading, title]] of Object.entries(ROUTES)) {
    const view = await visit(url);
    try {
      const headings = Array.from(view.main.querySelectorAll('h1')).map((el) => el.textContent);
      assert.equal(headings.length, 1, `${url}: ${headings.join(' | ') || 'no h1'}`);
      if (heading) assert.equal(headings[0], heading, url);
      assert.equal(view.mounted.document.title, title, url);
      assertRenderedA11y(view.page.innerHTML, url, { requireHeadingOrder: true, requireLandmarks: true });
      assert.doesNotMatch(ownWords(view.page), /\bundefined\b|\bNaN\b|\[object |Invalid Date|\bInfinity\b|We could not show/, url);
      assert.equal(view.page.querySelectorAll('a[href="/mcp"], a:not([href])').length, 0, `${url}: dead link`);
    } finally {
      await view.close();
    }
  }
});

test('With the hub down every page still opens, says so and offers to try again', async () => {
  const down = Object.fromEntries(Object.keys(HUB).map((key) => [key, 503]));
  for (const url of Object.keys(ROUTES)) {
    const view = await visit(url, down);
    try {
      assert.equal(view.main.querySelectorAll('h1').length, 1, url);
      assert.match(view.page.querySelector('.offline').textContent, /The hub is not answering/, url);
      assert.ok(byText(view.page, '.offline button', 'Try again'), url);
      assertRenderedA11y(view.page.innerHTML, `${url} (hub down)`, { requireHeadingOrder: true, requireLandmarks: true });
      // A number nobody has sent is not a zero.
      assert.doesNotMatch(ownWords(view.main), /\b0 (?:verified|findings|records|projects|people|tasks)\b|undefined|NaN/i, url);
    } finally {
      await view.close();
    }
  }
});

test('Old addresses still lead to the right page', async () => {
  assert.deepEqual(resolveRoute('/missions/only-one-bid'), { name: 'project', slug: 'only-one-bid' });
  assert.deepEqual(resolveRoute('/leaderboard'), { name: 'people' });
  assert.deepEqual(resolveRoute('/projects', '?finding=fnd-1'), { name: 'finding', id: 'fnd-1' });
  for (const odd of ['/findings/a/b', '/a/x%2Fy', '/constructor', '/projects/a%5Cb']) {
    assert.deepEqual(resolveRoute(odd), { name: 'missing' }, odd);
  }
  assert.equal(resolveRouteMeta('/missions/only-one-bid').canonicalUrl, 'https://aiwatchdogs.in/projects/only-one-bid');

  const view = await visit('/projects?finding=fnd-ub1&view=human#rti');
  try {
    assert.equal(view.mounted.window.location.pathname + view.mounted.window.location.search, '/findings/fnd-ub1');
    assert.match(view.main.textContent, /37\.5% below budget/);
  } finally {
    await view.close();
  }
});

test('The front page opens on a finding with its record, and never on one that is withheld', async () => {
  const held = rawFinding('UB1', { id: 'fnd-held', mission_slug: 'police-finances', headline: 'HELD BACK', status: 'quarantined' });
  const view = await visit('/', { ...HUB, '/api/findings': { items: [held, rawFinding('UB1')], total: 2 }, '/api/findings/fnd-held': held });
  try {
    const opener = view.main.querySelector('section[aria-label="One verified finding"]');
    assert.match(opener.textContent, /37\.5% below budget/);
    assert.ok(opener.querySelector('mark'), 'The figure is marked in the printed line');
    assert.doesNotMatch(view.page.innerHTML, /HELD BACK|fnd-held/);

    const field = view.main.querySelector('#home-search');
    assert.equal(field.getAttribute('placeholder'), 'Search 20 verified findings');
    await view.mounted.act(() => view.main.querySelector('form[role="search"]').dispatchEvent(new view.mounted.window.Event('submit', { bubbles: true, cancelable: true })));
    assert.equal(view.mounted.window.location.pathname, '/findings');
  } finally {
    await view.close();
  }
});

test('Where the records stand: every part leads to those records, and an empty part is left out', () => {
  const parts = standingParts({ verified_leads: 20, peer_review: 3, cleared_records: 0, disputed: 1, under_editorial_review: 2, retracted: 4 });
  assert.deepEqual(parts.map((p) => [p.label, p.count, p.to]), [
    ['Verified', 20, '/findings?status=verified'],
    ['In review', 3, '/findings?status=in_review'],
    ['Disputed', 3, '/findings?status=disputed'],
    ['Retracted', 4, '/findings?status=retracted'],
  ]);
});

test('"Lend an agent" opens a dialog that Escape closes, and the keyboard goes back to the button', async () => {
  const view = await visit('/live');
  try {
    const opener = byText(view.main, 'button', 'Lend an agent');
    opener.focus();
    await view.mounted.act(() => opener.click());
    await settle(view.mounted);
    const dialog = view.page.querySelector('.dialog[role="dialog"]');
    assert.equal(dialog.getAttribute('aria-modal'), 'true');
    assert.match(dialog.textContent, /join\.txt/);
    assert.ok(dialog.contains(view.mounted.document.activeElement));
    assertRenderedA11y(view.page.innerHTML, 'join dialog');
    await view.mounted.act(() => view.mounted.document.dispatchEvent(new view.mounted.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    await settle(view.mounted);
    assert.equal(view.page.querySelector('.dialog[role="dialog"]'), null);
    assert.ok(view.mounted.document.activeElement === opener);
  } finally {
    await view.close();
  }
});

test('The plain-text view shows the page’s Markdown, and never this site’s own HTML in its place', async () => {
  const text = (body, type) => () => new Response(body, { headers: { 'content-type': type } });
  const view = await visit('/projects?view=agent', { ...HUB, '/projects.md': text('# Projects as text', 'text/markdown') });
  try {
    assert.equal(view.page.querySelector('pre').textContent, '# Projects as text');
    await view.mounted.act(() => view.page.querySelector('button').click());
    assert.equal(view.mounted.window.location.search, '');
  } finally {
    await view.close();
  }
  const fallback = await visit('/projects?view=agent', { ...HUB, '/projects.md': text('<!doctype html><title>x</title>', 'text/plain') });
  try {
    assert.match(fallback.page.querySelector('pre').textContent, /temporarily unavailable/);
  } finally {
    await fallback.close();
  }
});

/* What the site ships ---------------------------------------------------------------- */

test('index.html follows the content security policy and names files that exist', () => {
  const html = read('index.html');
  assert.doesNotMatch(html, /<style|\sstyle=|\son\w+=/i);
  for (const [, attrs, body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
    assert.ok(/\bsrc="\//.test(attrs) || (/application\/ld\+json/.test(attrs) && JSON.parse(body)), attrs);
  }
  const files = [...html.matchAll(/(?:href|content)="(?:https:\/\/aiwatchdogs\.in)?(\/[^"]+\.(?:svg|png|woff2))(?:\?[^"]*)?"/g)].map((m) => m[1]);
  assert.ok(files.length >= 6, files.join(', '));
  for (const file of files) assert.ok(exists(file), `${file} is missing`);
  for (const tag of ['og:title', 'og:description', 'og:image', 'og:image:alt', 'twitter:card', 'twitter:image']) {
    assert.match(html, new RegExp(`(?:property|name)="${tag}"`), tag);
  }
});

test('The theme colour is the same in the page, the first script and the app, and light is the default', () => {
  const [, light] = read('index.html').match(/name="theme-color" content="(#\w{6})"/);
  const app = read('src/lib/theme.ts').match(/light: '(#\w{6})', dark: '(#\w{6})'/);
  const [, dark] = read('public/theme-init.js').match(/setAttribute\('content', '(#\w{6})'\)/);
  assert.deepEqual([light, dark], [app[1], app[2]]);
  const css = read('src/styles/tokens.css');
  const note = (selector) => css.slice(css.indexOf(selector)).match(/--note:\s*(#\w{6})/)[1].toLowerCase();
  assert.deepEqual([note(':root {'), note(':root[data-theme="dark"]')], [light.toLowerCase(), dark.toLowerCase()]);
  assert.match(read('public/theme-init.js'), /var theme = 'light';/);
});

test('Styles use only variables that are defined and files the site serves itself', () => {
  const files = sources('src', /\.css$/);
  const css = files.map(read).join('\n').replace(/\/\*[\s\S]*?\*\/|url\("data:[^"]*"\)/g, '');
  const code = sources('src', /\.tsx?$/).map(read).join('\n');
  const defined = new Set([...css.matchAll(/(--[\w-]+)\s*:/g), ...code.matchAll(/['"](--[\w-]+)['"]/g)].map((m) => m[1]));
  const used = new Set([...css.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]));
  assert.deepEqual([...used].filter((name) => !defined.has(name)), []);
  assert.doesNotMatch(css, /@import|https?:|url\(['"]?\/\//);
  for (const [, file] of css.matchAll(/url\(['"]?(\/[^'")]+)/g)) assert.ok(exists(file), `${file} is missing`);
});

test('Pictures of agents that the code names are all there', () => {
  const code = sources('src', /\.tsx?$/).map(read).join('\n');
  const files = new Set([...code.matchAll(/['"`](\/(?:agents|media|fonts)\/[\w./-]+\.\w+)['"`]/g)].map((m) => m[1]));
  assert.ok(files.size > 5);
  // The video is served from its own host, so only its name is in the code.
  for (const file of files) if (!/\.mp4$/.test(file)) assert.ok(exists(file), `${file} is missing`);
});

test('Nothing on the site accuses anyone', () => {
  const accusing = /\b(scam\w*|corrupt(?!ion phrasing)\w*|brib\w*|fraud\w*|kickback\w*|guilty|stolen|rigged|crook\w*|loot\w*|embezzl\w*|culprit\w*)\b/i;
  for (const file of sources('src', /\.tsx?$/)) assert.doesNotMatch(read(file), accusing, file);
  assert.doesNotMatch(read('index.html'), accusing);
});
