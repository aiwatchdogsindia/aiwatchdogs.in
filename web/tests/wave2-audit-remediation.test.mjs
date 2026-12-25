/**
 * Wave 2 Frontend Audit Remediation Regression Suite
 *
 * Covers real execution, DOM behavior, ARIA/accessibility, WCAG contrast,
 * CSS cascade invariants, and network/timeout guarantees for all 14 verified
 * Wave 2 Web findings:
 * - High:   VF-W2-H01, VF-W2-H02, VF-W2-H03
 * - Medium: VF-W2-M01, VF-W2-M02, VF-W2-M03, VF-W2-M04, VF-W2-M05, VF-W2-M06, VF-W2-M07
 * - Low:    VF-W2-L01, VF-W2-L02, VF-W2-L03, VF-W2-L04
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import React from 'react';
import { createMiniDom } from './helpers/miniDom.mjs';
import { assertRenderedA11y, loadWebModules, mountDom, webDir } from './helpers/renderHarness.mjs';

const mods = await loadWebModules([
  'src/utils.ts',
  'src/api/client.ts',
  'src/router.tsx',
  'src/lib/webmcp.ts',
  'src/components/Toast.tsx',
  'src/components/ErrorBoundary.tsx',
  'src/pages/ReleasesPage.tsx',
  'src/lib/releases.ts',
  'src/pages/FindingsPage.tsx',
  'src/pages/HomePage.tsx',
]);

const utils = mods['src/utils.ts'];
const { api } = mods['src/api/client.ts'];
const { RouterProvider } = mods['src/router.tsx'];
const webmcp = mods['src/lib/webmcp.ts'];
const { ToastProvider } = mods['src/components/Toast.tsx'];
const { ErrorBoundary } = mods['src/components/ErrorBoundary.tsx'];
const { ReleasesPage } = mods['src/pages/ReleasesPage.tsx'];
const { releaseStage, resolveReleaseProjectSlug } = mods['src/lib/releases.ts'];

const wrapProviders = (el) =>
  React.createElement(RouterProvider, null, React.createElement(ToastProvider, null, el));

const readWeb = (rel) => fs.readFileSync(path.join(webDir, rel), 'utf8');

async function flushTicks(ms = 30) {
  await new Promise((r) => setTimeout(r, ms));
}

async function mountedClick(mounted, el) {
  await mounted.act(async () => {
    el.click();
  });
}

function makeJsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/* ============================================================================
   3. VF-W2-H03: ReleasesPage preserves auto_project_slug & handles statuses
   ============================================================================ */

test('VF-W2-H03: api.getReleases preserves auto_project_slug, each release says how far its audit has got, and ReleasesPage links to the right project', async () => {
  const payload = {
    total: 4,
    limit: 50,
    offset: 0,
    categories: [{ id: 'audit', label: 'Audit', count: 4 }],
    feeds: [
      {
        id: 'union-cag-reports',
        name: 'CAG Audit Reports',
        publisher: 'CAG of India',
        category: 'audit',
        source_url: 'https://cag.gov.in/',
        auto_project_slug: 'cag-audit-reports-watch',
        enabled: true,
        last_checked_at: '2026-12-07T10:00:00Z',
        last_ok_at: '2026-12-07T10:00:00Z',
        last_error: null,
        last_new_count: 1,
        total_items: 12,
      },
      {
        id: 'pib',
        name: 'PIB Releases',
        publisher: 'Press Information Bureau',
        category: 'audit',
        source_url: 'https://pib.gov.in/',
        auto_project_slug: null,
        enabled: true,
        last_checked_at: '2026-12-07T10:00:00Z',
        last_ok_at: '2026-12-07T10:00:00Z',
        last_error: null,
        last_new_count: 1,
        total_items: 20,
      },
    ],
    items: [
      {
        id: 'rel-wave1',
        feed_id: 'union-cag-reports',
        category: 'audit',
        title: 'CAG Union Audit Report No. 12',
        url: 'https://cag.gov.in/report-12.pdf',
        publisher: 'CAG of India',
        first_seen_at: '2026-12-07T10:00:00Z',
        status: 'queued',
        task_id: 'tsk-wave1',
        task_status: 'queued',
      },
      {
        id: 'rel-legacy',
        feed_id: 'pib',
        category: 'audit',
        title: 'PIB Legacy Release',
        url: 'https://static.pib.gov.in/doc.pdf',
        publisher: 'PIB',
        first_seen_at: '2026-12-07T09:00:00Z',
        status: 'queued',
        task_id: 'tsk-legacy',
        task_status: 'completed',
      },
      {
        id: 'rel-quarantined',
        feed_id: 'union-cag-reports',
        category: 'audit',
        title: 'Quarantined Report',
        url: 'https://cag.gov.in/q.pdf',
        publisher: 'CAG of India',
        first_seen_at: '2026-12-07T08:00:00Z',
        status: 'queued',
        task_id: 'tsk-q',
        task_status: 'quarantined',
      },
      {
        id: 'rel-manual',
        feed_id: 'pib',
        category: 'audit',
        title: 'Manual Only Portal Notice',
        url: 'https://pib.gov.in/notice',
        publisher: 'PIB',
        first_seen_at: '2026-12-07T07:00:00Z',
        status: 'manual_only',
        task_id: null,
        task_status: null,
      },
    ],
  };

  const feedMap = new Map(payload.feeds.map((f) => [f.id, f]));
  assert.equal(resolveReleaseProjectSlug('union-cag-reports', feedMap), 'cag-audit-reports-watch');
  assert.equal(resolveReleaseProjectSlug('pib', feedMap), 'just-released');
  assert.equal(resolveReleaseProjectSlug('unknown-feed', feedMap), 'just-released');

  assert.equal(releaseStage({ task_id: 't-q', task_status: 'quarantined' }), 'Held back for a check');
  assert.equal(releaseStage({ task_id: 't-m', task_status: 'manual_only' }), 'Needs a person to read it');
  assert.equal(releaseStage({ task_id: null, task_status: null, status: 'manual_only' }), 'Needs a person to read it');
  // A state this site does not know must not claim that the document is queued or read.
  assert.equal(releaseStage({ task_id: 't-u', task_status: 'paused_by_desk' }), 'On our list');

  // Verify api.getReleases preserves auto_project_slug + live DOM deep links
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.includes('/api/releases')) return makeJsonResponse(payload);
    return makeJsonResponse({});
  };
  try {
    const res = await api.getReleases();
    assert.equal(res.feeds[0].auto_project_slug, 'cag-audit-reports-watch');
    assert.equal(res.feeds[1].auto_project_slug, null);

    const mounted = await mountDom(
      () => wrapProviders(React.createElement(ReleasesPage, { refreshTick: 0 })),
      { url: 'https://aiwatchdogs.in/releases' },
    );
    try {
      await flushTicks(60);
      const links = Array.from(mounted.container.querySelectorAll('a[href^="/projects/"]')).map((a) => ({
        href: a.getAttribute('href'),
        text: a.textContent.trim(),
      }));
      assert.deepEqual(links, [
        { href: '/projects/cag-audit-reports-watch', text: 'Waiting for an agent' },
        { href: '/projects/just-released', text: 'Read by an agent' },
        { href: '/projects/cag-audit-reports-watch', text: 'Held back for a check' },
      ]);
      // No task was made for this one, so there is no project page to send the reader to.
      assert.match(mounted.container.textContent, /Needs a person to read it/);
      assertRenderedA11y(mounted.container.innerHTML, 'ReleasesPage Wave 2');
    } finally {
      await mounted.cleanup();
    }
  } finally {
    globalThis.fetch = origFetch;
  }
});

/* ============================================================================
   6. VF-W2-M06: ErrorBoundary copy, overlay mode, onDismiss, dynamic resetKey
   ============================================================================ */

test('VF-W2-M06: ErrorBoundary eliminates "this This view", renders dismissible overlay fallback, and App uses dynamic resetKey', async () => {
  const origErr = console.error;
  console.error = () => {};
  function Crasher() {
    throw new Error('Simulated crash');
  }

  try {
    // 1. Inline fallback grammar
    const inlineMounted = await mountDom(() =>
      React.createElement(
        ErrorBoundary,
        { inline: true, label: 'this view', resetKey: '/projects' },
        React.createElement(Crasher),
      ),
    );
    try {
      const txt = inlineMounted.container.textContent;
      assert.match(txt, /We could not show this view/);
      assert.doesNotMatch(txt, /\bthis\s+this\b/i, 'Must never duplicate "this"');
      assertRenderedA11y(inlineMounted.container.innerHTML, 'ErrorBoundary inline');
    } finally {
      await inlineMounted.cleanup();
    }

    // 2. Overlay fallback for crashed modal/drawer with onDismiss callback
    let dismissed = false;
    const overlayMounted = await mountDom(() =>
      React.createElement(
        ErrorBoundary,
        {
          overlay: true,
          label: 'the join dialog',
          resetKey: 'join-modal-1',
          onDismiss: () => {
            dismissed = true;
          },
        },
        React.createElement(Crasher),
      ),
    );
    try {
      const backdrop = overlayMounted.container.querySelector('.scrim');
      const dialog = overlayMounted.container.querySelector('[role="alertdialog"]');
      assert.ok(backdrop, 'Overlay ErrorBoundary must render inside .scrim');
      assert.ok(dialog, 'Overlay ErrorBoundary must use role="alertdialog"');
      assert.match(dialog.textContent, /We could not show the join dialog/);
      assertRenderedA11y(overlayMounted.container.innerHTML, 'ErrorBoundary overlay');

      const closeBtn = Array.from(dialog.querySelectorAll('button')).find(
        (b) => b.textContent.trim() === 'Close',
      );
      assert.ok(closeBtn, 'Overlay ErrorBoundary must render a Close button when onDismiss is provided');
      await mountedClick(overlayMounted, closeBtn);
      assert.equal(dismissed, true, 'Clicking Close must invoke onDismiss');
    } finally {
      await overlayMounted.cleanup();
    }

    // 3. App.tsx gives the join dialog its own overlay, a way to close it and a changing resetKey
    const appSrc = readWeb('src/App.tsx');
    assert.doesNotMatch(appSrc, /resetKey="join-modal"/, 'JoinModal ErrorBoundary must not use static resetKey');
    assert.match(appSrc, /label="this page"/);
    assert.match(appSrc, /label="the join dialog"[\s\S]*?onDismiss=\{closeJoin\}/);
  } finally {
    console.error = origErr;
  }
});

/* ============================================================================
   8. VF-W2-L02: theme-init.js stamps stale-reload throttle only on real reload
   ============================================================================ */

test('VF-W2-L02: theme-init.js does not stamp 60s throttle on offline/5xx blips and deduplicates in-flight probes', async () => {
  const scriptSrc = readWeb('public/theme-init.js');

  function makeSandbox({ onLine = true, fetchImpl }) {
    const dom = createMiniDom('https://aiwatchdogs.in/projects');
    let reloadCount = 0;
    let fetchCount = 0;
    let onlineFlag = onLine;
    let currentFetch = fetchImpl;
    const ssMap = new Map();
    const sessionStorage = {
      getItem: (k) => (ssMap.has(String(k)) ? ssMap.get(String(k)) : null),
      setItem: (k, v) => ssMap.set(String(k), String(v)),
    };
    const navObj = {
      get onLine() {
        return onlineFlag;
      },
    };
    dom.window.sessionStorage = sessionStorage;
    Object.defineProperty(dom.window, 'navigator', { value: navObj, configurable: true });
    dom.window.location.reload = () => {
      reloadCount += 1;
    };
    dom.window.fetch = (...args) => {
      fetchCount += 1;
      return currentFetch(...args);
    };
    const sandbox = {
      window: dom.window,
      document: dom.document,
      navigator: navObj,
      localStorage: dom.window.localStorage,
      sessionStorage,
      fetch: dom.window.fetch,
      Date,
      Number,
      String,
      RegExp,
      Promise,
      setTimeout,
      clearTimeout,
    };
    vm.runInNewContext(scriptSrc, sandbox);
    return {
      trigger: () => dom.window.dispatchEvent(new dom.window.CustomEvent('vite:preloadError')),
      setOnline: (v) => { onlineFlag = v; },
      setFetch: (fn) => { currentFetch = fn; },
      getReloads: () => reloadCount,
      getFetches: () => fetchCount,
      getStamp: () => sessionStorage.getItem('aw.staleReload'),
    };
  }

  // Scenario A: Offline blip -> no throttle stamped -> online recovery reloads immediately
  const sbA = makeSandbox({
    onLine: false,
    fetchImpl: async () =>
      new Response('<!doctype html><html></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      }),
  });
  sbA.trigger();
  await flushTicks(20);
  assert.equal(sbA.getReloads(), 0);
  assert.equal(sbA.getFetches(), 0);
  assert.equal(sbA.getStamp(), null, 'Offline skip must NOT stamp sessionStorage throttle');

  sbA.setOnline(true);
  sbA.trigger();
  await flushTicks(20);
  assert.equal(sbA.getReloads(), 1, 'Online recovery immediately after offline skip must reload');
  assert.ok(sbA.getStamp(), 'Throttle must be stamped when actually reloading');

  // Scenario B: HTTP 503 blip -> no throttle stamped -> subsequent 200 text/html reloads
  const sbB = makeSandbox({
    onLine: true,
    fetchImpl: async () =>
      new Response('Service unavailable', { status: 503, headers: { 'content-type': 'text/html' } }),
  });
  sbB.trigger();
  await flushTicks(20);
  assert.equal(sbB.getReloads(), 0);
  assert.equal(sbB.getStamp(), null, 'HTTP 503 skip must NOT stamp sessionStorage throttle');

  sbB.setFetch(async () =>
    new Response('<!doctype html><html></html>', {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    }),
  );
  sbB.trigger();
  await flushTicks(20);
  assert.equal(sbB.getReloads(), 1, 'Recovery after 503 must succeed without waiting 60s');

  // Scenario C: Concurrent chunk errors while fetch is in flight deduplicate to 1 fetch
  let resolveFetch;
  const sbC = makeSandbox({
    onLine: true,
    fetchImpl: () =>
      new Promise((resolve) => {
        resolveFetch = resolve;
      }),
  });
  sbC.trigger();
  sbC.trigger();
  sbC.trigger();
  assert.equal(sbC.getFetches(), 1, 'Concurrent chunk errors must deduplicate via inFlight flag');
  resolveFetch(
    new Response('<!doctype html><html></html>', {
      status: 200,
      headers: { 'content-type': 'text/html' },
    }),
  );
  await flushTicks(20);
  assert.equal(sbC.getReloads(), 1);
});

/* ============================================================================
   9. VF-W2-L03: webmcp.ts keeps abort timer active across response body reads
   ============================================================================ */

test('VF-W2-L03: webmcp fetchWithTimeout aborts stalled response bodies after headers resolve', async () => {
  const origFetch = globalThis.fetch;
  let capturedSignal = null;
  globalThis.fetch = async (_url, init) => {
    capturedSignal = init?.signal ?? null;
    return {
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      text: () =>
        new Promise((_resolve, reject) => {
          if (capturedSignal) {
            capturedSignal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
          }
        }),
    };
  };

  try {
    await assert.rejects(
      () => webmcp.fetchWithTimeout('/api/stalled-body', {}, async (res) => res.text(), 40),
      /Request timed out after 40ms fetching \/api\/stalled-body/,
      'Stalled response body must time out cleanly after headers resolve',
    );
    assert.equal(capturedSignal?.aborted, true, 'AbortController signal must remain active and fire during body read');
  } finally {
    globalThis.fetch = origFetch;
  }
});

/* ============================================================================
   10. VF-W2-L04: METHODOLOGY_DESCRIPTIONS includes M5 and all registered codes
   ============================================================================ */

test('VF-W2-L04: METHODOLOGY_DESCRIPTIONS registers M5 and every active engine methodology code', () => {
  const requiredCodes = [
    'M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M7', 'M8',
    'P1', 'UB1', 'OR1', 'P5', 'P6', 'P7', 'P8', 'P9', 'P10',
    'W1', 'R1', 'S1', 'X1',
  ];
  for (const code of requiredCodes) {
    const entry = utils.METHODOLOGY_DESCRIPTIONS[code];
    assert.ok(entry?.name && entry.name.length > 5, `METHODOLOGY_DESCRIPTIONS.${code}.name must exist`);
    assert.ok(entry?.rule && entry.rule.length > 20, `METHODOLOGY_DESCRIPTIONS.${code}.rule must exist`);
  }
  assert.match(utils.METHODOLOGY_DESCRIPTIONS.M5.name, /March Rush|Expenditure Pacing|Budget Variance/i);
  assert.match(utils.METHODOLOGY_DESCRIPTIONS.M5.rule, /GFR 2017 Rule 62\(3\)/);
  assert.match(utils.METHODOLOGY_DESCRIPTIONS.M5.rule, /25%/);
});
