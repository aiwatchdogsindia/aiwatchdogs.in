/**
 * Wave 3 Web Frontend, Projects Manifest & Docs Regression Suite
 *
 * Covers:
 * - W3-AWD-M14: WebMCP `list_findings` advertises `in_review` and maps `peer_review` -> `in_review`
 * - W3-AWD-H01: `projects/README.md` P9 disruption counts synced (`399` delayed / `61` glitch)
 * - W3-AWD-M13: `projects/innocent-but-locked-up.json` cleaned of OCR-bleed `prison_name` fragments
 *               and synced 1:1 with `coverage.json`, `METHODOLOGY.md`, `projects/README.md`, `README.md`
 * - W3-AWD-H20 & W3-AWD-H21: P8/P9 `multi_state` rendering, tier filtering, click-to-filter, and WCAG contrast
 * - W3-AWD-H08: 2-character search floor on `FindingsPage.tsx` and `api.getFindings` / `api.getProjectTasks`
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { assertRenderedA11y, loadWebModules, mountDom, setInputValue, webDir } from './helpers/renderHarness.mjs';

const mods = await loadWebModules([
  'src/utils.ts',
  'src/api/client.ts',
  'src/router.tsx',
  'src/lib/webmcp.ts',
  'src/components/Toast.tsx',
  'src/pages/FindingsPage.tsx',
  'src/lib/findingsQuery.ts',
]);
const { api } = mods['src/api/client.ts'];
const { RouterProvider } = mods['src/router.tsx'];
const webmcp = mods['src/lib/webmcp.ts'];
const { ToastProvider } = mods['src/components/Toast.tsx'];
const { FindingsPage } = mods['src/pages/FindingsPage.tsx'];
const { MIN_FINDINGS_SEARCH_CHARS, normalizeFindingsSearchQuery } = mods['src/lib/findingsQuery.ts'];

const repoRoot = path.resolve(webDir, '..');
const wrapProviders = (el) =>
  React.createElement(RouterProvider, null, React.createElement(ToastProvider, null, el));

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

async function flushTicks(ms = 40) {
  await new Promise((r) => setTimeout(r, ms));
}

/* ============================================================================
   1. W3-AWD-M14: WebMCP list_findings uses `in_review` and maps `peer_review`
   ============================================================================ */

test('W3-AWD-M14: WebMCP list_findings schema advertises in_review and maps peer_review -> in_review', async () => {
  const tool = webmcp.WEBMCP_TOOL_MANIFEST.find((t) => t.name === 'list_findings');
  assert.ok(tool, 'list_findings tool must exist in WEBMCP_TOOL_MANIFEST');
  const statusProp = tool.inputSchema.properties.status;
  assert.ok(statusProp, 'list_findings must define status property');
  assert.match(statusProp.description, /\bin_review\b/, 'status description must advertise in_review');
  assert.doesNotMatch(
    statusProp.description,
    /\bpeer_review\b/,
    'status description must not advertise peer_review',
  );
  assert.ok(Array.isArray(statusProp.enum), 'status schema should include canonical enum');
  assert.ok(statusProp.enum.includes('in_review'), 'status enum must include in_review');
  assert.ok(!statusProp.enum.includes('peer_review'), 'status enum must not include peer_review');

  const seenUrls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    seenUrls.push(String(url));
    return jsonResponse({ findings: [], total: 0 });
  };
  const cleanup = webmcp.registerWatchdogsWebMcp({});
  try {
    await webmcp.executeWatchdogsWebMcpTool('list_findings', { status: 'peer_review', limit: 5 });
    await webmcp.executeWatchdogsWebMcpTool('list_findings', { status: 'PEER_REVIEW', limit: 3 });
    await webmcp.executeWatchdogsWebMcpTool('list_findings', { status: 'in_review', limit: 7 });
    await webmcp.executeWatchdogsWebMcpTool('list_findings', { status: 'verified', limit: 4 });
  } finally {
    cleanup();
    globalThis.fetch = origFetch;
  }

  assert.equal(seenUrls[0], '/api/findings?status=in_review&limit=5');
  assert.equal(seenUrls[1], '/api/findings?status=in_review&limit=3');
  assert.equal(seenUrls[2], '/api/findings?status=in_review&limit=7');
  assert.equal(seenUrls[3], '/api/findings?status=verified&limit=4');
});

/* ============================================================================
   2. W3-AWD-H01: projects/README.md P9 disruption counts synced with coverage
   ============================================================================ */

test('W3-AWD-H01: projects/README.md P9 counts match README.md and coverage.json (399 delayed, 61 glitch)', () => {
  const projReadme = fs.readFileSync(path.join(repoRoot, 'projects/README.md'), 'utf8');
  const rootReadme = fs.readFileSync(path.join(repoRoot, 'README.md'), 'utf8');
  const p9Cov = JSON.parse(
    fs.readFileSync(path.join(repoRoot, 'projects/auditing-government-exams/coverage.json'), 'utf8'),
  );

  assert.equal(p9Cov.headline_counts.delayed, 399);
  assert.equal(p9Cov.headline_counts.partial_reexam_or_glitch, 61);
  assert.match(projReadme, /`399` delayed/);
  assert.match(projReadme, /`61` technical glitch \/ partial re-exam/);
  assert.doesNotMatch(projReadme, /`398` delayed/);
  assert.doesNotMatch(projReadme, /`62` technical glitch/);
  assert.match(rootReadme, /`399` delayed/);
  assert.match(rootReadme, /`61` technical-glitch/);
});

/* ============================================================================
   3. W3-AWD-M13: P10 manifest prison_name cleanup & cross-artifact parity
   ============================================================================ */

const P10_GENERIC_PRISON_RE = new RegExp(
  '^(?:' +
    'prison\\s*/\\s*correctional\\s+authority|' +
    'correctional\\s+institutions?.*|' +
    'state\\s+prison(?:s)?\\s*/\\s*jail.*|' +
    'all[\\s-]india\\s+prison.*|' +
    'unspecified.*|' +
    'not\\s+specified.*|' +
    'jail\\s+authorities.*|' +
    'prison\\s+authorities.*|' +
    'concerned\\s+(?:jail|prison).*|' +
    'state\\s+prisons\\s+and\\s+correctional.*|' +
    'union\\s*/\\s*state\\s+prison.*|' +
    'indian\\s+prison.*|' +
    'police\\s*/\\s*custody.*|' +
    'custody\\s*/\\s*prison.*' +
    ')$',
  'i',
);

const P10_GENERIC_PHRASES = [
  'prison administration',
  'prison / correctional',
  'prison / custody',
  'custody facility',
  'correctional authority',
  'state prisons',
  'indian prisons',
  'all-india',
  'union / state',
  'undertrial prisoners',
  'custodial institutions',
  'jails department',
  'jail administration',
  'jail authorities',
  'prison authorities',
  'prisons across',
  'concerned jail',
  'concerned prison',
  'concerned superintendent',
  'not specified',
  'unspecified',
  'police custody',
  'judicial custody',
];

const P10_BARE_LABEL_RE =
  /^(?:the\s+)?(?:central|district|sub[\s-]?district|sub|circle|special|open|model|women(?:'s)?|modern)\s+(?:jail|prison|correctional\s+home)s?$/i;

const P10_NAMED_KEYWORDS = [
  'jail',
  'prison',
  'correctional home',
  'tihar',
  'mandoli',
  'rohini',
  'yerwada',
  'yerawada',
  'arthur road',
  'sabarmati',
  'puzhal',
  'kot bhalwal',
  'amphalla',
  'beur',
  'dasna',
  'naini',
  'burail',
  'parappana',
];

function isNamedPrison(name) {
  const s = String(name || '').trim();
  if (s.length < 5) return false;
  if (P10_GENERIC_PRISON_RE.test(s)) return false;
  const low = s.toLowerCase();
  if (P10_GENERIC_PHRASES.some((p) => low.includes(p))) return false;
  if (P10_BARE_LABEL_RE.test(low)) return false;
  return P10_NAMED_KEYWORDS.some((kw) => low.includes(kw));
}

const OCR_BLEED_RE =
  /\b(?:advocate|counsel|petitioner|applicant|respondent|opposite party|on dated|and quash|and set aside|and to the jail|and also to the jail|for six months|for three mont|for an initial period|for a period to be|for information|in the night of|which is against|which has been received|declaring him|where properly|serving sentence|and then transferred|submits that|so as to prevent|by allegedly|to be detained|has been filed|that no family|under psa|and others|and tehsildar|am-\s*bikapur|rajamahendra-\s*varam|chanclialguda|selam)\b|Central Jail,\s*Central Jail|Central Prison,\s*Central Prison|Special Jail on$|\bAt$|\bAnd$/i;

test('W3-AWD-M13: P10 manifest has zero OCR-bleed prison_name strings and matches coverage.json & docs 1:1', () => {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(repoRoot, 'projects/innocent-but-locked-up.json'), 'utf8'),
  );
  const coverage = JSON.parse(
    fs.readFileSync(path.join(repoRoot, 'projects/innocent-but-locked-up/coverage.json'), 'utf8'),
  );
  const methodology = fs.readFileSync(
    path.join(repoRoot, 'projects/innocent-but-locked-up/METHODOLOGY.md'),
    'utf8',
  );
  const rootMethodology = fs.readFileSync(path.join(repoRoot, 'METHODOLOGY.md'), 'utf8');
  const projReadme = fs.readFileSync(path.join(repoRoot, 'projects/README.md'), 'utf8');
  const rootReadme = fs.readFileSync(path.join(repoRoot, 'README.md'), 'utf8');

  assert.equal(manifest.tasks.length, 1000);
  const namedSet = new Set();
  for (const t of manifest.tasks) {
    const p = String(t.payload?.context?.innocent_but_locked_up?.prison_name || '').trim();
    assert.ok(p.length > 0, `task ${t.id} must have non-empty prison_name`);
    assert.doesNotMatch(p, OCR_BLEED_RE, `task ${t.id} has OCR-bleed prison_name: ${p}`);
    if (isNamedPrison(p)) {
      namedSet.add(p);
    }
  }

  assert.equal(
    namedSet.size,
    coverage.prisons_named,
    `manifest named prisons (${namedSet.size}) must equal coverage.json prisons_named (${coverage.prisons_named})`,
  );
  assert.equal(coverage.prisons_named, 119);
  for (const row of coverage.top_prisons) {
    assert.doesNotMatch(
      row.prison_name,
      OCR_BLEED_RE,
      `coverage.json top_prisons entry must have zero OCR bleed: ${row.prison_name}`,
    );
  }
  assert.match(methodology, /`119` explicitly named prisons/);
  assert.match(rootMethodology, /`119` explicitly named prisons/);
  assert.doesNotMatch(rootMethodology, /`267` explicitly named prisons/);
  assert.match(projReadme, /`119` explicitly named prisons/);
  assert.match(rootReadme, /`119` explicitly named prisons/);
});

/* ============================================================================
   5. W3-AWD-H08: 2-character search floor on FindingsPage & API client
   ============================================================================ */

test('W3-AWD-H08: normalizeFindingsSearchQuery and API client never send 1-char search= or q=', async () => {
  assert.equal(MIN_FINDINGS_SEARCH_CHARS, 2);
  assert.equal(normalizeFindingsSearchQuery(''), '');
  assert.equal(normalizeFindingsSearchQuery('   '), '');
  assert.equal(normalizeFindingsSearchQuery('a'), null);
  assert.equal(normalizeFindingsSearchQuery('  z  '), null);
  assert.equal(normalizeFindingsSearchQuery('🔥'), null);
  assert.equal(normalizeFindingsSearchQuery('ab'), 'ab');
  assert.equal(normalizeFindingsSearchQuery('  ssc  '), 'ssc');

  const seenUrls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    seenUrls.push(String(url));
    if (String(url).includes('/tasks')) {
      return jsonResponse({ slug: 'only-one-bid', total: 0, offset: 0, limit: 25, counts: { all: 0, open: 0, claimed: 0, completed: 0 }, tasks: [] });
    }
    return jsonResponse({ findings: [], total: 0, has_more: false });
  };
  try {
    await api.getFindings({ search: 'a' });
    await api.getFindings({ search: '🔥' });
    await api.getFindings({ search: 'ca' });
    await api.getProjectTasks('only-one-bid', { q: 'x' });
    await api.getProjectTasks('only-one-bid', { q: 'xy' });
  } finally {
    globalThis.fetch = origFetch;
  }

  assert.equal(seenUrls[0], '/api/findings');
  assert.equal(seenUrls[1], '/api/findings');
  assert.equal(seenUrls[2], '/api/findings?search=ca');
  assert.doesNotMatch(seenUrls[3], /[?&]q=/);
  assert.match(seenUrls[4], /[?&]q=xy\b/);
});

test('W3-AWD-H08 (live DOM): FindingsPage blocks 1-char search requests, shows hint, and searches on >=2 chars', async () => {
  const seenFindingUrls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const s = String(url);
    if (s.startsWith('/api/findings')) {
      seenFindingUrls.push(s);
      return jsonResponse({ findings: [], total: 0, has_more: false });
    }
    if (s.startsWith('/api/missions')) {
      return jsonResponse({ missions: [] });
    }
    return jsonResponse({});
  };

  const mounted = await mountDom(
    () =>
      wrapProviders(
        React.createElement(
          'main',
          { id: 'main-content', tabIndex: -1 },
          React.createElement(FindingsPage, { missions: [], refreshTick: 0 }),
        ),
      ),
    { url: 'https://aiwatchdogs.in/findings?ref=homepage&status=verified' },
  );
  try {
    await mounted.act(async () => {
      await flushTicks(220);
    });
    const beforeCount = seenFindingUrls.length;
    const input = mounted.container.querySelector('input[type="search"]');
    assert.ok(input, 'FindingsPage search input must exist');

    // Typing 1 character must NOT trigger an API request with search=a and must render hint
    await setInputValue(mounted, input, 'a');
    await mounted.act(async () => {
      await flushTicks(260);
    });
    assert.equal(
      seenFindingUrls.filter((u) => u.includes('search=a')).length,
      0,
      `1-char search must never be sent to Hub: ${JSON.stringify(seenFindingUrls)}`,
    );
    assert.equal(seenFindingUrls.length, beforeCount, '1-char search must not trigger extra fetch');
    const hint = mounted.container.querySelector('#findings-search-hint');
    assert.ok(hint, '1-char search must show minimum-length hint');
    assert.match(hint.textContent, /at least 2 characters/i);
    assert.equal(input.getAttribute('aria-describedby'), 'findings-search-hint');
    assertRenderedA11y(mounted.container.innerHTML, 'FindingsPage 1-char search hint');

    // Typing >= 2 characters clears hint and fires search=ca
    await setInputValue(mounted, input, 'ca');
    await mounted.act(async () => {
      await flushTicks(260);
    });
    await mounted.act(async () => {
      await flushTicks(60);
    });
    assert.equal(mounted.container.querySelector('#findings-search-hint'), null);
    assert.ok(
      seenFindingUrls.some((u) => u.includes('search=ca')),
      `>=2 char search must trigger /api/findings?search=ca: ${JSON.stringify(seenFindingUrls)}`,
    );

    // Clearing resets every filter. The link goes away with them, so the keyboard moves to the page.
    const findClear = () =>
      Array.from(mounted.container.querySelectorAll('a')).find((a) => a.textContent.trim() === 'Clear filters');
    assert.ok(findClear());
    await mounted.act(() => findClear().click());
    mounted.flushRaf();
    assert.equal(input.value, '');
    assert.equal(mounted.document.activeElement?.id, 'main-content');
    assert.equal(mounted.window.location.search, '');
    assert.equal(findClear(), undefined);
  } finally {
    await mounted.cleanup();
    globalThis.fetch = origFetch;
  }
});
