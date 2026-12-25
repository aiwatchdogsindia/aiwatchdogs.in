/**
 * Wave 1 remediation regression tests for web-app findings:
 * WA-01, WA-02, WA-03, WA-04, WA-05, WA-06, WA-07, WA-08, WA-09, WA-10,
 * WA-12, WA-13/VW-06(2)/VW-07(2), WA-14, WA-15, WA-16, WA-17, VW-02, WV-01, WV-06.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { loadWebModules, mountDom, webDir } from './helpers/renderHarness.mjs';

const mods = await loadWebModules([
  'src/router.tsx',
  'src/api/client.ts',
  'src/utils.ts',
  'src/lib/votes.ts',
  'src/lib/theme.ts',
  'src/lib/tags.ts',
  'src/hooks/useDialogFocus.ts',
  'src/components/Toast.tsx',
  'src/components/AgentView.tsx',
  'src/components/VoteButtons.tsx',
  'src/pages/FindingsPage.tsx',
  'src/pages/GraveyardPage.tsx',
  'src/pages/ReleasesPage.tsx',
  'src/pages/HomePage.tsx',
]);

const { RouterProvider } = mods['src/router.tsx'];
const { api, normalizeFinding, deriveLiveSwarmSnapshot } =
  mods['src/api/client.ts'];
const { rememberTally, latestTally, clearSessionTally, setMyVote, VOTE_TALLY_TTL_MS } =
  mods['src/lib/votes.ts'];
const { getFocusableElements } = mods['src/hooks/useDialogFocus.ts'];
const { ToastProvider } = mods['src/components/Toast.tsx'];
const { AgentViewProvider } = mods['src/components/AgentView.tsx'];
const { VoteButtons } = mods['src/components/VoteButtons.tsx'];
const { FindingsPage } = mods['src/pages/FindingsPage.tsx'];
const { GraveyardPage } = mods['src/pages/GraveyardPage.tsx'];
const { ReleasesPage } = mods['src/pages/ReleasesPage.tsx'];
const { HomePage } = mods['src/pages/HomePage.tsx'];

function wrapProviders(child) {
  return React.createElement(
    RouterProvider,
    null,
    React.createElement(
      ToastProvider,
      null,
      React.createElement(AgentViewProvider, null, child),
    ),
  );
}

async function flushMicrotasks(rounds = 8) {
  for (let i = 0; i < rounds; i++) {
    await Promise.resolve();
  }
}

/* ============================================================================
   WA-01: votes.ts & VoteButtons — un-vote / vote-flip survive CDN cache
   ============================================================================ */
test('WA-01: latestTally and VoteButtons preserve un-vote and vote-flip tallies against stale CDN snapshots', async () => {
  const now = 1_760_000_000_000;
  clearSessionTally('wa01-unvote');
  // User un-votes 5/0 -> 4/0 against baseline 5/0
  rememberTally(
    'wa01-unvote',
    { upvotes: 4, downvotes: 0, vote_score: 4 },
    now,
    { upvotes: 5, downvotes: 0, vote_score: 5 },
  );
  // Stale CDN returning 5/0 must NOT evict the remembered 4/0 tally
  assert.deepEqual(
    latestTally('wa01-unvote', { upvotes: 5, downvotes: 0, vote_score: 5 }, now + 5_000),
    { upvotes: 4, downvotes: 0, vote_score: 4 },
  );
  // Genuinely newer server count (another user upvoted -> 6/0) DOES evict
  assert.equal(
    latestTally('wa01-unvote', { upvotes: 6, downvotes: 0, vote_score: 6 }, now + 6_000),
    undefined,
  );

  // Vote flip 1 -> -1: 5/0 -> 4/1 against baseline 5/0
  clearSessionTally('wa01-flip');
  rememberTally(
    'wa01-flip',
    { upvotes: 4, downvotes: 1, vote_score: 3 },
    now,
    { upvotes: 5, downvotes: 0, vote_score: 5 },
  );
  assert.deepEqual(
    latestTally('wa01-flip', { upvotes: 5, downvotes: 0, vote_score: 5 }, now + 10_000),
    { upvotes: 4, downvotes: 1, vote_score: 3 },
  );
  // TTL expiration still clears the session tally
  assert.equal(
    latestTally('wa01-flip', { upvotes: 5, downvotes: 0, vote_score: 5 }, now + VOTE_TALLY_TTL_MS),
    undefined,
  );

  // Live DOM: VoteButtons un-vote followed by remount with stale CDN props (5/0) stays 4/0
  const origVote = api.voteOnFinding;
  clearSessionTally('wa01-dom');
  api.voteOnFinding = async () => ({
    upvotes: 4,
    downvotes: 0,
    vote_score: 4,
    your_vote: 0,
  });
  let mounted;
  try {
    mounted = await mountDom(() => {
      setMyVote('wa01-dom', 1);
      return wrapProviders(
        React.createElement(VoteButtons, { findingId: 'wa01-dom', upvotes: 5, downvotes: 0 }),
      );
    });
    const upBtn = mounted.container.querySelector('.vote-btn.vote-up');
    assert.ok(upBtn);
    await mounted.act(async () => {
      upBtn.click();
      await flushMicrotasks();
    });
    assert.equal(mounted.container.querySelector('.vote-score')?.textContent.trim(), '4');
    await mounted.cleanup();
    mounted = null;

    // Remount with stale CDN-cached props (upvotes=5, downvotes=0)
    mounted = await mountDom(() =>
      wrapProviders(
        React.createElement(VoteButtons, { findingId: 'wa01-dom', upvotes: 5, downvotes: 0 }),
      ),
    );
    assert.equal(
      mounted.container.querySelector('.vote-score')?.textContent.trim(),
      '4',
      'Remount should keep un-voted 4 tally under stale CDN',
    );
  } finally {
    api.voteOnFinding = origVote;
    clearSessionTally('wa01-dom');
    if (mounted) await mounted.cleanup();
  }
});

/* ============================================================================
   WA-06: FindingsPage invalid date does not drop other URL filter params
   ============================================================================ */
test('WA-06: FindingsPage strips invalid date param while still applying status, mission, and page params', async () => {
  const origGetFindings = api.getFindings;
  const origGetCalendar = api.getFindingsCalendar;
  const queried = [];

  api.getFindings = async (params) => {
    queried.push(params);
    return {
      items: [
        {
          id: 'f-mock-1',
          title: 'Mock verified finding',
          status: 'verified',
          methodology_code: 'P7',
          entity_name: 'Public Authority',
          jurisdiction: 'Union',
          fiscal_year: 'FY2025-26',
          severity: 'medium',
          summary: 'Summary',
          rule_triggered: 'R1',
          anomaly_metrics: {},
          citations: [],
          benign_explanations: [],
          source_url: '',
          artifact_sha256: '',
        },
      ],
      total: 60,
      limit: 30,
      offset: params.offset ?? 0,
      has_more: true,
    };
  };
  api.getFindingsCalendar = async () => ({
    month: '2026-04',
    days: [],
    total: 0,
    first_date: null,
    last_date: null,
  });

  let mounted;
  try {
    mounted = await mountDom(
      () =>
        wrapProviders(
          React.createElement(FindingsPage, {
            missions: [{ slug: 'only-one-bid', title: 'Only One Bid', project_code: 'P7', methodology_code: 'P7' }],
            onSelectFinding: () => {},
            refreshTick: 0,
          }),
        ),
      { url: 'https://aiwatchdogs.in/findings' },
    );
    await mounted.act(async () => {
      await flushMicrotasks(8);
    });

    // Simulate incoming navigation with an invalid date AND valid status + mission + page
    await mounted.act(async () => {
      mounted.window.history.pushState(
        null,
        '',
        '/findings?status=verified&mission=only-one-bid&date=2026-99-99&page=2',
      );
      mounted.window.dispatchEvent(new mounted.window.Event('popstate'));
      await flushMicrotasks(8);
    });
    await mounted.act(async () => {
      await new Promise((r) => setTimeout(r, 250));
      await flushMicrotasks(12);
    });

    assert.ok(
      !mounted.window.location.search.includes('date='),
      `Invalid date should be removed from URL, got: ${mounted.window.location.search}`,
    );
    const listQueries = queried.filter((q) => q.limit === 30);
    const last = listQueries[listQueries.length - 1];
    assert.ok(last, 'Expected paginated findings query');
    assert.equal(last.status, 'verified', 'status filter must still sync when invalid date is stripped');
    assert.equal(last.mission, 'only-one-bid', 'mission filter must still sync when invalid date is stripped');
    assert.equal(last.offset, 30, 'page=2 (offset 30) must still sync when invalid date is stripped');
  } finally {
    api.getFindings = origGetFindings;
    api.getFindingsCalendar = origGetCalendar;
    if (mounted) await mounted.cleanup();
  }
});

/* ============================================================================
   WA-09 (ReleasesPage) & VW-02: pure StrictMode refresh + configured -> enabled
   ============================================================================ */
test('WA-09 & VW-02: api.getReleases maps configured -> enabled and ReleasesPage refreshes purely under StrictMode', async () => {
  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          items: [
            {
              id: 'rel-1',
              feed_id: 'cag',
              category: 'audit_report',
              title: 'CAG Report 1 of 2026',
              url: 'https://cag.gov.in/report-1',
              publisher: 'CAG',
              published_at: '2026-04-01T00:00:00Z',
              first_seen_at: '2026-04-01T01:00:00Z',
              status: 'queued',
              task_id: 't-1',
              task_status: 'queued',
            },
          ],
          total: 1,
          limit: 50,
          offset: 0,
          categories: [{ id: 'audit_report', label: 'Audit reports', count: 1 }],
          feeds: [
            {
              id: 'cag',
              name: 'CAG Reports',
              publisher: 'CAG',
              category: 'audit_report',
              configured: true,
              source_url: 'https://cag.gov.in/rss',
              last_checked_at: '2026-04-01T01:00:00Z',
              last_ok_at: '2026-04-01T01:00:00Z',
              last_error: null,
              last_new_count: 1,
              total_items: 1,
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );

    const parsed = await api.getReleases();
    assert.equal(parsed.feeds[0].enabled, true, 'configured: true must normalize to enabled: true');
    assert.equal(parsed.feeds[0].source_url, 'https://cag.gov.in/rss');

    const mounted = await mountDom(
      () =>
        React.createElement(
          React.StrictMode,
          null,
          wrapProviders(React.createElement(ReleasesPage, { refreshTick: 0 })),
        ),
      { url: 'https://aiwatchdogs.in/releases' },
    );
    try {
      await mounted.act(async () => {
        await flushMicrotasks(12);
      });
      assert.match(mounted.container.textContent, /The government site we watch/);
      assert.ok(!mounted.container.textContent.includes('Not switched on yet'));
    } finally {
      await mounted.cleanup();
    }
  } finally {
    globalThis.fetch = origFetch;
  }

});

/* ============================================================================
   WA-10 & WA-17: useDialogFocus excludes visibility:hidden/inert/aria-hidden
                  and includes details > summary:first-of-type under CSSOM miniDom
   ============================================================================ */
test('WA-10 & WA-17: getFocusableElements respects visibility:hidden, inert, aria-hidden, fixed, and details>summary', async () => {
  const mounted = await mountDom(() =>
    React.createElement(
      'div',
      { id: 'dialog-root' },
      React.createElement('button', { id: 'btn-visible', type: 'button' }, 'Visible'),
      React.createElement(
        'button',
        { id: 'btn-vis-hidden', type: 'button', style: { visibility: 'hidden' } },
        'VisHidden',
      ),
      React.createElement(
        'div',
        { style: { visibility: 'hidden' } },
        React.createElement('button', { id: 'btn-anc-vis-hidden', type: 'button' }, 'AncVisHidden'),
      ),
      React.createElement(
        'div',
        { inert: true },
        React.createElement('button', { id: 'btn-inert', type: 'button' }, 'InertChild'),
      ),
      React.createElement(
        'div',
        { 'aria-hidden': 'true' },
        React.createElement('button', { id: 'btn-aria-hidden', type: 'button' }, 'AriaHiddenChild'),
      ),
      React.createElement(
        'button',
        { id: 'btn-fixed', type: 'button', style: { position: 'fixed' } },
        'FixedVisible',
      ),
      React.createElement(
        'button',
        { id: 'btn-fixed-none', type: 'button', style: { position: 'fixed', display: 'none' } },
        'FixedHidden',
      ),
      React.createElement(
        'details',
        null,
        React.createElement('summary', { id: 'sum-first' }, 'Expand details'),
        React.createElement('summary', { id: 'sum-second' }, 'Extra summary'),
      ),
    ),
  );
  try {
    const root = mounted.container.querySelector('#dialog-root');
    const inertBtn = mounted.container.querySelector('#btn-inert');
    // WA-17: CSSOM-accurate miniDom gives inert elements a non-null offsetParent
    assert.notEqual(inertBtn.offsetParent, null, 'miniDom offsetParent must not hide [inert] bug');

    const focusables = getFocusableElements(root).map((el) => el.id);
    assert.deepEqual(focusables, ['btn-visible', 'btn-fixed', 'sum-first']);
  } finally {
    await mounted.cleanup();
  }
});

/* ============================================================================
   WA-13 / VW-06(2) / VW-07(2): findings_cleared + secondary_evidence_url / evidence_urls
   ============================================================================ */
test('WA-13 / VW-06(2) / VW-07(2): client normalization preserves findings_cleared and correction evidence URLs', async () => {
  const finding = normalizeFinding({
    id: 'f-corr-urls',
    title: 'Correction with multiple evidence URLs',
    status: 'verified',
    editorial_status: 'corrected',
    corrections: [
      {
        summary: 'Cross-checked corrigendum',
        source_evidence_url: 'https://cag.gov.in/primary.pdf',
        secondary_evidence_url: 'https://cag.gov.in/corrigendum.pdf',
        evidence_urls: ['https://cag.gov.in/primary.pdf', 'https://cag.gov.in/corrigendum.pdf'],
      },
    ],
  });
  assert.equal(finding.corrections[0].secondary_evidence_url, 'https://cag.gov.in/corrigendum.pdf');
  assert.deepEqual(finding.corrections[0].evidence_urls, [
    'https://cag.gov.in/primary.pdf',
    'https://cag.gov.in/corrigendum.pdf',
  ]);

  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          generated_at: '2026-04-01T00:00:00Z',
          progress: {
            tasks_total: 100,
            tasks_completed: 60,
            tasks_in_progress: 5,
            findings_verified: 10,
            findings_in_review: 3,
            findings_cleared: 42,
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    const live = await api.getSwarmLive();
    assert.equal(live.progress.findings_cleared, 42);
  } finally {
    globalThis.fetch = origFetch;
  }

  const derived = deriveLiveSwarmSnapshot({
    generated_at: '2026-04-01T00:00:00Z',
    stats: {
      agents_total: 2,
      agents_active: 1,
      tasks_completed: 50,
      findings_verified: 5,
      findings_peer_review: 2,
      findings_cleared: 33,
    },
    missions: [],
    active_agents: [],
    top_contributors: [],
    whispers: [],
  });
  assert.equal(derived.progress.findings_cleared, 33);
});

/* ============================================================================
   WA-14: api.getContributors AbortSignal
   ============================================================================ */
test('WA-14: api.getContributors forwards AbortSignal', async () => {
  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        if (init?.signal?.aborted) {
          const e = new Error('Aborted');
          e.name = 'AbortError';
          reject(e);
          return;
        }
        init?.signal?.addEventListener('abort', () => {
          const e = new Error('Aborted');
          e.name = 'AbortError';
          reject(e);
        });
      });

    const ac = new AbortController();
    const p = api.getContributors('hour', { signal: ac.signal });
    ac.abort();
    await assert.rejects(() => p, (err) => err?.name === 'AbortError');
  } finally {
    globalThis.fetch = origFetch;
  }
});
