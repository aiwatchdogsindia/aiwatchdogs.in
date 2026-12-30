import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(webDir, p), 'utf8');

test('Audit records drop votes and Most upvoted, lead with verified findings, and list rows', () => {
  const src = read('src/pages/FindingsPage.tsx');
  assert.doesNotMatch(src, /VoteButtons/);
  assert.doesNotMatch(src, /Most upvoted/);
  assert.match(src, /Latest verified findings/);
  assert.match(src, /status: 'verified', sort: 'latest'/);
  assert.match(src, /pulse-list pulse-rows/);
  assert.match(src, /Checked against the published record\. Nothing was flagged\./);
});

test('Withdrawn page tidies separators, gives plain reasons, groups repeats and explains its count', () => {
  const src = read('src/pages/GraveyardPage.tsx');
  assert.match(src, /export function groupRepeats/);
  assert.match(src, /Independent checks disagreed/);
  assert.match(src, /set aside/);
  assert.match(src, /taken down for another check/);
  assert.match(src, /\\s\*\\\|\\\|\\s\*/);
});

test('Runs of cleared checks from one source collapse into one row', () => {
  const src = read('src/pages/FindingsPage.tsx');
  assert.match(src, /export function groupClearedRuns/);
  assert.match(src, /records checked, nothing flagged/);
});
