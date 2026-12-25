import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { assertRenderedA11y, assertWcagContrast, loadWebModules, mountDom, parseCssThemeVars, webDir } from './helpers/renderHarness.mjs';

const mods = await loadWebModules([
  'src/router.tsx',
  'src/utils.ts',
  'src/api/client.ts',
  'src/components/Header.tsx',
  'src/components/Toast.tsx',
  'src/components/VoteButtons.tsx',
  'src/components/JoinModal.tsx',
  'src/components/Footer.tsx',
  'src/components/AgentView.tsx',
  'src/pages/FindingsPage.tsx',
  'src/pages/BriefPage.tsx',
  'src/App.tsx',
]);

const { RouterProvider } = mods['src/router.tsx'];
const { SLUG_PROJECT_CODES } = mods['src/utils.ts'];
const { api } = mods['src/api/client.ts'];
const { Header } = mods['src/components/Header.tsx'];
const { ToastProvider, useToast, TOAST_DEFAULT_DURATION_MS } = mods['src/components/Toast.tsx'];
const { VoteButtons } = mods['src/components/VoteButtons.tsx'];
const { AgentViewProvider } = mods['src/components/AgentView.tsx'];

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

test('A11y (B-A11Y-2 live DOM): Header mobile menu wires aria-controls, hidden/inert, focus trap, and Escape focus return', async () => {
  const mounted = await mountDom(() =>
    wrapProviders(React.createElement(Header, { onOpenJoin: () => {} })),
  );
  try {
    mounted.window.innerWidth = 390;
    const toggleBtn = mounted.container.querySelector('button[aria-controls="site-menu"]');
    const drawer = mounted.container.querySelector('#site-menu');
    assert.ok(toggleBtn && drawer, 'Expected the menu button and #site-menu');
    assert.equal(toggleBtn.getAttribute('aria-controls'), 'site-menu');
    assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(drawer.hidden, true);
    assert.equal(drawer.inert, true);
    assertRenderedA11y(mounted.container.innerHTML, 'Header closed');

    // Open mobile menu from focused trigger button
    toggleBtn.focus();
    await mounted.act(() => {
      toggleBtn.click();
    });
    mounted.flushRaf();

    assert.equal(toggleBtn.getAttribute('aria-expanded'), 'true');
    assert.equal(drawer.hidden, false);
    assert.equal(drawer.inert, false);
    assert.equal(drawer.getAttribute('role'), 'dialog');
    assert.equal(drawer.getAttribute('aria-modal'), 'true');
    assert.ok(drawer.contains(mounted.document.activeElement), 'Initial focus must move inside open mobile drawer');
    assertRenderedA11y(mounted.container.innerHTML, 'Header open');

    // Verify Shift+Tab wraps from first focusable to last focusable inside drawer
    const firstFocused = mounted.document.activeElement;
    await mounted.act(() => {
      firstFocused.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }),
      );
    });
    assert.ok(drawer.contains(mounted.document.activeElement), 'Shift+Tab must stay trapped inside drawer');
    assert.notEqual(mounted.document.activeElement, firstFocused, 'Shift+Tab on first focusable must wrap to last');

    // Escape closes drawer and returns focus to the menu button
    await mounted.act(() => {
      mounted.document.activeElement.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
    });
    mounted.flushRaf();

    assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(drawer.hidden, true);
    assert.equal(drawer.inert, true);
    assert.equal(mounted.document.activeElement, toggleBtn, 'Focus must return to toggle button on Escape');
  } finally {
    await mounted.cleanup();
  }
});

test('A11y (B-A11Y-6 live DOM): Toast pauses on hover/focus, exposes manual dismiss button, and uses >=5s default duration', async () => {
  assert.ok(
    TOAST_DEFAULT_DURATION_MS >= 5000,
    `Expected accessible toast duration >= 5000ms, got ${TOAST_DEFAULT_DURATION_MS}`,
  );

  let triggerToast = null;
  function Harness() {
    const toast = useToast();
    triggerToast = toast;
    return React.createElement('button', { type: 'button', id: 'fire-toast' }, 'Trigger');
  }

  const mounted = await mountDom(() =>
    React.createElement(ToastProvider, null, React.createElement(Harness)),
  );
  try {
    const stack = mounted.container.querySelector('.toast-stack');
    assert.ok(stack);
    assert.equal(stack.getAttribute('role'), 'status');
    assert.equal(stack.getAttribute('aria-live'), 'polite');

    // Push short-duration toast and immediately pause via hover
    await mounted.act(() => {
      triggerToast('Copied citation link', { durationMs: 120 });
    });
    const toastEl = mounted.container.querySelector('.toast');
    assert.ok(toastEl, 'Expected toast to render');
    assertRenderedA11y(mounted.container.innerHTML, 'Toast visible');

    // Hover pauses auto-dismiss (React onMouseEnter listens to mouseover)
    await mounted.act(() => {
      toastEl.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: mounted.document.body }));
    });
    await new Promise((r) => setTimeout(r, 180));
    assert.ok(mounted.container.querySelector('.toast'), 'Toast must remain visible while hovered');

    // Focus inside toast (dismiss button) keeps it paused even after mouse leaves
    const dismissBtn = mounted.container.querySelector('.toast-dismiss');
    assert.ok(dismissBtn, 'Expected manual dismiss button inside toast');
    assert.equal(dismissBtn.getAttribute('aria-label'), 'Dismiss notification');
    await mounted.act(() => {
      dismissBtn.focus();
      toastEl.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: mounted.document.body }));
    });
    await new Promise((r) => setTimeout(r, 180));
    assert.ok(mounted.container.querySelector('.toast'), 'Toast must remain paused while focused');

    // Clicking manual dismiss immediately removes the toast
    await mounted.act(() => {
      dismissBtn.click();
    });
    assert.equal(mounted.container.querySelector('.toast'), null, 'Manual dismiss must remove toast immediately');
  } finally {
    await mounted.cleanup();
  }
});

test('A11y & Safety (behavioral): api.generateRtiDraft forces preview:true on public_authority override and Router tolerates malformed hash', async () => {
  const origFetch = globalThis.fetch;
  let capturedBody = null;
  globalThis.fetch = async (_url, init) => {
    capturedBody = JSON.parse(init.body);
    return new Response(
      JSON.stringify({
        status: 'editorial_hold',
        body_text: 'Draft under editorial hold',
        public_authority: capturedBody.public_authority,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };
  try {
    const res = await api.generateRtiDraft('f-101', 'Ministry of Health', false);
    assert.equal(capturedBody.public_authority, 'Ministry of Health');
    assert.equal(capturedBody.preview, true, 'Personalized authority override must always request private preview');
    assert.equal(res.status, 'editorial_hold');
  } finally {
    globalThis.fetch = origFetch;
  }

  // Malformed percent-encoded hash must never throw URIError when RouterProvider mounts
  const mounted = await mountDom(
    () => React.createElement(RouterProvider, null, React.createElement('div', null, 'Router OK')),
    { url: 'https://aiwatchdogs.in/findings#%E0%A4%A' },
  );
  try {
    assert.match(mounted.container.textContent, /Router OK/);
  } finally {
    await mounted.cleanup();
  }
});

test('FindingsPage canonical SLUG_PROJECT_CODES covers P1..P29 cleanly', () => {
  assert.equal(SLUG_PROJECT_CODES['sovereign-lies'], 'P8');
  assert.equal(SLUG_PROJECT_CODES['auditing-government-exams'], 'P9');
  assert.equal(SLUG_PROJECT_CODES['innocent-but-locked-up'], 'P10');
  assert.ok(Object.keys(SLUG_PROJECT_CODES).length >= 25);
});

test('DOCD-L14: WCAG 2.1 AA contrast ratios hold across light and dark tokens', () => {
  const tokensCss = fs.readFileSync(path.join(webDir, 'src/styles/tokens.css'), 'utf8');
  const themes = parseCssThemeVars(tokensCss);

  // Every ink is used on both papers: the green note sheet and the white record sheet.
  const papers = ['--note', '--note-deep', '--sheet', '--sheet-soft'];
  const inks = ['--ink', '--ink-2', '--pen', '--tick', '--red'];
  const pairs = [
    ...inks.flatMap((ink) => papers.map((paper) => [ink, paper, `${ink} on ${paper}`])),
    ['--on-fill', '--fill', 'button label'],
    ['--on-fill', '--fill-hover', 'button label, hovered'],
    ['--on-slab', '--slab', 'text on the join slab'],
    ['--on-slab-2', '--slab', 'quiet text on the join slab'],
  ];

  assertWcagContrast(themes.light, pairs, 4.5, 'tokens.css light');
  assertWcagContrast(themes.dark, pairs, 4.5, 'tokens.css dark');
});

test('F141 (live DOM): VoteButtons renders accessible visible role="alert" error feedback when voteOnFinding rejects', async () => {
  const origVote = api.voteOnFinding;
  api.voteOnFinding = async () => {
    throw new Error('Rate limited (429)');
  };
  const mounted = await mountDom(() =>
    wrapProviders(
      React.createElement(VoteButtons, {
        findingId: 'f-vote-err',
        upvotes: 4,
        downvotes: 1,
      }),
    ),
  );
  try {
    const upBtn = mounted.container.querySelector('.vote-btn[aria-label^="Upvote"]');
    assert.ok(upBtn, 'Upvote button should render');
    await mounted.act(async () => {
      upBtn.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    const alertEl = mounted.container.querySelector('[role="alert"]');
    assert.ok(alertEl, 'Expected visible role="alert" element on vote rejection');
    assert.equal(alertEl.getAttribute('aria-live'), 'polite');
    assert.match(alertEl.textContent, /Vote not saved:.*Rate limited \(429\)/i);
  } finally {
    api.voteOnFinding = origVote;
    await mounted.cleanup();
  }
});
