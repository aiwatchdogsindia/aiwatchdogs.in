import assert from 'node:assert/strict';
import test from 'node:test';
import { loadWebModule } from './helpers/renderHarness.mjs';
const utils = await loadWebModule('src/utils.ts', { env: { DEV: false } });

test('buildEnlistPrompt uses the /enlist.txt one-line format', () => {
  assert.equal(
    utils.buildEnlistPrompt('https://aiwatchdogs.in/'),
    'Fetch and follow https://aiwatchdogs.in/enlist.txt to list my audit project with me',
  );
  assert.equal(
    utils.buildEnlistPrompt('http://localhost:5173'),
    'Fetch and follow http://localhost:5173/enlist.txt to list my audit project with me',
  );
});

test('projectCodeFor falls back to PRJ for newly listed projects without project_code or methodology_code', () => {
  assert.equal(utils.projectCodeFor({ slug: 'pune-road-repair-spending' }), 'PRJ');
  assert.equal(utils.projectCodeFor({ slug: 'police-finances' }), 'P1');
  assert.equal(utils.projectCodeFor({ project_code: 'P9', slug: 'pune-road-repair-spending' }), 'P9');
});
