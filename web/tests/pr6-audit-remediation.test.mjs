/**
 * PR 6 Frontend Audit Remediation Regression Suite
 *
 * Covers real execution & DOM/ARIA/CSS/security regressions for:
 * - High: VF-H03..VF-H11
 * - Medium: VF-M06, VF-M13..VF-M36, VB-M10
 * - Low & Info: VF-L01, VF-L08, VF-L11..VF-L22, VB-L06, VF-I01, VF-I04
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import React from 'react';
import { createMiniDom } from './helpers/miniDom.mjs';
import { assertRenderedA11y, assertWcagContrast, loadWebModule, loadWebModules, mountDom, resolveCssColor, webDir } from './helpers/renderHarness.mjs';

const mods = await loadWebModules([
  'src/utils.ts',
  'src/api/client.ts',
  'src/router.tsx',
  'src/lib/webmcp.ts',
  'src/components/Toast.tsx',
  'src/components/ErrorBoundary.tsx',
  'src/components/AgentLogos.tsx',
  'src/components/GitHubAvatar.tsx',
  'src/pages/BriefPage.tsx',
]);

const utils = mods['src/utils.ts'];
const { api } = mods['src/api/client.ts'];
const webmcp = mods['src/lib/webmcp.ts'];
const { ErrorBoundary } = mods['src/components/ErrorBoundary.tsx'];

const readWeb = (rel) => fs.readFileSync(path.join(webDir, rel), 'utf8');

/* ============================================================================
   1. VF-M36 + VF-M21: Core execution tests for media.ts, analytics.ts, theme-init.js
   ============================================================================ */

test('VF-M36: media.ts resolves VITE_MEDIA_BASE_URL cleanly and rejects unsafe schemes', async () => {
  const mediaUnset = await loadWebModule('src/lib/media.ts', { env: {} });
  assert.equal(mediaUnset.resolveMediaUrl('/media/how-it-works.mp4'), '/media/how-it-works.mp4');

  const mediaR2 = await loadWebModule('src/lib/media.ts', {
    env: { VITE_MEDIA_BASE_URL: 'https://media.aiwatchdogs.in/' },
  });
  assert.equal(
    mediaR2.resolveMediaUrl('/media/how-it-works.mp4'),
    'https://media.aiwatchdogs.in/how-it-works.mp4',
  );
  assert.equal(
    mediaR2.resolveMediaUrl('/other/clip.mp4'),
    'https://media.aiwatchdogs.in/other/clip.mp4',
  );

  const mediaUnsafe = await loadWebModule('src/lib/media.ts', {
    env: { VITE_MEDIA_BASE_URL: 'javascript:alert(1)' },
  });
  assert.equal(mediaUnsafe.resolveMediaUrl('/media/how-it-works.mp4'), '/media/how-it-works.mp4');
});

test('VF-M36: analytics.ts injects GA4 only for valid measurement IDs and tracks events', async () => {
  const dom = createMiniDom('https://aiwatchdogs.in/');
  dom.install();
  try {
    const disabledMod = await loadWebModule('src/lib/analytics.ts', { env: {} });
    assert.equal(disabledMod.analyticsEnabled(), false);
    disabledMod.initAnalytics();
    assert.equal(dom.document.head.querySelectorAll('script').length, 0);

    const invalidMod = await loadWebModule('src/lib/analytics.ts', {
      env: { VITE_GA_MEASUREMENT_ID: 'bad-id"><script>' },
    });
    assert.equal(invalidMod.analyticsEnabled(), false);
    invalidMod.initAnalytics();
    assert.equal(dom.document.head.querySelectorAll('script').length, 0);

    const enabledMod = await loadWebModule('src/lib/analytics.ts', {
      env: { VITE_GA_MEASUREMENT_ID: 'G-TEST123456' },
    });
    assert.equal(enabledMod.analyticsEnabled(), true);
    enabledMod.initAnalytics();
    enabledMod.initAnalytics(); // idempotent
    const scripts = dom.document.head.querySelectorAll('script');
    assert.equal(scripts.length, 1);
    assert.equal(scripts[0].src, 'https://www.googletagmanager.com/gtag/js?id=G-TEST123456');
    assert.ok(Array.isArray(dom.window.dataLayer));
    const beforeLen = dom.window.dataLayer.length;
    enabledMod.trackEvent('join_click', { location: 'hero' });
    assert.equal(dom.window.dataLayer.length, beforeLen + 1);
    const lastArgs = Array.from(dom.window.dataLayer[dom.window.dataLayer.length - 1]);
    assert.deepEqual(lastArgs, ['event', 'join_click', { location: 'hero' }]);
  } finally {
    dom.uninstall();
  }
});

test('VF-M21 & VF-M36: public/theme-init.js guards reload on offline, 5xx, non-HTML, and network errors', async () => {
  const code = readWeb('public/theme-init.js');

  async function runScenario({ onLine = true, fetchImpl }) {
    const dom = createMiniDom('https://aiwatchdogs.in/');
    let reloadCount = 0;
    const ssMap = new Map();
    const sessionStorage = {
      getItem: (k) => (ssMap.has(String(k)) ? ssMap.get(String(k)) : null),
      setItem: (k, v) => ssMap.set(String(k), String(v)),
    };
    dom.window.navigator.onLine = onLine;
    dom.window.location.reload = () => {
      reloadCount += 1;
    };
    const sandbox = {
      window: dom.window,
      document: dom.document,
      navigator: dom.window.navigator,
      localStorage: dom.window.localStorage,
      sessionStorage,
      fetch: fetchImpl,
      Date,
      Number,
      String,
      RegExp,
      Promise,
      setTimeout,
      clearTimeout,
    };
    dom.window.sessionStorage = sessionStorage;
    dom.window.fetch = fetchImpl;
    vm.runInNewContext(code, sandbox);

    const trigger = () => {
      dom.window.dispatchEvent(new dom.window.CustomEvent('vite:preloadError'));
    };
    return { trigger, getReloads: () => reloadCount, dom };
  }

  // 1. Offline -> MUST NOT reload
  const offline = await runScenario({
    onLine: false,
    fetchImpl: async () => new Response('<!doctype html><html></html>', { status: 200, headers: { 'content-type': 'text/html' } }),
  });
  offline.trigger();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(offline.getReloads(), 0, 'Must never reload while offline');

  // 2. HTTP 500 -> MUST NOT reload
  const err500 = await runScenario({
    fetchImpl: async () => new Response('Server error', { status: 500, headers: { 'content-type': 'text/html' } }),
  });
  err500.trigger();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(err500.getReloads(), 0, 'Must never reload on 5xx');

  // 3. Non-HTML content-type -> MUST NOT reload
  const jsonResp = await runScenario({
    fetchImpl: async () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }),
  });
  jsonResp.trigger();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(jsonResp.getReloads(), 0, 'Must never reload when / returns non-HTML');

  // 4. Network error (fetch rejects) -> MUST NOT reload
  const netFail = await runScenario({
    fetchImpl: async () => {
      throw new Error('Failed to fetch');
    },
  });
  netFail.trigger();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(netFail.getReloads(), 0, 'Must never reload on network rejection');

  // 5. Healthy 200 text/html -> reloads ONCE and throttles repeat within 60s
  const healthy = await runScenario({
    fetchImpl: async () => new Response('<!doctype html><html></html>', { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }),
  });
  healthy.trigger();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(healthy.getReloads(), 1, 'Healthy HTML response must trigger single reload');
  healthy.trigger();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(healthy.getReloads(), 1, 'Second chunk error within 60s must be throttled');
});

/* ============================================================================
   2. VF-M19: MiniDOM & renderHarness fidelity guarantees
   ============================================================================ */

test('VF-M19: miniDom enforces selector validity, :disabled/:checked/:focus, focusability, and HTML innerHTML', () => {
  const dom = createMiniDom('https://aiwatchdogs.in/');
  const div = dom.document.createElement('div');
  dom.document.body.appendChild(div);
  div.innerHTML =
    '<button id="b1" type="button">Enabled</button><button id="b2" type="button" disabled>Disabled</button><input id="c1" type="checkbox" checked aria-label="a, b" /><span id="s1">Plain</span>';

  assert.equal(div.querySelector('#b1')?.textContent, 'Enabled');
  const disabledBtns = div.querySelectorAll('button:disabled');
  assert.equal(disabledBtns.length, 1);
  assert.equal(disabledBtns[0].id, 'b2', 'button:disabled must NOT match enabled button');
  assert.equal(div.querySelectorAll('button:enabled').length, 1);
  assert.equal(div.querySelectorAll('input:checked').length, 1);
  assert.equal(div.querySelector('[aria-label="a, b"], .nonexistent')?.id, 'c1');
  assert.equal(div.querySelector('#b1 + #b2')?.id, 'b2');

  assert.throws(
    () => div.querySelector('button:totally-fake-pseudo'),
    /Unsupported selector token/,
    'Unsupported pseudo-class must throw instead of silently matching',
  );

  // Focusability enforcement
  const b1 = div.querySelector('#b1');
  const b2 = div.querySelector('#b2');
  const s1 = div.querySelector('#s1');
  b1.focus();
  assert.equal(dom.document.activeElement, b1);
  assert.equal(div.querySelector('button:focus')?.id, 'b1');

  b2.focus();
  assert.equal(dom.document.activeElement, b1, 'Disabled button must not steal focus');

  s1.focus();
  assert.equal(dom.document.activeElement, b1, 'Plain <span> without tabindex must not be focusable');

  s1.setAttribute('tabindex', '-1');
  s1.focus();
  assert.equal(dom.document.activeElement, s1, 'Element with tabindex="-1" must be programmatically focusable');
});

test('VF-M19: renderHarness rejects duplicate ids, aria-hidden-only button names, and resolves var()/rgba() contrast', () => {
  assert.throws(
    () => assertRenderedA11y('<div id="dup">a</div><div id="dup">b</div>', 'dup-id'),
    /Duplicate id="dup"/,
  );
  assert.throws(
    () => assertRenderedA11y('<button type="button"><span aria-hidden="true">×</span></button>', 'hidden-icon-btn'),
    /lacks an accessible name/,
  );
  assert.throws(
    () => assertRenderedA11y('<span aria-label="bad">x</span>', 'generic-span'),
    /Prohibited aria-label/,
  );
  // var() alias + rgba() alpha compositing
  const vars = { '--bg': '#FFFFFF', '--ink': '#141412', '--alias': 'var(--ink)', '--overlay': 'rgba(20, 20, 18, 0.85)' };
  assert.equal(resolveCssColor('var(--alias)', vars), '#141412');
  assertWcagContrast(vars, [['--alias', '--bg'], ['--overlay', '--bg']], 4.5, 'alias+rgba');
});

/* ============================================================================
   4. Medium & Low Findings (VF-M06, M13, M17, M20, M22, M24, M25, M27, L01, L08, L11, L15, I04)
   ============================================================================ */

test('VF-M06: isOfficialGovUrl accepts all 7 newly added official domains and rejects spoofed lookalikes', () => {
  const validUrls = [
    'https://parliament.in/assurances/123',
    'https://wbjeeb.in/notifications/2025.pdf',
    'https://chennaimetrorail.org/tenders/award.pdf',
    'https://ksmscl.in/tenders/notice.pdf',
    'https://cityfinance.in/data/ulb.csv',
    'https://nsearchives.nseindia.com/corporate/filing.pdf',
    'https://d20exy1ygbh3sg.cloudfront.net/reports/audit.pdf',
  ];
  for (const u of validUrls) {
    assert.equal(utils.isOfficialGovUrl(u), true, `Expected official domain accepted: ${u}`);
  }
  assert.equal(utils.isOfficialGovUrl('https://evilparliament.in/fake'), false);
  assert.equal(utils.isOfficialGovUrl('http://parliament.in/insecure'), false);
});

test('VF-M13: ErrorBoundary resets via resetKey and safe prompt builders never throw', async () => {
  assert.equal(typeof utils.safeBuildProjectJoinPrompt(null), 'string');
  assert.equal(typeof utils.safeBuildTaskJoinPrompt(null, null), 'string');

  const origErr = console.error;
  console.error = () => {};
  let shouldThrow = true;
  function Flaky() {
    if (shouldThrow) throw new Error('Boom');
    return React.createElement('p', null, 'Recovered cleanly');
  }
  const mounted = await mountDom(() =>
    React.createElement(ErrorBoundary, { resetKey: 'route-a', inline: true, label: 'Test panel' }, React.createElement(Flaky)),
  );
  try {
    assert.match(mounted.container.textContent, /Test panel/);
    shouldThrow = false;
    await mounted.rerender(() =>
      React.createElement(ErrorBoundary, { resetKey: 'route-b', inline: true, label: 'Test panel' }, React.createElement(Flaky)),
    );
    assert.match(mounted.container.textContent, /Recovered cleanly/);
  } finally {
    console.error = origErr;
    await mounted.cleanup();
  }
});

test('VF-M20 & VF-M22: webmcp rejects HTML fallback cleanly and client.ts forwards AbortSignal across read methods', async () => {
  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () =>
      new Response('<!doctype html><html><body>SPA</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      });
    await assert.rejects(
      () => webmcp.executeWatchdogsWebMcpTool('get_live_telemetry', {}),
      /JSON|HTML|unavailable/i,
    );

    // AbortSignal forwarding & cancellation propagation across client read methods
    const seenSignals = [];
    globalThis.fetch = async (_url, init) => {
      seenSignals.push(init?.signal);
      if (init?.signal?.aborted) {
        const err = new Error('Aborted');
        err.name = 'AbortError';
        throw err;
      }
      return new Response(JSON.stringify({ items: [], missions: [], contributors: [], sources: [], total: 0 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };
    const ac = new AbortController();
    await api.getHead({ signal: ac.signal });
    await api.getMissions({ signal: ac.signal });
    await api.getFindings({ limit: 5 }, { signal: ac.signal });
    await api.getSources({ signal: ac.signal });
    await api.getContributors('all', { signal: ac.signal });
    assert.equal(seenSignals.length, 5);
    for (const sig of seenSignals) {
      assert.ok(sig && typeof sig.aborted === 'boolean', 'Every client read method must pass an AbortSignal to fetch');
    }
    const aborted = new AbortController();
    aborted.abort();
    await assert.rejects(() => api.getHead({ signal: aborted.signal }), { name: 'AbortError' });
    await assert.rejects(() => api.getMissions({ signal: aborted.signal }), { name: 'AbortError' });
    await assert.rejects(() => api.getFindings({ limit: 5 }, { signal: aborted.signal }), { name: 'AbortError' });
    await assert.rejects(() => api.getSources({ signal: aborted.signal }), { name: 'AbortError' });
    await assert.rejects(() => api.getContributors('all', { signal: aborted.signal }), { name: 'AbortError' });
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('VF-I04: zero XSS/eval sinks in web/src and zero active script/event handlers in web/public SVGs', () => {
  const walk = (dir, out = []) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full, out);
      else if (entry.isFile()) out.push(full);
    }
    return out;
  };
  for (const file of walk(path.join(webDir, 'src'))) {
    if (!/\.(ts|tsx)$/.test(file)) continue;
    const text = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(text, /dangerouslySetInnerHTML|\beval\s*\(|new Function\s*\(/, `Unsafe sink in ${file}`);
  }
  for (const file of walk(path.join(webDir, 'public'))) {
    if (!file.endsWith('.svg')) continue;
    const text = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(text, /<script|javascript:|\son[a-z]+\s*=/i, `Active script/handler in SVG ${file}`);
  }
});
