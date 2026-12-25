import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { loadWebModules } from './helpers/renderHarness.mjs';

const mods = await loadWebModules([
  'src/utils.ts',
  'src/router.tsx',
  'src/components/AgentView.tsx',
  'src/components/Toast.tsx',
  'src/components/Footer.tsx',
  'src/pages/BriefPage.tsx',
]);

const utilsMod = mods['src/utils.ts'];

test('isOfficialGovUrl accepts P11-P21 official CDN and agency domains and rejects spoofed/HTTP hosts', () => {
  const valid = [
    'https://d1jmc0u14z2tmp.cloudfront.net/uploads/download_audit_report/2025/report.pdf',
    'https://nhsrcindia.org/sites/default/files/report.pdf',
    'https://www.nhsrcindia.org/report.pdf',
    'https://niua.in/intranet/sites/default/files/study.pdf',
    'https://sbmurban.org/storage/app/media/report.pdf',
    'https://www.cert-in.org.in/',
    'https://www.mahalegislature.org.in/',
    'https://arunachalbudget.in/',
    'https://mls.org.in/',
  ];
  for (const url of valid) {
    assert.equal(utilsMod.isOfficialGovUrl(url), true, `Expected official host: ${url}`);
  }
  const invalid = [
    'http://d1jmc0u14z2tmp.cloudfront.net/uploads/report.pdf',
    'https://evil.cloudfront.net/fake.pdf',
    'https://evil-nhsrcindia.org/fake.pdf',
    'https://example.com/report.pdf',
  ];
  for (const url of invalid) {
    assert.equal(utilsMod.isOfficialGovUrl(url), false, `Expected non-official host: ${url}`);
  }
});
