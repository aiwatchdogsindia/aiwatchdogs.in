import assert from 'node:assert/strict';
import test from 'node:test';
import { loadWebModules } from './helpers/renderHarness.mjs';

const mods = await loadWebModules(['src/api/client.ts']);
const clientMod = mods['src/api/client.ts'];

test('normalizeMission preserves server review-weighted progress fields', () => {
  const m = clientMod.normalizeMission({
    slug: 'police-finances',
    title: 'Police Finances',
    total_tasks: 100,
    completed_tasks: 100,
    progress_pct: 98.3,
    reviews_required: 813,
    reviews_done: 768,
    reviews_remaining: 45,
    required_reviews: 3,
    per_review_pct: 10,
    task_progress_pct: 70,
    review_progress_pct: 28.34,
    review_remaining_pct: 1.66,
    has_reviews_remaining: true,
  });
  assert.equal(m.progress_pct, 98.3);
  assert.equal(m.reviews_required, 813);
  assert.equal(m.reviews_done, 768);
  assert.equal(m.reviews_remaining, 45);
  assert.equal(m.required_reviews, 3);
  assert.equal(m.per_review_pct, 10);
  assert.equal(m.review_remaining_pct, 1.66);
  assert.equal(m.has_reviews_remaining, true);
});
