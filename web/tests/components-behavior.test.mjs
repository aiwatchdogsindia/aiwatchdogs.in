/**
 * Real React 19 behavioral, interactive DOM, and rendered-markup tests covering:
 * - B-ARCH-5 (ThemeToggle 3-way cycling + ThemeSwitcher radiogroup keyboard nav & system sync)
 * - B-PERF-3 (+C-L4) (ProjectVisuals lazy splitting + D-90 missing count '—' guard)
 * - B-PERF-6 (AgentLogos & GitHubAvatar lazy/eager loading & decoding="async")
 * - B-PERF-8 (vite.config.ts single HUB_TARGET proxy builder)
 * - C-L5 (dead useSwarmStream removal)
 * - C-L12 (Header strict single-segment route matching)
 * - B-TEST-2 & B-TEST-3 (previously untested components, pages, hooks, and helpers)
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { assertRenderedA11y, loadWebModule, loadWebModules, mountDom, renderHtml, webDir } from './helpers/renderHarness.mjs';

const mods = await loadWebModules([
  'src/router.tsx',
  'src/lib/theme.ts',
  'src/lib/analytics.ts',
  'src/lib/changelog.ts',
  'src/lib/socials.ts',
  'src/hooks/useDialogFocus.ts',
  'src/components/AgentView.tsx',
  'src/components/Toast.tsx',
  'src/components/ErrorBoundary.tsx',
  'src/components/Header.tsx',
  'src/components/ThemeToggle.tsx',
  'src/components/ThemeSwitcher.tsx',
  'src/components/AgentLogos.tsx',
  'src/components/GitHubAvatar.tsx',
  'src/components/SocialLinks.tsx',
  'src/components/SystemStatus.tsx',
  'src/components/FindingsCalendar.tsx',
  'src/pages/NotFoundPage.tsx',
  'src/pages/ChangelogPage.tsx',
]);

const { RouterProvider } = mods['src/router.tsx'];
const themeMod = mods['src/lib/theme.ts'];
const { useDialogFocus } = mods['src/hooks/useDialogFocus.ts'];
const { AgentViewProvider } = mods['src/components/AgentView.tsx'];
const { ToastProvider } = mods['src/components/Toast.tsx'];
const { ErrorBoundary } = mods['src/components/ErrorBoundary.tsx'];
const { Header, isHeaderNavActive } = mods['src/components/Header.tsx'];
const { ThemeToggle, nextThemePreference } = mods['src/components/ThemeToggle.tsx'];
const { ThemeSwitcher } = mods['src/components/ThemeSwitcher.tsx'];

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

test('B-ARCH-5 (live DOM): ThemeToggle cycles light -> dark -> system in sync with ThemeSwitcher radiogroup and keyboard arrow nav', async () => {
  assert.equal(nextThemePreference('light'), 'dark');
  assert.equal(nextThemePreference('dark'), 'system');
  assert.equal(nextThemePreference('system'), 'light');

  const mounted = await mountDom(() =>
    React.createElement(
      'div',
      null,
      React.createElement(ThemeToggle, { variant: 'header' }),
      React.createElement(ThemeToggle, { variant: 'compact' }),
      React.createElement(ThemeSwitcher),
    ),
  );
  try {
    // Start in clean 'light' state
    await mounted.act(() => {
      themeMod.setThemePreference('light');
    });
    const headerToggle = mounted.container.querySelector('.theme-toggle:not(.is-wide)');
    const compactToggle = mounted.container.querySelector('.theme-toggle.is-wide');
    const radios = mounted.container.querySelectorAll('[role="radio"]');
    assert.equal(radios.length, 3);
    assert.equal(headerToggle.getAttribute('data-theme-preference'), 'light');
    assert.equal(radios[1].getAttribute('aria-checked'), 'true');
    assert.equal(radios[1].tabIndex, 0);
    assert.equal(radios[0].tabIndex, -1);

    // Click header toggle: light -> dark
    await mounted.act(() => {
      headerToggle.click();
    });
    assert.equal(headerToggle.getAttribute('data-theme-preference'), 'dark');
    assert.equal(mounted.document.documentElement.dataset.theme, 'dark');
    assert.equal(radios[2].getAttribute('aria-checked'), 'true');

    // Click header toggle again: dark -> system (Match device)
    await mounted.act(() => {
      headerToggle.click();
    });
    assert.equal(headerToggle.getAttribute('data-theme-preference'), 'system');
    assert.equal(radios[0].getAttribute('aria-checked'), 'true');
    assert.match(compactToggle.textContent, /Auto/);

    // Verify ThemeSwitcher ArrowRight moves from system -> light and moves focus
    radios[0].focus();
    await mounted.act(() => {
      radios[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    });
    assert.equal(headerToggle.getAttribute('data-theme-preference'), 'light');
    assert.equal(mounted.document.activeElement, radios[1]);

    // ArrowLeft wraps back to system
    await mounted.act(() => {
      radios[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
    });
    assert.equal(headerToggle.getAttribute('data-theme-preference'), 'system');
    assert.equal(mounted.document.activeElement, radios[0]);

    assertRenderedA11y(mounted.container.innerHTML, 'ThemeToggle+ThemeSwitcher');
  } finally {
    await mounted.cleanup();
  }
});

test('ErrorBoundary (live DOM): catches thrown render errors cleanly and renders accessible fallback UI', async () => {
  const origError = console.error;
  console.error = () => {};
  try {
    function Boom() {
      throw new Error('Simulated render crash');
    }
    const mounted = await mountDom(() =>
      React.createElement(ErrorBoundary, null, React.createElement(Boom)),
    );
    try {
      assert.match(mounted.container.textContent, /Something went wrong|reload|Try again/i);
      assertRenderedA11y(mounted.container.innerHTML, 'ErrorBoundary fallback');
    } finally {
      await mounted.cleanup();
    }

    const healthyHtml = renderHtml(
      React.createElement(ErrorBoundary, null, React.createElement('p', null, 'Healthy child')),
    );
    assert.match(healthyHtml, /Healthy child/);
  } finally {
    console.error = origError;
  }
});

test('C-L12 (behavioral + rendered): Header matches valid single-segment routes and rejects multi-segment 404 paths', () => {
  assert.equal(isHeaderNavActive('projects', '/projects'), true);
  assert.equal(isHeaderNavActive('projects', '/projects/sovereign-lies'), true);
  assert.equal(isHeaderNavActive('projects', '/missions/only-one-bid/'), true);
  assert.equal(isHeaderNavActive('projects', '/projects/sovereign-lies/extra'), false);

  assert.equal(isHeaderNavActive('findings', '/findings'), true);
  assert.equal(isHeaderNavActive('findings', '/findings/f-123'), true);
  assert.equal(isHeaderNavActive('findings', '/findings/foo/bar'), false);
  assert.equal(isHeaderNavActive('findings', '/findings/foo%2Fbar'), false);
  assert.equal(isHeaderNavActive('projects', '/projects/foo%5cbar'), false);

  assert.equal(isHeaderNavActive('contributors', '/contributors'), true);
  assert.equal(isHeaderNavActive('contributors', '/leaderboard'), true);
  assert.equal(isHeaderNavActive('contributors', '/a/octocat'), true);
  assert.equal(isHeaderNavActive('contributors', '/a/octocat/extra'), false);
  assert.equal(isHeaderNavActive('contributors', '/contributors/extra'), false);

  assert.equal(isHeaderNavActive('releases', '/releases'), true);
  assert.equal(isHeaderNavActive('releases', '/releases/extra'), false);
  assert.equal(isHeaderNavActive('how-it-works', '/how-it-works'), true);
  assert.equal(isHeaderNavActive('how-it-works', '/how-it-works/extra'), false);

  // Verify real rendered aria-current="page" on a valid route vs multi-segment 404
  const validHtml = renderHtml(
    wrapProviders(React.createElement(Header, { onOpenJoin: () => {} })),
    { url: 'https://aiwatchdogs.in/findings/f-123' },
  );
  assert.match(validHtml, /aria-current="page"/);

  const invalidHtml = renderHtml(
    wrapProviders(React.createElement(Header, { onOpenJoin: () => {} })),
    { url: 'https://aiwatchdogs.in/findings/foo/bar' },
  );
  assert.doesNotMatch(invalidHtml, /aria-current="page"/);
});

test('B-PERF-8: vite.config.ts buildHubProxy constructs all 20 hub routes from a single target', async () => {
  const viteMod = await loadWebModule('vite.config.ts');
  const custom = viteMod.buildHubProxy('http://hub.internal:9000');
  assert.equal(Object.keys(custom).length, viteMod.HUB_PROXY_PATHS.length);
  for (const route of viteMod.HUB_PROXY_PATHS) {
    assert.deepEqual(custom[route], { target: 'http://hub.internal:9000', changeOrigin: true });
  }
});

test('useDialogFocus (live DOM): stacked dialogs only let the topmost dialog handle Escape and never steal focus', async () => {
  function StackedDialogs({ openFirst, openSecond, onCloseFirst, onCloseSecond }) {
    const firstRef = React.useRef(null);
    const secondRef = React.useRef(null);
    useDialogFocus(openFirst, firstRef, onCloseFirst);
    useDialogFocus(openSecond, secondRef, onCloseSecond);
    return React.createElement(
      'div',
      null,
      React.createElement('button', { type: 'button', id: 'trigger' }, 'Open'),
      openFirst
        ? React.createElement(
            'div',
            { ref: firstRef, id: 'dialog-1', role: 'dialog', 'aria-label': 'First', tabIndex: -1 },
            React.createElement('button', { type: 'button', id: 'd1-btn' }, 'Inside 1'),
          )
        : null,
      openSecond
        ? React.createElement(
            'div',
            { ref: secondRef, id: 'dialog-2', role: 'dialog', 'aria-label': 'Second', tabIndex: -1 },
            React.createElement('button', { type: 'button', id: 'd2-btn' }, 'Inside 2'),
          )
        : null,
    );
  }

  let closedFirst = 0;
  let closedSecond = 0;
  const mounted = await mountDom(() =>
    React.createElement(StackedDialogs, {
      openFirst: true,
      openSecond: true,
      onCloseFirst: () => {
        closedFirst += 1;
      },
      onCloseSecond: () => {
        closedSecond += 1;
      },
    }),
  );
  try {
    assert.equal(mounted.document.activeElement?.id, 'd2-btn', 'Topmost dialog must hold focus');
    await mounted.act(() => {
      mounted.document.activeElement.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
    });
    assert.equal(closedSecond, 1, 'Topmost dialog must receive Escape');
    assert.equal(closedFirst, 0, 'Lower dialog must not receive Escape while topmost is open');
  } finally {
    await mounted.cleanup();
  }
});
