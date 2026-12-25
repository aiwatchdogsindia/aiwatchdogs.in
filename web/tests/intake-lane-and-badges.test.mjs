import test from 'node:test';
import assert from 'node:assert/strict';
import { loadWebModules } from './helpers/renderHarness.mjs';

const mods = await loadWebModules(['src/utils.ts', 'src/lib/tags.ts'], { env: { DEV: false } });
const utils = mods['src/utils.ts'];
const tags = mods['src/lib/tags.ts'];

test('pillarLabel formats infra cleanly and never shows raw lowercase infra', () => {
  assert.equal(utils.pillarLabel('infra'), 'Infrastructure & Works');
  assert.equal(utils.pillarLabel('infrastructure'), 'Infrastructure & Works');
  assert.equal(utils.pillarLabel('budget'), 'Union & State Budgets');
  assert.equal(utils.pillarLabel('scheme'), 'Welfare & Social Audits');
});

test('getWorkTypeTag returns Proposal instead of Budget check for dataset-less proposals', () => {
  assert.equal(tags.getWorkTypeTag('proposal').label, 'Proposal');
  assert.equal(tags.getWorkTypeTag('needs_data', '').label, 'Proposal');
});

test('R1 document reading tasks display AI document read work badge', () => {
  const tag = tags.getWorkTypeTag('extract_data', 'R1');
  assert.equal(tag.label, 'AI document read');
  assert.equal(tag.id, 'ai_document_read');
});
