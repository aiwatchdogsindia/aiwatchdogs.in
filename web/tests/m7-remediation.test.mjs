import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { loadWebModule, loadWebModules, mountDom } from './helpers/renderHarness.mjs';

const mods = await loadWebModules([
  'src/api/client.ts',
  'src/router.tsx',
  'src/App.tsx',
  'src/lib/hubStatus.ts',
  'src/lib/routeMeta.ts',
  'src/lib/resource.ts',
  'src/lib/webmcp.ts',
  'src/components/AgentView.tsx',
  'src/components/Toast.tsx',
  'src/components/SystemStatus.tsx',
  'src/pages/HomePage.tsx',
  'src/pages/BriefPage.tsx',
  'src/pages/FindingsPage.tsx',
]);

const { api, deriveLiveSwarmSnapshot } = mods['src/api/client.ts'];
const { RouterProvider } = mods['src/router.tsx'];
const { App } = mods['src/App.tsx'];
const { backfillRecentJoinsFromHead } = mods['src/lib/hubStatus.ts'];
const { resolveRouteMeta } = mods['src/lib/routeMeta.ts'];
const { clearResources } = mods['src/lib/resource.ts'];
const { routeToMarkdownPath } = mods['src/lib/webmcp.ts'];
const { AgentViewProvider } = mods['src/components/AgentView.tsx'];
const { ToastProvider } = mods['src/components/Toast.tsx'];
const { SystemStatus } = mods['src/components/SystemStatus.tsx'];
const { HomePage, mergeHomeContributors } = mods['src/pages/HomePage.tsx'];
const { BriefPage } = mods['src/pages/BriefPage.tsx'];
const { FindingsPage } = mods['src/pages/FindingsPage.tsx'];

function wrapProviders(child) {
  return React.createElement(
    RouterProvider,
    null,
    React.createElement(
      AgentViewProvider,
      null,
      React.createElement(ToastProvider, null, child),
    ),
  );
}

async function flushMicrotasks(rounds = 4) {
  for (let i = 0; i < rounds; i++) {
    await Promise.resolve();
  }
}

test('F088 & F133: the live snapshot counts primary tasks only, and recent_joins is filled from head.just_joined', () => {
  // F088 unit test: deriveLiveSwarmSnapshot derives primary tasks_queued from missions
  const snap = deriveLiveSwarmSnapshot({
    stats: {
      tasks_completed: 40,
      tasks_queued: 70,
    },
    missions: [
      {
        slug: 'police-finances',
        title: 'Police Finances',
        status: 'active',
        total_tasks: 100,
        completed_tasks: 40,
        claimed_tasks: 5,
        queued_tasks: 55,
        peer_checks_open: 15,
      },
    ],
    active_nodes: [],
  });
  assert.equal(snap.progress.tasks_total, 100);
  assert.equal(snap.progress.tasks_queued, 55);

  // F133 unit test: backfillRecentJoinsFromHead fills empty recent_joins from head.just_joined
  const filled = backfillRecentJoinsFromHead(
    { ...snap, recent_joins: [] },
    {
      just_joined: [
        { handle: 'fresh_agent', joined_at: '2026-04-02T00:00:00Z', coding_agent: 'codex' },
      ],
    },
  );
  assert.equal(filled?.recent_joins?.length, 1);
  assert.equal(filled?.recent_joins?.[0]?.handle, 'fresh_agent');
});

test('F134: resolveRouteMeta names each route and App moves focus to #main-content and updates document.title on navigation', async () => {
  assert.match(resolveRouteMeta('/findings', '', []).title, /Findings/);
  assert.match(resolveRouteMeta('/live', '', []).title, /Live/);
  assert.match(
    resolveRouteMeta('/projects/police-finances', '', [
      { slug: 'police-finances', title: 'Police Finances' },
    ]).title,
    /Police Finances/,
  );

  // Mock fetch minimally for App mount
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    const jsonResp = (payload) => ({
      ok: true,
      status: 200,
      headers: new Map([['content-type', 'application/json']]),
      text: async () => JSON.stringify(payload),
      json: async () => payload,
    });
    if (u.startsWith('/health')) {
      return jsonResp({ status: 'ok' });
    }
    if (u.startsWith('/api/head')) {
      return jsonResp({ stats: {}, missions: [], contributors: [], findings: [], just_joined: [] });
    }
    return jsonResp({});
  };

  const mounted = await mountDom(() => React.createElement(App, null), {
    url: 'https://aiwatchdogs.in/',
  });
  try {
    await mounted.act(async () => {
      await flushMicrotasks(8);
    });
    const findingsLink = mounted.container.querySelector('a[href="/findings"]');
    assert.ok(findingsLink, 'Expected /findings nav link in App');
    await mounted.act(async () => {
      findingsLink.click();
      await flushMicrotasks(6);
    });
    mounted.flushRaf();
    assert.match(mounted.document.title, /Findings/);
    const mainEl = mounted.container.querySelector('#main-content');
    assert.ok(mainEl, 'Expected #main-content landmark');
    assert.equal(mounted.document.activeElement?.id, 'main-content');
    assert.ok(mounted.document.activeElement === mainEl, 'Expected document.activeElement to be #main-content');
  } finally {
    globalThis.fetch = origFetch;
    await mounted.cleanup();
  }
});

test('F136: FindingsPage clamps out-of-range ?page=N cleanly instead of rendering "No findings yet" + "Page 9 of 2"', async () => {
  clearResources();
  const origGetMissions = api.getMissions;
  const origGetFindings = api.getFindings;
  api.getMissions = async () => ({ missions: [] });
  api.getFindings = async ({ offset }) => {
    if (offset > 0) {
      return {
        items: [],
        findings: [],
        total: 30,
        limit: 30,
        offset,
      };
    }
    return {
      items: Array.from({ length: 30 }, (_, i) => ({
        id: `f-${i + 1}`,
        project_slug: 'police-finances',
        title: `Finding ${i + 1}`,
        severity: 'medium',
        status: 'verified',
        created_at: '2026-04-01T00:00:00Z',
      })),
      total: 30,
      limit: 30,
      offset: 0,
    };
  };

  const mounted = await mountDom(
    () =>
      wrapProviders(
        React.createElement(FindingsPage, {
          onSelectFinding: () => {},
          refreshTick: 0,
        }),
      ),
    { url: 'https://aiwatchdogs.in/findings?page=9' },
  );
  try {
    await mounted.act(async () => {
      await new Promise((r) => setTimeout(r, 220));
      await flushMicrotasks(10);
    });
    await mounted.act(async () => {
      await new Promise((r) => setTimeout(r, 220));
      await flushMicrotasks(10);
    });
    const text = mounted.container.textContent || '';
    assert.doesNotMatch(text, /No findings yet/);
    assert.equal(mounted.window.location.search, '', 'The address moves to the last page that exists');
    assert.match(text, /Finding 1/);
  } finally {
    api.getMissions = origGetMissions;
    api.getFindings = origGetFindings;
    await mounted.cleanup();
  }
});

test('F137: routeToMarkdownPath resolves ?finding=<id> regardless of base pathname', () => {
  assert.equal(routeToMarkdownPath('/', '?finding=f-42'), '/findings/f-42.md');
  assert.equal(routeToMarkdownPath('/projects/police-finances', '?finding=f-42'), '/findings/f-42.md');
  assert.equal(routeToMarkdownPath('/findings', '?finding=f%2D42'), '/findings/f-42.md');
});

test('F139: SystemStatus aborts hung /health requests after 10s timeout, transitions to unreachable, and reschedules', async () => {
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;
  const origFetch = globalThis.fetch;

  const scheduledCallbacks = [];
  let nextTimerId = 1;
  const clearedIds = new Set();

  globalThis.setTimeout = (fn, delay) => {
    const id = nextTimerId++;
    scheduledCallbacks.push({ id, fn, delay });
    return id;
  };
  globalThis.clearTimeout = (id) => {
    clearedIds.add(id);
  };

  let receivedSignal = null;
  globalThis.fetch = async (_url, opts) => {
    receivedSignal = opts?.signal;
    return new Promise((_resolve, reject) => {
      opts?.signal?.addEventListener('abort', () => {
        const err = new Error('The operation was aborted');
        err.name = 'AbortError';
        reject(err);
      });
    });
  };

  const mounted = await mountDom(() => React.createElement(SystemStatus, null));
  try {
    assert.ok(receivedSignal, 'SystemStatus should pass AbortSignal to /health fetch');
    const timeoutEntry = scheduledCallbacks.find((c) => c.delay === 10_000 && !clearedIds.has(c.id));
    assert.ok(timeoutEntry, 'Expected 10_000ms timeout timer');

    await mounted.act(async () => {
      timeoutEntry.fn();
      await flushMicrotasks(6);
    });

    assert.equal(receivedSignal.aborted, true);
    assert.match(mounted.container.textContent || '', /Hub cannot be reached/);
    const recheckEntry = scheduledCallbacks.find((c) => c.delay === 60_000 && !clearedIds.has(c.id));
    assert.ok(recheckEntry, 'Expected 60_000ms recheck timer to still be scheduled after timeout');
  } finally {
    globalThis.setTimeout = origSetTimeout;
    globalThis.clearTimeout = origClearTimeout;
    globalThis.fetch = origFetch;
    await mounted.cleanup();
  }
});

test('F140: loadVisitorCount coordinates across concurrent calls/tabs with pre-claimed aw.visited and navigator.locks without double-POSTing', async () => {
  const origWindow = globalThis.window;
  const origNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const origFetch = globalThis.fetch;

  const store = new Map();
  let postCount = 0;
  let getCount = 0;
  let sawPreClaimDuringPost = false;
  let lockUsed = false;

  globalThis.window = {
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => {
        store.set(k, String(v));
      },
      removeItem: (k) => {
        store.delete(k);
      },
    },
  };
  let lockChain = Promise.resolve();
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      locks: {
        request: async (_name, cb) => {
          lockUsed = true;
          const run = lockChain.then(() => cb());
          lockChain = run.catch(() => {});
          return run;
        },
      },
    },
  });
  globalThis.fetch = async (_url, opts) => {
    if (opts?.method === 'POST') {
      postCount++;
      sawPreClaimDuringPost = String(store.get('aw.visited') || '').startsWith('claiming:');
    } else {
      getCount++;
    }
    const payload = { visitors: 101 };
    return {
      ok: true,
      status: 200,
      headers: new Map([['content-type', 'application/json']]),
      text: async () => JSON.stringify(payload),
      json: async () => payload,
    };
  };

  try {
    // 1. Two independent tab module instances racing with navigator.locks
    const tab1 = await loadWebModule('src/lib/visitors.ts', { fresh: true });
    const tab2 = await loadWebModule('src/lib/visitors.ts', { fresh: true });
    const [r1, r2] = await Promise.all([tab1.loadVisitorCount(), tab2.loadVisitorCount()]);
    assert.equal(lockUsed, true);
    assert.equal(postCount, 1);
    assert.equal(getCount, 1);
    assert.equal(sawPreClaimDuringPost, true);
    assert.equal(r1, 101);
    assert.equal(r2, 101);
    assert.ok(!String(store.get('aw.visited') || '').startsWith('claiming:'));
    assert.ok(!Number.isNaN(Date.parse(String(store.get('aw.visited') || ''))));

    // 2. Two independent tab module instances racing WITHOUT navigator.locks (localStorage pre-claim fallback)
    store.clear();
    postCount = 0;
    getCount = 0;
    sawPreClaimDuringPost = false;
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {},
    });
    const fallbackTab1 = await loadWebModule('src/lib/visitors.ts', { fresh: true });
    const fallbackTab2 = await loadWebModule('src/lib/visitors.ts', { fresh: true });
    const [f1, f2] = await Promise.all([
      fallbackTab1.loadVisitorCount(),
      fallbackTab2.loadVisitorCount(),
    ]);
    assert.equal(postCount, 1);
    assert.equal(getCount, 1);
    assert.equal(sawPreClaimDuringPost, true);
    assert.equal(f1, 101);
    assert.equal(f2, 101);
  } finally {
    globalThis.window = origWindow;
    if (origNavigatorDesc) {
      Object.defineProperty(globalThis, 'navigator', origNavigatorDesc);
    } else {
      delete globalThis.navigator;
    }
    globalThis.fetch = origFetch;
  }
});
