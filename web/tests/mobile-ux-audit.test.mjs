import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { loadWebModules, mountDom, renderHtml } from './helpers/renderHarness.mjs';

const mods = await loadWebModules([
  'src/router.tsx',
  'src/components/AgentView.tsx',
  'src/components/Toast.tsx',
  'src/components/Header.tsx',
  'src/components/BackToTop.tsx',
  'src/components/OneLinePrompt.tsx',
  'src/pages/ChangelogPage.tsx',
  'src/pages/FindingsPage.tsx',
  'src/pages/HomePage.tsx',
]);

const { RouterProvider } = mods['src/router.tsx'];
const { AgentViewProvider } = mods['src/components/AgentView.tsx'];
const { ToastProvider } = mods['src/components/Toast.tsx'];
const { Header } = mods['src/components/Header.tsx'];
const { HomePage } = mods['src/pages/HomePage.tsx'];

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

test('Mobile UX #6: The menu has one close button, locks body scroll, and leads to the graveyard and the money pages', async () => {
  const mounted = await mountDom(() =>
    wrapProviders(React.createElement(Header, { onOpenJoin: () => {} })),
  );
  try {
    mounted.window.innerWidth = 390;
    const toggleBtn = mounted.container.querySelector('button[aria-controls="site-menu"]');
    const drawer = mounted.container.querySelector('#site-menu');
    assert.ok(toggleBtn && drawer);
    const closers = Array.from(mounted.container.querySelectorAll('button')).filter((b) => /close/i.test(b.textContent));
    assert.equal(closers.length, 0, 'The menu button itself becomes the only close button');
    assert.ok(drawer.querySelector('a[href="/graveyard"]'), 'Mobile drawer must include Graveyard route');
    assert.ok(drawer.querySelector('a[href="/ledger"]'), 'The menu must lead to the money pages');

    await mounted.act(() => {
      toggleBtn.click();
    });
    assert.equal(mounted.document.body.style.overflow, 'hidden', 'Opening mobile drawer must lock body scroll');

    await mounted.act(() => {
      toggleBtn.click();
    });
    assert.equal(mounted.document.body.style.overflow, '', 'Closing mobile drawer must restore body scroll');
  } finally {
    await mounted.cleanup();
  }
});

test('Switching to desktop closes the mobile menu and restores the prior scroll setting', async () => {
  const mounted = await mountDom(() =>
    wrapProviders(React.createElement(Header, { onOpenJoin: () => {} })),
  );
  try {
    let onResize;
    const desktop = {
      matches: false,
      addEventListener: (_, fn) => { onResize = fn; },
      removeEventListener: () => { onResize = undefined; },
    };
    mounted.window.matchMedia = () => desktop;
    mounted.document.body.style.overflow = 'auto';
    const toggle = mounted.container.querySelector('button[aria-controls="site-menu"]');
    await mounted.act(() => toggle.click());
    assert.equal(toggle.getAttribute('aria-expanded'), 'true');
    desktop.matches = true;
    await mounted.act(() => onResize());
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(mounted.document.body.style.overflow, 'auto');
    assert.equal(onResize, undefined);
  } finally {
    await mounted.cleanup();
  }
});

test('A delayed menu open at the desktop breakpoint never locks scrolling', async () => {
  const mounted = await mountDom(() =>
    wrapProviders(React.createElement(Header, { onOpenJoin: () => {} })),
  );
  try {
    mounted.window.innerWidth = 1140;
    const toggle = mounted.container.querySelector('button[aria-controls="site-menu"]');
    const writes = [];
    Object.defineProperty(mounted.document.body.style, 'overflow', {
      get: () => 'auto',
      set: (value) => writes.push(value),
      configurable: true,
    });
    await mounted.act(() => toggle.click());
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(mounted.container.querySelector('.mobile-nav-backdrop'), null);
    assert.deepEqual(writes, []);
  } finally {
    await mounted.cleanup();
  }
});

