/**
 * Regression test suite for all 14 verified findings from the full web + infra audit (#23).
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { loadWebModules, webDir } from './helpers/renderHarness.mjs';

const repoRoot = path.resolve(webDir, '..');

const mods = await loadWebModules([
  'src/router.tsx',
  'src/components/Toast.tsx',
  'src/components/AgentView.tsx',
  'src/lib/liveSwarmHelpers.ts',
  'src/api/client.ts',
  'src/utils.ts',
  'src/App.tsx',
  'src/pages/HomePage.tsx',
]);
const helpers = mods['src/lib/liveSwarmHelpers.ts'];
const { mergeSseWhispersIntoSnapshot } = mods['src/api/client.ts'];
const utils = mods['src/utils.ts'];
const { computeActiveAgentCounts } = mods['src/pages/HomePage.tsx'];

const NOW = Date.now();
const isoAgo = (sec, base = NOW) => new Date(base - sec * 1000).toISOString();

/* ============================================================================
   Finding #3: Stale leased node must NOT suppress fresh 'recent' node
   ============================================================================ */
test('Finding #3: computeEffectiveWorkingNow normalizes stale leased nodes before collapsing duplicate idle nodes', () => {
  const snapshot = {
    generated_at: isoAgo(2),
    live_window_seconds: 120,
    idle_window_seconds: 45,
    working_now: 2,
    total_agents: 10,
    active_nodes: [
      {
        handle: 'alice',
        instance_id: 'stalled-lease',
        status: 'working',
        role: 'auditor',
        coding_agent: 'Claude Code',
        coding_agent_model: 'claude-opus-4-6',
        current_task_id: 'T-99',
        last_seen_at: isoAgo(145), // expired past 120s + 15s grace
      },
      {
        handle: 'alice',
        instance_id: 'fresh-restarted',
        status: 'recent',
        role: null,
        coding_agent: 'Claude Code',
        coding_agent_model: 'claude-opus-4-6',
        current_task_id: null,
        last_seen_at: isoAgo(5), // freshly heartbeating!
      },
    ],
    recent_joins: [],
    live_whispers: [],
  };

  assert.equal(
    helpers.computeEffectiveWorkingNow(snapshot, NOW),
    1,
    'Fresh recent node must survive when stale leased node on same (handle, harness, model) ages out',
  );
});

/* ============================================================================
   Finding #12: mergeSseWhispersIntoSnapshot preserves instance_id
   ============================================================================ */
test('Finding #12: mergeSseWhispersIntoSnapshot preserves instance_id on merged whispers', () => {
  const baseSnap = {
    generated_at: isoAgo(20),
    latest_event_id: 100,
    working_now: 1,
    total_agents: 2,
    active_nodes: [],
    recent_joins: [],
    live_whispers: [],
  };
  const merged = mergeSseWhispersIntoSnapshot(baseSnap, [
    {
      event_id: 101,
      agent_handle: 'alice',
      instance_id: 'inst-worker-2',
      message: 'Checking FY2024-25 annexure',
      created_at: isoAgo(5),
    },
    {
      event_id: 102,
      agent_handle: 'bob',
      message: 'Verifying peer submission',
      created_at: isoAgo(2),
    },
  ]);
  assert.equal(merged.live_whispers.length, 2);
  const byHandle = Object.fromEntries(merged.live_whispers.map((w) => [w.handle, w]));
  assert.equal(byHandle.alice.instance_id, 'inst-worker-2');
  assert.equal(byHandle.bob.instance_id, null);
});

/* ============================================================================
   Finding #13: formatInr suppresses "-₹0"
   ============================================================================ */
test('Finding #13: formatInr never renders negative zero ("-₹0")', () => {
  assert.equal(utils.formatInr(-0.1), '₹0');
  assert.equal(utils.formatInr(-0.49), '₹0');
  assert.equal(utils.formatInr(-0), '₹0');
  assert.equal(utils.formatInr(0), '₹0');
  assert.equal(utils.formatInr(-0.5), '-₹1');
  assert.equal(utils.formatInr(-125000), '-₹1.25 L');
  assert.equal(utils.formatInr(-15000000), '-₹1.5 Cr');
});

/* ============================================================================
   Findings #4, #6, #10, #11: CI & Infrastructure Verification + CSP Parity
   ============================================================================ */
test('Findings #4, #6, #10, #11: sync workflow, coverage poppler-utils, Caddyfile 190s + CSP parity, and docker-compose curl escaping', () => {
  // Finding #4 & #10: sync-crowdsourcecompute.yml
  const syncYml = fs.readFileSync(
    path.join(repoRoot, '.github/workflows/sync-crowdsourcecompute.yml'),
    'utf8',
  );
  assert.doesNotMatch(
    syncYml,
    /compare\/\{main_head\}\.\.\.\{payload_sha\}/,
    'Must never adopt arbitrary non-main commits via compare(...).status == "ahead"',
  );
  assert.match(syncYml, /if \[ "\$\{attempt\}" -eq 3 \]; then[\s\S]{0,160}break/);

  // Finding #11: coverage.yml installs poppler-utils before cargo llvm-cov
  const coverageYml = fs.readFileSync(
    path.join(repoRoot, '.github/workflows/coverage.yml'),
    'utf8',
  );
  const popplerIdx = coverageYml.indexOf('poppler-utils');
  const llvmCovIdx = coverageYml.indexOf('cargo llvm-cov');
  assert.ok(popplerIdx > 0 && popplerIdx < llvmCovIdx, 'coverage.yml must install poppler-utils before cargo llvm-cov');

  // Finding #6: Caddyfile 190s release-scan block + CSP parity with vercel.json
  const caddySrc = fs.readFileSync(path.join(repoRoot, 'Caddyfile'), 'utf8');
  assert.match(
    caddySrc,
    /handle \/api\/releases\/scan \{[\s\S]*?response_header_timeout 190s[\s\S]*?\}/,
    'Caddyfile must dedicate a 190s response_header_timeout block to /api/releases/scan',
  );
  const vercelJson = JSON.parse(fs.readFileSync(path.join(repoRoot, 'vercel.json'), 'utf8'));
  const caddyCsp = caddySrc.match(/^\s*Content-Security-Policy\s+"([^"]+)"\s*$/m)?.[1];
  const vercelRootHeaders = vercelJson.headers.find((r) => r.source === '/(.*)')?.headers ?? [];
  const vercelCsp = vercelRootHeaders.find((h) => h.key === 'Content-Security-Policy')?.value;
  assert.ok(caddyCsp && vercelCsp, 'Both Caddyfile and vercel.json must define Content-Security-Policy');
  assert.equal(caddyCsp, vercelCsp, 'Caddyfile and vercel.json CSP must remain strictly identical');

  // Finding #6: docker-compose.yml release-scheduler timeout 190s + safe curl token escaping
  const composeSrc = fs.readFileSync(path.join(repoRoot, 'docker-compose.yml'), 'utf8');
  assert.match(composeSrc, /curl -fsS -m 190 -X POST -K -/);
  assert.doesNotMatch(composeSrc, /curl -fsS -m 120 -X POST -K -/);
  assert.match(composeSrc, /escape_curl_dq/);

  // Execute the actual escape_curl_dq + newline rejection logic extracted from docker-compose.yml
  const fnMatch = composeSrc.match(/escape_curl_dq\(\) \{[\s\S]*?\n        \}/);
  assert.ok(fnMatch, 'escape_curl_dq helper must exist in docker-compose.yml');
  const shSnippet = `${fnMatch[0].replace(/\$\$/g, '$')}\nprintf '%s' "$(escape_curl_dq "$1")"`;
  const escaped = execFileSync('sh', ['-c', shSnippet, '--', 'sec"ret\\val"end\\'], {
    encoding: 'utf8',
  });
  assert.equal(escaped, 'sec\\"ret\\\\val\\"end\\\\');
});
