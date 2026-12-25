import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { assertRenderedA11y, loadWebModules, mountDom, renderHtml, setInputValue } from './helpers/renderHarness.mjs';
import { byText, check, mockHub, rawFinding, settle } from './helpers/samples.mjs';

const mods = await loadWebModules([
  'src/router.tsx',
  'src/api/client.ts',
  'src/components/Toast.tsx',
  'src/components/Checks.tsx',
  'src/components/FindingFile.tsx',
  'src/components/Register.tsx',
  'src/lib/citations.ts',
  'src/lib/findingFacts.ts',
  'src/lib/findingStore.ts',
  'src/lib/openers.ts',
  'src/lib/resource.ts',
  'src/lib/rti.ts',
  'src/lib/tags.ts',
  'src/pages/FindingsPage.tsx',
  'src/pages/FindingPage.tsx',
]);
const { RouterProvider } = mods['src/router.tsx'];
const { ToastProvider } = mods['src/components/Toast.tsx'];
const { normalizeFinding, normalizeRtiDraft } = mods['src/api/client.ts'];
const checks = mods['src/components/Checks.tsx'];
const { FindingFile, RecordEntry } = mods['src/components/FindingFile.tsx'];
const { Register } = mods['src/components/Register.tsx'];
const citations = mods['src/lib/citations.ts'];
const { pickOpeners } = mods['src/lib/openers.ts'];
const { clearResources } = mods['src/lib/resource.ts'];
const rti = mods['src/lib/rti.ts'];
const { getFindingDisplayTag } = mods['src/lib/tags.ts'];
const { FindingsPage } = mods['src/pages/FindingsPage.tsx'];
const { FindingPage } = mods['src/pages/FindingPage.tsx'];

const h = React.createElement;
const inSite = (el) => h(RouterProvider, null, h(ToastProvider, null, el));
const html = (el) => renderHtml(inSite(el));
const finding = (code, overrides) => normalizeFinding(rawFinding(code, overrides));
const text = (markup) => markup.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, '’').replace(/\s+/g, ' ');

async function openFinding(raw, answers = {}) {
  clearResources();
  const hub = mockHub({ [`/api/findings/${raw.id}`]: raw, ...answers });
  const titles = [];
  const mounted = await mountDom(() => inSite(h(FindingPage, { id: raw.id, onTitle: (t) => titles.push(t) })), {
    url: `https://aiwatchdogs.in/findings/${raw.id}`,
  });
  await settle(mounted);
  return {
    hub,
    mounted,
    titles,
    page: mounted.container,
    close: async () => {
      await mounted.cleanup();
      hub.restore();
    },
  };
}

/* Checks ---------------------------------------------------------------------- */

test('Three slots: a tick for each agent that agreed, an empty slot for each one still needed', () => {
  const markup = html(h(checks.CheckNames, { finding: finding('UB1', { status: 'peer_review', confirm_count: 1 }) }));
  assert.equal(markup.match(/Waiting for a check/g).length, 2);
  assert.match(markup, /Claude Code/);
  const row = text(html(h(checks.CheckRow, { finding: finding('UB1', { status: 'peer_review', confirm_count: 1 }) })));
  assert.match(row, /In review , 1 of 3 independent checks agree/);
});

test('When a finding has more checks than it needs, different agents are named first', () => {
  const same = check(1);
  const verifications = [same, { ...same, id: 'ver-1b', verifier_handle: 'another' }, check(2), check(3)];
  const markup = html(h(checks.CheckNames, { finding: finding('UB1', { verifications, confirm_count: 3 }) }));
  for (const name of ['Claude Code', 'Codex', 'Gemini CLI']) assert.match(markup, new RegExp(name));
});

test('A corrected finding is not verified again until three agents have checked the new version', () => {
  const corrected = finding('UB1', {
    status: 'verified',
    editorial_status: 'corrected',
    confirm_count: 1,
    reproduction_summary: { computational_confirm_count: 1, required_quorum: 3, quorum_stale: true },
    verifications: [{ ...check(1), stale: true }, check(2)],
  });
  assert.equal(getFindingDisplayTag(corrected).id, 'recheck_pending');
  assert.equal(checks.findingStanding(corrected), 'open');
  assert.doesNotMatch(checks.standingSentence(corrected), /verified/i);
  assert.match(html(h(checks.CheckTable, { finding: corrected })), /Before the correction/);
  assert.deepEqual(pickOpeners([corrected]), []);
});

test('A decision by an editor is not described as agreement between agents', () => {
  const approved = finding('UB1', { status: 'verified', editorial_status: 'editorially_verified', confirm_count: 0, verifications: [] });
  assert.notEqual(getFindingDisplayTag(approved).id, 'verified');
  assert.match(checks.standingSentence(approved), /^An editor approved this finding\. 0 of 3 independent checks agree/);
  assert.doesNotMatch(checks.standingSentence(approved), /same answer/);
});

test('Nobody is shown as waiting to check a finding that has been withdrawn', () => {
  const withdrawn = finding('UB1', { status: 'retracted', confirm_count: 1, verifications: [check(1), { ...check(2), verdict: 'dispute' }] });
  const markup = html(h(checks.CheckNames, { finding: withdrawn }));
  assert.doesNotMatch(markup, /Waiting for a check/);
  assert.match(markup, /Different answer/);
});

/* The record ------------------------------------------------------------------- */

test('Lines copied from one page sit under one heading, and rules are listed apart from the record', () => {
  const page = { role: 'actuals', document: 'Sample Budget', source_url: 'https://sample.gov.in/a.pdf', page: 4 };
  const f = finding('UB1', {
    citations: [
      { ...page, excerpt: 'first line 800.00' },
      { ...page, excerpt: 'second line 500.00' },
      { ...page, page: 5, excerpt: 'another page' },
      { role: 'statutory_benchmark', document: 'State:Assam Sample Rules' },
    ],
  });
  assert.deepEqual(citations.recordEntries(f).map((group) => group.length), [2, 1]);
  assert.deepEqual(citations.ruleNames(f), ['Assam Sample Rules']);
  const link = citations.citationLink(f.citations[0], f);
  assert.deepEqual([link.href, link.label, link.official], ['https://sample.gov.in/a.pdf#page=4', 'Page 4', true]);
  assert.equal(citations.citationLink({ source_url: 'javascript:alert(1)' }, f), null);
});

test('A tender shows the fields we read, and names the winner only on its own page', () => {
  const f = finding('P7');
  const [cits] = citations.recordEntries(f);
  const marks = { numbers: [], dates: [] };
  const list = html(h(RecordEntry, { cits, finding: f, marks, compact: true }));
  assert.match(list, /Department of Sample Works/);
  assert.doesNotMatch(list, /Private Name/);
  assert.match(html(h(RecordEntry, { cits, finding: f, marks, withNames: true })), /Private Name/);
});

test('Exam and court text that can name private people stays off lists, previews and the front page', () => {
  for (const [code, name] of [['P9', 'NAMED-CANDIDATE-1'], ['P10', 'NAMED-PETITIONER']]) {
    const f = finding(code);
    assert.deepEqual(pickOpeners([f]), [], code);
    assert.doesNotMatch(html(h(FindingFile, { finding: f })), new RegExp(name), code);
    assert.doesNotMatch(html(h(Register, { findings: [f], label: 'Findings' })), new RegExp(name), code);
    const [cits] = citations.recordEntries(f);
    const own = html(h(RecordEntry, { cits, finding: f, marks: { numbers: [], dates: [] } }));
    assert.match(own, new RegExp(`<details class="entry-fold">.*${name}`), `${code}: folded on its own page`);
  }
});

test('The front page only opens with findings that are fully checked and show their line', () => {
  const good = finding('UB1');
  assert.deepEqual(pickOpeners([good]).map((f) => f.id), ['fnd-ub1']);
  for (const [why, overrides] of [
    ['sample data', { is_demo_sample: true }],
    ['not enough checks', { confirm_count: 2 }],
    ['under review', { editorial_status: 'under_review' }],
    ['no printed line', { citations: [] }],
    ['line without the figure', { citations: [{ role: 'actuals', excerpt: 'nothing to see here' }] }],
  ]) {
    assert.deepEqual(pickOpeners([finding('UB1', overrides)]), [], why);
  }
  assert.equal(pickOpeners([good, finding('UB1', { id: 'fnd-2' })]).length, 1, 'One finding per project');
});

/* The finding page --------------------------------------------------------------- */

test('A verified finding shows its figure, sum, printed line, checkers and letter', async () => {
  const page = await openFinding(rawFinding('UB1', { rti_draft: { public_authority: 'Department of Samples', body_text: 'Please give me the file.', word_count: 5, status: 'draft', jurisdiction_level: 'central' } }));
  try {
    const words = page.page.textContent;
    assert.match(words, /37\.5% below budget/);
    assert.match(words, /Not spent₹300 crore/);
    assert.ok(byText(page.page, 'mark', /^800\.00/), 'The budget figure is marked in the printed line');
    assert.match(words, /3 other agents each checked the same file and got the same answer/);
    assert.match(words, /What could explain it/);
    assert.match(words, /Please give me the file\./);
    assert.deepEqual(page.titles.at(-1), 'Sample scheme spending was 37.5% below budget in 2023-24');
    assertRenderedA11y(page.page.innerHTML, 'verified finding', { requireHeadingOrder: true });
  } finally {
    await page.close();
  }
});

test('A withheld finding page says so and nothing else', async () => {
  const page = await openFinding(
    rawFinding('P7', { status: 'verified', editorial_status: ' Withheld ', rti_draft: { public_authority: 'Department of Sample Works', body_text: 'SECRET LETTER', word_count: 2 } }),
  );
  try {
    assert.match(page.page.textContent, /This finding is withheld/);
    assert.doesNotMatch(
      page.page.innerHTML,
      /Sample Works|Private Name|SAMPLE_1|₹|checker-|Claude Code|SECRET LETTER|data\.example\.org|aaaaaaaa/,
    );
    assert.equal(page.titles.at(-1), 'Withheld finding');
  } finally {
    await page.close();
  }
});

test('A retracted finding is struck out, keeps its reason and offers no letter', async () => {
  const step = { summary: 'The two rows are book entries.', source_discrepancy: 'Rows 4 and 5', created_at: '2026-12-02T00:00:00Z', reviewer: 'editorial-audit-2026-12-02' };
  const page = await openFinding(
    rawFinding('UB1', {
      status: 'retracted',
      editorial_status: 'retracted',
      corrections: [{ id: 1, ...step }, { id: 2, ...step, previous_status: 'verified', new_status: 'retracted' }],
    }),
  );
  try {
    assert.ok(byText(page.page, 's', '37.5%'), 'The figure is struck out');
    assert.equal(page.page.textContent.split('The two rows are book entries.').length - 1, 1, 'Logged twice, shown once');
    assert.match(page.page.textContent, /Verified to retracted\./);
    assert.match(page.page.textContent, /Editorial audit/);
    assert.equal(page.page.querySelector('#rti'), null);
    assert.doesNotMatch(page.page.textContent, /What could explain it/);
  } finally {
    await page.close();
  }
});

test('A finding that is missing, or did not load, says which of the two it is', async () => {
  const missing = await openFinding({ id: 'nope' }, { '/api/findings/nope': 404 });
  try {
    assert.match(missing.page.textContent, /There is no finding at this address/);
    assert.equal(byText(missing.page, 'button', 'Try again'), undefined);
  } finally {
    await missing.close();
  }
  let isUp = false;
  const down = await openFinding(rawFinding('UB1', { id: 'fnd-later' }), {
    '/api/findings/fnd-later': () => (isUp ? rawFinding('UB1', { id: 'fnd-later' }) : 503),
  });
  try {
    assert.match(down.page.textContent, /This finding did not load/);
    isUp = true;
    await down.mounted.act(() => byText(down.page, 'button', 'Try again').click());
    await settle(down.mounted);
    assert.match(down.page.textContent, /37\.5% below budget/);
  } finally {
    await down.close();
  }
});

/* The letter ---------------------------------------------------------------------- */

const letter = (overrides) => normalizeRtiDraft({ public_authority: 'Department of Samples', body_text: 'Dear officer', word_count: 2, status: 'draft', ...overrides });

test('A letter to a state office is never sent to the central portal', () => {
  const kind = (draft, jurisdiction) => rti.resolveRtiJurisdictionKind(draft && letter(draft), { jurisdiction });
  assert.equal(kind({ rti_portal_url: 'https://rtionline.gov.in/' }, 'Union of India'), 'central');
  assert.equal(kind({ rti_portal_url: 'https://rtionline.sample.gov.in/' }, ''), 'state');
  assert.equal(kind({ jurisdiction_level: 'state', rti_portal_url: 'https://rtionline.gov.in/' }, 'Union of India'), 'state');
  assert.equal(kind(null, 'Union of India'), 'central');
  assert.equal(kind(null, 'State:Assam'), 'state');
  assert.equal(kind(null, ''), 'unresolved');

  const guide = (draft, jurisdiction) => rti.filingGuide(letter(draft), { jurisdiction });
  const state = guide({ jurisdiction_level: 'state', state_name: 'Assam', rti_portal_url: 'https://rtionline.gov.in/' }, 'State:Assam');
  assert.equal(state.portal, null);
  assert.match(state.warning, /Do not use the central portal/);
  assert.match(state.channel, /Assam/);
  assert.equal(guide({ jurisdiction_level: 'unresolved', rti_portal_url: 'https://rtionline.gov.in/' }, '').portal, null);
  assert.equal(guide({ jurisdiction_level: 'central' }, 'Union of India').portal, 'https://rtionline.gov.in/');
});

test('While a finding or its letter is on hold, the letter cannot be written, copied or downloaded', async () => {
  const held = await openFinding(
    rawFinding('UB1', { rti_draft: { public_authority: 'Department of Samples', body_text: 'Dear officer', word_count: 2, editorial_hold: true, editorial_warning: 'The figure is being rechecked.' } }),
  );
  try {
    const section = held.page.querySelector('#rti');
    assert.equal(section.querySelector('form'), null);
    assert.match(section.textContent, /The figure is being rechecked\./);
    for (const name of ['Copy the letter', 'Download']) assert.equal(byText(section, 'button', name).disabled, true, name);
  } finally {
    await held.close();
  }
  // A hold can arrive without any letter. Then there is no empty letter to look at.
  const bare = await openFinding(rawFinding('UB1', { id: 'fnd-bare', rti_draft: { body_text: '', editorial_hold: true } }));
  try {
    const section = bare.page.querySelector('#rti');
    assert.equal(section.querySelector('.rti-letter'), null);
    assert.match(section.textContent, /cannot be written, copied or downloaded/);
  } finally {
    await bare.close();
  }
  const open = await openFinding(rawFinding('UB1', { id: 'fnd-open', rti_draft: { body_text: 'Dear officer', word_count: 2, public_authority: 'Department of Samples' } }));
  try {
    assert.equal(byText(open.page, 'button', 'Copy the letter').disabled, false);
  } finally {
    await open.close();
  }
});

test('A caution from the editors travels with the copied letter', () => {
  const draft = letter({ editorial_warning: 'Check the year first.' });
  assert.match(rti.letterToCopy(draft), /^EDITORIAL NOTICE: Check the year first\.\n\nDear officer$/);
  assert.match(rti.letterAsFile(draft, finding('UB1')), /Read it and file it yourself/);
});

/* The list --------------------------------------------------------------------------- */

test('The list previews the record beside it, without names, and remembers its order', async () => {
  clearResources();
  const items = [rawFinding('P9'), rawFinding('UB1'), rawFinding('UB1', { id: 'fnd-held', status: 'quarantined' })];
  const hub = mockHub({ '/api/findings': { items, total: 3, limit: 30, offset: 0 } });
  const mounted = await mountDom(() => inSite(h(FindingsPage, { missions: [], refreshTick: 0 })), { url: 'https://aiwatchdogs.in/findings' });
  try {
    await settle(mounted);
    const preview = mounted.container.querySelector('.preview');
    assert.match(preview.textContent, /Expenditure Budget 2025-26/, 'Starts on a row that has a line to show');
    const rows = mounted.container.querySelectorAll('.reg-row');
    assert.match(rows[2].textContent, /Details withheld during a privacy or legal check/);
    assert.doesNotMatch(rows[2].textContent, /Department|₹|2023/);
    await mounted.act(() => rows[0].querySelector('a').focus());
    await settle(mounted, 120);
    assert.match(preview.textContent, /may name people who are not officials/);
    assert.doesNotMatch(mounted.container.innerHTML, /NAMED-CANDIDATE/);
    const place = mods['src/lib/findingStore.ts'].trailFor('fnd-ub1');
    assert.deepEqual([place.previous, place.next, place.trail.href], ['fnd-p9', 'fnd-held', '/findings']);
    assertRenderedA11y(mounted.container.innerHTML, 'findings list', { requireHeadingOrder: true });
  } finally {
    await mounted.cleanup();
    hub.restore();
  }
});

test('Filters live in the address, and a filter that finds nothing offers a way out', async () => {
  clearResources();
  const hub = mockHub({
    '/api/findings': (url) => (url.searchParams.has('search') ? { items: [], total: 0 } : { items: [rawFinding('UB1')], total: 1 }),
  });
  const mounted = await mountDom(() => inSite(h(FindingsPage, { missions: [], refreshTick: 0 })), { url: 'https://aiwatchdogs.in/findings' });
  try {
    await settle(mounted);
    await mounted.act(() => byText(mounted.container, 'button', 'Verified').click());
    assert.equal(mounted.window.location.search, '?status=verified');
    await setInputValue(mounted, mounted.container.querySelector('#findings-search'), 'nowhere');
    await settle(mounted, 260);
    assert.equal(mounted.window.location.search, '?status=verified&search=nowhere');
    assert.match(mounted.container.textContent, /Nothing matches\./);
    await mounted.act(() => byText(mounted.container, 'a', 'Clear filters').click());
    await settle(mounted);
    assert.equal(mounted.window.location.search, '');
    assert.match(mounted.container.textContent, /1 finding/);
    assert.doesNotMatch(mounted.container.textContent, /Nothing matches/);
  } finally {
    await mounted.cleanup();
    hub.restore();
  }
});
