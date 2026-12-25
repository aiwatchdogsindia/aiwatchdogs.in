function roundToPrecision(abs: number, maxFractionDigits: number): number {
  return abs < 1e20 ? Number(abs.toFixed(maxFractionDigits)) : abs;
}

/** "1 task", "2,500 tasks". */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;
}

export function formatInr(amount: number | null | undefined): string {
  if (amount == null || !Number.isFinite(amount)) return '—';
  const abs = Math.abs(amount);
  if (abs >= 1e7) {
    const scaled = roundToPrecision(abs / 1e7, 2);
    const sign = amount < 0 && scaled > 0 ? '-' : '';
    return `${sign}₹${scaled.toLocaleString('en-IN', { maximumFractionDigits: 2 })} Cr`;
  }
  if (abs >= 1e5) {
    const scaled = roundToPrecision(abs / 1e5, 2);
    if (scaled >= 100) {
      const cr = roundToPrecision(abs / 1e7, 2);
      const sign = amount < 0 && cr > 0 ? '-' : '';
      return `${sign}₹${cr.toLocaleString('en-IN', { maximumFractionDigits: 2 })} Cr`;
    }
    const sign = amount < 0 && scaled > 0 ? '-' : '';
    return `${sign}₹${scaled.toLocaleString('en-IN', { maximumFractionDigits: 2 })} L`;
  }
  const roundedAbs = roundToPrecision(abs, 0);
  if (roundedAbs >= 1e5) {
    const l = roundToPrecision(roundedAbs / 1e5, 2);
    const sign = amount < 0 && l > 0 ? '-' : '';
    return `${sign}₹${l.toLocaleString('en-IN', { maximumFractionDigits: 2 })} L`;
  }
  const sign = amount < 0 && roundedAbs > 0 ? '-' : '';
  return `${sign}₹${roundedAbs.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
}

export function formatInrExact(amount: number | null | undefined): string {
  if (amount == null || !Number.isFinite(amount)) return '—';
  const rounded = Math.round(amount);
  const sign = rounded < 0 ? '-' : '';
  return `${sign}₹${Math.abs(rounded).toLocaleString('en-IN')}`;
}

export function formatRelativeTime(iso?: string | null): string {
  if (!iso) return 'just now';
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso;
  const diffSec = Math.max(0, Math.floor((Date.now() - parsed) / 1000));
  if (diffSec < 15) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} min ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay} d ago`;
  return new Date(parsed).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
}

const DATE_ONLY_ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function formatDateShort(iso?: string | null): string {
  if (!iso || !iso.trim()) return '—';
  const trimmed = iso.trim();
  const dateOnly = DATE_ONLY_ISO_RE.exec(trimmed);
  if (dateOnly) {
    const year = Number(dateOnly[1]);
    const month = Number(dateOnly[2]);
    const day = Number(dateOnly[3]);
    const utcMs = Date.UTC(year, month - 1, day);
    const check = new Date(utcMs);
    if (
      check.getUTCFullYear() === year &&
      check.getUTCMonth() === month - 1 &&
      check.getUTCDate() === day
    ) {
      return new Intl.DateTimeFormat('en-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      }).format(check);
    }
    return trimmed;
  }
  const parsed = Date.parse(trimmed);
  if (Number.isNaN(parsed)) return trimmed;
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  }).format(parsed);
}

export function formatDateTimeIst(iso?: string | null): string {
  if (!iso) return '';
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso;
  const datePart = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  }).format(parsed);
  const timePart = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Kolkata',
  }).format(parsed);
  return `${datePart}, ${timePart} IST`;
}

export function pillarLabel(pillar?: string): string {
  const map: Record<string, string> = {
    procurement: 'Procurement & Tenders',
    audit: 'CAG & PAC Audits',
    budget: 'Union & State Budgets',
    disclosure: 'Public Disclosure',
    scheme: 'Welfare & Social Audits',
    infra: 'Infrastructure & Works',
    infrastructure: 'Infrastructure & Works',
    corporate_political: 'Disclosures & Governance',
    parliament: 'Parliament & RTI',
    justice: 'Courts & Custody',
  };
  return map[(pillar || '').toLowerCase()] || pillar || 'Public Audit';
}

export const SLUG_PROJECT_CODES: Record<string, string> = {
  'police-finances': 'P1',
  'gov-in-public-information': 'P2',
  'union-budget-unspent-funds': 'P3',
  'one-road-two-bills': 'P4',
  'one-teacher-five-grades': 'P5',
  'parliaments-to-do-list': 'P6',
  'only-one-bid': 'P7',
  'sovereign-lies': 'P8',
  'auditing-government-exams': 'P9',
  'innocent-but-locked-up': 'P10',
  'flagged-and-forgotten': 'P11',
  'no-doctor-on-duty': 'P12',
  'empty-benches': 'P13',
  'right-to-wait': 'P14',
  'written-off-never-recovered': 'P15',
  'cess-without-benefit': 'P16',
  'off-the-tracks': 'P17',
  'fined-on-paper': 'P18',
  'deadly-highways': 'P19',
  'smart-on-paper': 'P20',
  'empty-lecture-halls': 'P21',
  'subsidies-ranked': 'P22',
  'sewer-deaths-vs-manual-scavenging-count': 'P23',
  'road-black-spots-rectification-audit': 'P24',
  'karnataka-public-health-procurement-cag': 'P25',
  'east-singhbhum-public-spending': 'P26',
  'chennai-metro-phase-2-porur-connectivity': 'P27',
  'just-released': 'P28',
  'ap-liquor-procurement': 'P29',
  'only-one-bid-round-2': 'P30',
  'only-one-bid-round-3': 'P31',
  'greater-hyderabad-municipal-ulb-coverage': 'P32',
  'constituency-size-before-delimitation': 'P33',
  'jharkhand-nh-toll-and-cag-highways': 'P34',
  'east-singhbhum-rcd-highway-tenders': 'P35',
  'east-singhbhum-highway-blackspots-safety': 'P36',
  'east-singhbhum-highway-land-acquisition': 'P37',
  'east-singhbhum-nh33-elevated-corridor': 'P38',
};

const METHODOLOGY_PROJECT_CODES: Record<string, string> = {
  P1: 'P1',
  W1: 'P2',
  UB1: 'P3',
  OR1: 'P4',
  P5: 'P5',
  P6: 'P6',
  P7: 'P7',
  P8: 'P8',
  P9: 'P9',
  P10: 'P10',
};

/**
 * Returns the canonical sequential project code (P1, P2, P3, ...) for UI display,
 * preferring the hub API's `project_code` and falling back cleanly by slug / methodology.
 */
export function projectCodeFor(
  mission?: {
    project_code?: string | null;
    slug?: string | null;
    methodology_code?: string | null;
  } | null,
): string {
  const explicit = (mission?.project_code || '').trim().toUpperCase();
  if (explicit) return explicit;
  const slug = (mission?.slug || '').trim().toLowerCase();
  if (slug && Object.hasOwn(SLUG_PROJECT_CODES, slug)) return SLUG_PROJECT_CODES[slug];
  const method = (mission?.methodology_code || '').trim().toUpperCase();
  if (method && METHODOLOGY_PROJECT_CODES[method]) return METHODOLOGY_PROJECT_CODES[method];
  return method || 'PRJ';
}

/** Return true when a mission was auto-enlisted from a live government feed (missing/undefined defaults to 'manual'). */
export function isAutoListedMission(
  mission?: {
    listing_source?: string | null;
  } | null,
): boolean {
  return (mission?.listing_source || '').trim().toLowerCase() === 'auto';
}

/** Return true when a mission is a dataset-less intake proposal rather than an active runnable audit. */
export function isProposalMission(
  mission?: {
    status?: string | null;
    total_tasks?: number | null;
  } | null,
): boolean {
  if (!mission) return false;
  return (mission.status || '').trim().toLowerCase() === 'needs_data' && (mission.total_tasks ?? 0) === 0;
}

export const METHODOLOGY_DESCRIPTIONS: Record<string, { name: string; rule: string }> = {
  P1: { name: 'Police Budget-Head Variance', rule: 'MH 2055 / 4055, Actuals vs BE vs RE from official budget documents (cited page and line)' },
  W1: {
    name: 'Public Website Conformity Audit (.gov.in)',
    rule: 'Audits official .gov.in and .nic.in portals in deterministic batches against GIGW 3.0 Annexure II, RTI Act 2005 Section 4(1)(b) proactive disclosure obligations, and statutory web standards, recording observed, missing, unassessable, and not-applicable checkpoints.',
  },
  UB1: {
    name: 'Union Budget lines: budget estimate vs revised estimate vs actual',
    rule: 'Compares budget estimates with actual spending or, where actuals are unavailable or unmatched, revised estimates. Reports gaps of at least 10% and Rs 1 crore using checksummed Union Budget statements.',
  },
  OR1: {
    name: 'One Road, Two Bills: Union duplicate billing & dual-agency claims',
    rule: 'Reads non-overlapping section windows of checksummed Union CAG Audit Report PDFs (past 3 years: 2024, 2025, 2026) for documented duplicate billing, double payments, two receipts, or irregular dual-agency claims while excluding legitimate cost-sharing.',
  },
  P5: {
    name: 'One Teacher, Five Grades: single-teacher & primary staffing concentration',
    rule: 'Cross-checks official MoE UDISE+ national reports (Tables 2.2, 3.3, 4.3, 5.2) across 2023-24 to 2025-26 to map single-teacher concentration (>=10%), pupil overcrowding (>30:1 RTE norm), and Government Primary (I-V) staffing below 2 teachers/school.',
  },
  P6: {
    name: "Parliament's To-Do List: ministerial assurances & follow-up answers",
    rule: 'Verifies formal ministerial assurances across all 56 Union Ministries from Digital Sansad (18th Lok Sabha & Rajya Sabha), citing the original promise, recorded status, and what the follow-up implementation statement actually answered.',
  },
  P7: {
    name: 'Only One Bid: single-bidder tenders & repeat-winner patterns (2016–2026)',
    rule: 'Audits official Indian public procurement records (2016–2026) for non-exempt single-bidder awards, repeat-winner concentration, and compressed bid windows against GFR 2017 Rules 166/173(xx), CVC guidelines, and State procurement rules, separating target tender value from cohort totals.',
  },
  P8: {
    name: 'Sovereign Lies: launch promises vs. subsequent revisions across Union & State/UT schemes',
    rule: 'Cross-checks SHA-256-pinned official launch notifications against subsequent statutory amendments, circulars, and budget records across Indian Union and State/UT schemes — comparing original tax, payout, exit, subsidy, and eligibility commitments against walk-backs while publishing honored or grandfathered schemes as Cleared.',
  },
  P9: {
    name: 'Auditing Government Exams: 3-year schedule vs. conduct audit across Union & State/UT examinations',
    rule: 'Cross-checks SHA-256-pinned official exam schedules and calendars against subsequent public notices, parliamentary replies, and statutory records (Nov 2023 – Nov 2026) — classifying cancellations after conduct, postponements, reschedules, delays, pre-exam cancellations, and technical glitches while publishing exams conducted flawlessly as Cleared.',
  },
  S1: {
    name: 'Swarm Source Discovery (Stage 1)',
    rule: 'Volunteer AI scouts locate official public-record PDFs, CSVs, and datasets on approved government portals, stamp SHA-256 fingerprints, and auto-spawn Stage 2 document-reading tasks.',
  },
  R1: {
    name: 'AI Document Reading & Table Extraction (Stage 2)',
    rule: 'Volunteer AI readers extract structured rows and figures from official public-record documents with verbatim page quotes, verified via deterministic math/quote checks and independent 2-model consensus.',
  },
  X1: {
    name: 'Swarm Cross-Check & Anomaly Audit (Stage 3)',
    rule: 'Volunteer AI auditors cross-check verified Stage 2 extractions against project scope and statutory anchors, publishing neutral, quote-grounded findings only after independent multi-model peer verification.',
  },
  P10: {
    name: 'Innocent But Locked Up: post-acquittal custody overruns & contempt compliance (2021–2026)',
    rule: 'Verifies SHA-256-pinned Supreme Court, High Court, prison, police, NHRC/SHRC, NALSA/SLSA, Parliamentary, and CAG records (2021–2026) across the 4-stage custody chain (acquittal/release order → continued prison detention → contempt/habeas intervention → verified release), while publishing timely-release compliance benchmarks as Cleared.',
  },
  M1: {
    name: 'Single-Bidder & Shortened Bid-Window Concentration',
    rule: 'Audits public procurement records against GFR 2017 Rule 166, State procurement rules, and CVC guidelines for >35% buyer single-bidder share, repeat single-bidder awards (>=3), and compressed (<14-day) open-tender windows while keeping positive, zero, and unknown bidder counts strictly separate.',
  },
  M2: {
    name: 'Split-Tendering & Jurisdiction-Aware Threshold Hugging',
    rule: 'Checks awarded purchase orders and tender estimates against applicable Union GFR 2017 Rules 149/154/155/161 (pre- and post-July 2024) or State procurement ceilings for >=3 awards clustered in 85%–99.9% of a ceiling within 60 days, keeping award values strictly separate from tender estimates.',
  },
  M3: {
    name: 'Repeat-Winner Vendor Concentration & Bid-Spread Clustering',
    rule: 'Measures vendor concentration across awarded public contracts using the Herfindahl–Hirschman Index (HHI > 0.35), top-supplier share (>40%), and narrow L2–L1 bid spreads (<=3% across >=3 tenders) in line with CCI and OECD bid-rigging guidelines.',
  },
  M4: {
    name: 'Unit-Price Outlier, Award-vs-Estimate Variance & Post-Award Escalation',
    rule: 'Flags statistically extreme unit prices (MAD z-score > 2.5 or >1.75× peer median), award-to-estimate variances (>20% and >= Rs 1 lakh), and post-award contract cost escalations (>20% where final/revised values are recorded) under GFR 2017 Rule 173.',
  },
  M5: {
    name: 'March Rush Expenditure Pacing & Same-Year Budget Variance',
    rule: 'Audits official Union and State expenditure accounts against GFR 2017 Rule 62(3) and MoF Cash Management norms, flagging Q4 spending >33% of annual outlay, March spending >15%, and same-year BE/RE/Actuals variances >25% (plus PAC explanatory-note triggers >= Rs 100 crore when explicitly unrecorded).',
  },
  M6: {
    name: 'CAG Linked Audit Para & Dated Disposition Tracker',
    rule: 'Tracks quantified CAG audit paragraphs requiring explicit heading, sentence, or table-cell amount linkage and dated departmental disposition or PAC Action Taken Report (ATR) evidence, preserving unrecorded fields rather than fabricating pending durations.',
  },
  M7: {
    name: 'PMGSY, MPLADS & MGNREGA Physical-Financial Verification',
    rule: 'Cross-checks official PMGSY OMMAS road completion (>=90% financial vs <70% observed physical progress), MPLADS 12-month execution timelines against explicit as-of dates, and MGNREGA 60:40 wage-to-material ratios and pending social-audit recoveries.',
  },
  M8: {
    name: 'Corporate–Electoral–Procurement Proximity Disclosure Lead',
    rule: 'Cross-references official MCA21/CSR filings, ECI/SBI Electoral Bond disclosures, and procurement awards under neutral disclosure framing, strictly separating corroborated exact-CIN matches from normalized-name linkages without fabricating identifiers.',
  },
};

const ALLOWED_PRODUCTION_ORIGINS = new Set([
  'https://aiwatchdogs.in',
  'https://www.aiwatchdogs.in',
]);

// eslint-disable-next-line no-control-regex
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;

export function safeExternalUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || CONTROL_CHAR_RE.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (parsed.username || parsed.password) return null;
    if (!parsed.hostname) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

export function safeInternalPath(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (
    !trimmed ||
    CONTROL_CHAR_RE.test(trimmed) ||
    trimmed.includes('\\') ||
    !trimmed.startsWith('/') ||
    trimmed.startsWith('//')
  ) {
    return null;
  }
  const baseOrigin =
    typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null'
      ? window.location.origin
      : 'https://aiwatchdogs.in';
  try {
    const parsed = new URL(trimmed, baseOrigin);
    if (parsed.origin !== baseOrigin) return null;
    if (parsed.username || parsed.password) return null;
    if (!parsed.pathname.startsWith('/') || parsed.pathname.startsWith('//')) return null;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return null;
  }
}

export function safeDecodeURIComponent(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function getCanonicalOrigin(): string {
  if (typeof window !== 'undefined' && window.location && window.location.origin) {
    const origin = window.location.origin.replace(/\/+$/, '');
    if (ALLOWED_PRODUCTION_ORIGINS.has(origin)) {
      return origin;
    }
    if (import.meta.env.DEV) {
      try {
        const parsed = new URL(origin);
        if (
          (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
          (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
        ) {
          return origin;
        }
      } catch {
        // fall through to canonical production origin
      }
    }
  }
  return 'https://aiwatchdogs.in';
}

const SAFE_PROMPT_TOKEN_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export function isSafePromptToken(raw: unknown): raw is string {
  return typeof raw === 'string' && SAFE_PROMPT_TOKEN_RE.test(raw);
}

export function assertSafePromptToken(raw: string, fieldName: string): string {
  if (!isSafePromptToken(raw)) {
    throw new Error(
      `Invalid ${fieldName}: only letters, numbers, dots, underscores, and hyphens are allowed (no whitespace or control characters).`,
    );
  }
  return raw;
}

export function buildCanonicalJoinPrompt(origin: string = getCanonicalOrigin()): string {
  const base = origin.replace(/\/+$/, '');
  return `Fetch and follow ${base}/join.txt and start a civic-audit agent now`;
}

export function buildProjectJoinPrompt(
  slug: string,
  _methodologyCode?: string,
  origin: string = getCanonicalOrigin(),
): string {
  const safeSlug = assertSafePromptToken(slug, 'project_slug');
  const base = origin.replace(/\/+$/, '');
  return `Fetch and follow ${base}/join.txt and start auditing project ${safeSlug} now`;
}

export function buildTaskJoinPrompt(
  slug: string,
  taskId: string,
  _methodologyCode?: string,
  origin: string = getCanonicalOrigin(),
): string {
  const safeSlug = assertSafePromptToken(slug, 'project_slug');
  const safeTaskId = assertSafePromptToken(taskId, 'task_id');
  const base = origin.replace(/\/+$/, '');
  return `Fetch and follow ${base}/join.txt and run task ${safeTaskId} on ${safeSlug} now`;
}

/** Non-throwing variant for JSX render/tooltip paths; falls back to canonical join prompt on invalid tokens. */
export function safeBuildProjectJoinPrompt(
  slug: string,
  methodologyCode?: string,
  origin: string = getCanonicalOrigin(),
): string {
  if (!isSafePromptToken(slug)) return buildCanonicalJoinPrompt(origin);
  return buildProjectJoinPrompt(slug, methodologyCode, origin);
}

/** Non-throwing variant for JSX render/tooltip paths; falls back safely when tokens are malformed. */
export function safeBuildTaskJoinPrompt(
  slug: string,
  taskId: string,
  methodologyCode?: string,
  origin: string = getCanonicalOrigin(),
): string {
  if (!isSafePromptToken(slug)) return buildCanonicalJoinPrompt(origin);
  if (!isSafePromptToken(taskId)) return buildProjectJoinPrompt(slug, methodologyCode, origin);
  return buildTaskJoinPrompt(slug, taskId, methodologyCode, origin);
}

export function buildEnlistPrompt(origin: string = getCanonicalOrigin()): string {
  const base = origin.replace(/\/+$/, '');
  return `Fetch and follow ${base}/enlist.txt to list my audit project with me`;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes <= 0) return 'Unrecorded';
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB (${bytes.toLocaleString('en-IN')} bytes)`;
  }
  if (bytes >= 1024) {
    return `${(bytes / 1024).toFixed(1)} KB (${bytes.toLocaleString('en-IN')} bytes)`;
  }
  return `${bytes.toLocaleString('en-IN')} bytes`;
}

export function isOfficialGovUrl(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed || CONTROL_CHAR_RE.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'gov.in' ||
      host.endsWith('.gov.in') ||
      host === 'nic.in' ||
      host.endsWith('.nic.in') ||
      host === 'cag.org.in' ||
      host.endsWith('.cag.org.in') ||
      host === 'sansad.in' ||
      host.endsWith('.sansad.in') ||
      host === 'parliament.in' ||
      host.endsWith('.parliament.in') ||
      host === 'rajyasabha.digital' ||
      host.endsWith('.rajyasabha.digital') ||
      host === 'rbi.org.in' ||
      host.endsWith('.rbi.org.in') ||
      host === 'pfrda.org.in' ||
      host.endsWith('.pfrda.org.in') ||
      host === 'nta.ac.in' ||
      host.endsWith('.nta.ac.in') ||
      host === 'natboard.edu.in' ||
      host.endsWith('.natboard.edu.in') ||
      host === 'nbe.edu.in' ||
      host.endsWith('.nbe.edu.in') ||
      host === 'aiimsexams.ac.in' ||
      host.endsWith('.aiimsexams.ac.in') ||
      host === 'ibps.in' ||
      host.endsWith('.ibps.in') ||
      host === 'sbi.co.in' ||
      host.endsWith('.sbi.co.in') ||
      host === 'cdac.in' ||
      host.endsWith('.cdac.in') ||
      host === 'ugc.ac.in' ||
      host.endsWith('.ugc.ac.in') ||
      host === 'csirhrdg.res.in' ||
      host.endsWith('.csirhrdg.res.in') ||
      host === 'wbjeeb.in' ||
      host.endsWith('.wbjeeb.in') ||
      host === 'allahabadhighcourt.in' ||
      host.endsWith('.allahabadhighcourt.in') ||
      host === 'dslsa.org' ||
      host.endsWith('.dslsa.org') ||
      host === 'jhalsa.org' ||
      host.endsWith('.jhalsa.org') ||
      host === 'pshrc.net' ||
      host.endsWith('.pshrc.net') ||
      host === 'd1jmc0u14z2tmp.cloudfront.net' ||
      host === 'd20exy1ygbh3sg.cloudfront.net' ||
      host === 'chennaimetrorail.org' ||
      host.endsWith('.chennaimetrorail.org') ||
      host === 'ksmscl.in' ||
      host.endsWith('.ksmscl.in') ||
      host === 'cityfinance.in' ||
      host.endsWith('.cityfinance.in') ||
      host === 'nsearchives.nseindia.com' ||
      host === 'nhsrcindia.org' ||
      host.endsWith('.nhsrcindia.org') ||
      host === 'niua.in' ||
      host.endsWith('.niua.in') ||
      host === 'sbmurban.org' ||
      host.endsWith('.sbmurban.org') ||
      host === 'cert-in.org.in' ||
      host.endsWith('.cert-in.org.in') ||
      host === 'mahalegislature.org.in' ||
      host.endsWith('.mahalegislature.org.in') ||
      host === 'arunachalbudget.in' ||
      host.endsWith('.arunachalbudget.in') ||
      host === 'mls.org.in' ||
      host.endsWith('.mls.org.in')
    );
  } catch {
    return false;
  }
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

export function downloadTextFile(filename: string, content: string, mime = 'text/plain;charset=utf-8'): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}

/** 1234567 -> "1.2M". Handles negative values, non-finite inputs, and 1000K->1M boundaries. */
export function formatTokens(n: number): string {
  if (!Number.isFinite(n)) return '—';
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  const units: ReadonlyArray<readonly [number, string]> = [
    [1e12, 'T'],
    [1e9, 'B'],
    [1e6, 'M'],
    [1e3, 'K'],
  ];
  for (let i = 0; i < units.length; i += 1) {
    const [size, unit] = units[i];
    if (abs >= size) {
      const scaled = Number((abs / size).toFixed(1));
      if (scaled >= 1000 && i > 0) {
        const [nextSize, nextUnit] = units[i - 1];
        return `${sign}${Number((abs / nextSize).toFixed(1))}${nextUnit}`;
      }
      return `${sign}${scaled}${unit}`;
    }
  }
  return `${sign}${Math.round(abs)}`;
}

export type AssuranceStatusKey = 'pending' | 'fulfilled' | 'partly' | 'dropped' | 'other';

export interface AssuranceStatusMeta {
  key: AssuranceStatusKey;
  label: string;
}

export function formatAssuranceStatus(raw?: string | null): AssuranceStatusMeta {
  const clean = typeof raw === 'string' ? raw.trim() : '';
  const s = clean.toLowerCase().replace(/[\s_-]+/g, '_');
  if (['p', 'pending', 'overdue_pending', 'overdue_pending_assurance',
       'not_fulfilled', 'not_implemented', 'unfulfilled', 'unimplemented',
       'in_progress', 'under_consideration'].includes(s)) {
    return { key: 'pending', label: 'Pending' };
  }
  if (['fully_implemented', 'fimp', 'fulfilled', 'implemented', 'fully_fulfilled',
       'delayed_or_unreadable_followup'].includes(s)) {
    return { key: 'fulfilled', label: 'Fully implemented' };
  }
  if (['partly_implemented', 'partially_implemented', 'partly_fulfilled', 'partially_fulfilled',
       'partial', 'pimp', 'partly_implemented_(pending)', 'partly_implemented_assurance'].includes(s)) {
    return { key: 'partly', label: 'Partly implemented' };
  }
  if (['dropped', 'drp', 'drop', 'dropped_without_fulfillment', 'dropped_(pending_confirmation)',
       'withdrawn', 'lapsed'].includes(s)) {
    return { key: 'dropped', label: 'Dropped' };
  }
  return {
    key: 'other',
    label: clean ? clean.replace(/_/g, ' ') : 'Unrecorded',
  };
}

export interface ParsedAssuranceMetrics {
  ministry: string | null;
  house: string | null;
  session: string | null;
  assuranceRef: string | null;
  promiseDate: string | null;
  recordedStatus: string | null;
  originalPromise: string | null;
  followupAnswer: string | null;
  followupDate: string | null;
  daysElapsed: number | null;
  fulfillmentDays: number | null;
  extensionsCount: number | null;
  extensionUpto: string | null;
  impRecordNo: string | null;
  member: string | null;
  minister: string | null;
  remarks: string | null;
  signalCategory: string | null;
}

function metricStr(m: Record<string, unknown>, ...keys: string[]): string | null {
  for (const k of keys) {
    const v = m[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  }
  return null;
}

function metricNum(m: Record<string, unknown>, ...keys: string[]): number | null {
  for (const k of keys) {
    const v = m[k];
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (typeof v === 'string' && v.trim() !== '') {
      const n = Number(v);
      if (Number.isFinite(n)) return n;
    }
  }
  return null;
}

function metricStrList(m: Record<string, unknown>, ...keys: string[]): string[] {
  for (const k of keys) {
    const v = m[k];
    if (Array.isArray(v)) {
      return v
        .map((item) => (typeof item === 'string' || typeof item === 'number' ? String(item).trim() : ''))
        .filter(Boolean);
    }
    if (typeof v === 'string' && v.trim()) {
      const trimmed = v.trim();
      if (trimmed.startsWith('[')) {
        try {
          const parsed = JSON.parse(trimmed);
          if (Array.isArray(parsed)) {
            return parsed
              .map((item) => (typeof item === 'string' || typeof item === 'number' ? String(item).trim() : ''))
              .filter(Boolean);
          }
        } catch {
          // fall through to comma split
        }
      }
      return trimmed
        .split(/[,;]+/)
        .map((s) => s.trim())
        .filter(Boolean);
    }
  }
  return [];
}

function metricBool(m: Record<string, unknown>, ...keys: string[]): boolean {
  for (const k of keys) {
    const v = m[k];
    if (typeof v === 'boolean') return v;
    if (typeof v === 'number') return v !== 0;
    if (typeof v === 'string') {
      const lower = v.trim().toLowerCase();
      if (lower === 'true' || lower === '1' || lower === 'yes') return true;
      if (lower === 'false' || lower === '0' || lower === 'no') return false;
    }
  }
  return false;
}

export function assuranceCount(value: unknown): number | null {
  const count = typeof value === 'string' && /^\d+(?:\.0+)?$/.test(value.trim()) ? Number(value) : value;
  return typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 ? count : null;
}

// The register cutoff is a measure of age, never a substitute for an action date.
export function assuranceTiming(
  key: AssuranceStatusKey | undefined,
  elapsed?: number | null,
  followup?: number | null,
): { days: number; description: string } | null {
  if (!key || key === 'other') return null;
  const days = assuranceCount(key === 'pending' ? elapsed : followup);
  if (days == null) return null;
  const prefix = {
    pending: 'Pending for',
    fulfilled: 'Fulfilled in',
    partly: 'Partial follow-up after',
    dropped: 'Dropped after',
  }[key];
  return { days, description: `${prefix} ${days.toLocaleString('en-IN')} ${days === 1 ? 'day' : 'days'}` };
}

export function extractAssuranceMetrics(
  metrics?: Record<string, unknown> | null,
): ParsedAssuranceMetrics | null {
  if (!metrics || typeof metrics !== 'object') return null;
  const originalPromise = metricStr(metrics, 'original_promise');
  const recordedStatus = metricStr(metrics, 'recorded_status', 'raw_status');
  const followupAnswer = metricStr(metrics, 'followup_answer');
  if (!originalPromise && !recordedStatus && !followupAnswer) return null;

  return {
    ministry: metricStr(metrics, 'ministry'),
    house: metricStr(metrics, 'house'),
    session: metricStr(metrics, 'session'),
    assuranceRef: metricStr(metrics, 'assurance_ref', 'oassu_no'),
    promiseDate: metricStr(metrics, 'promise_date'),
    recordedStatus,
    originalPromise,
    followupAnswer,
    followupDate: metricStr(metrics, 'followup_date'),
    daysElapsed: assuranceCount(metrics.days_elapsed),
    fulfillmentDays: assuranceCount(metrics.fulfillment_days),
    extensionsCount: assuranceCount(metrics.extensions_count ?? metrics.ext_no),
    extensionUpto: metricStr(metrics, 'extension_upto', 'ext_upto'),
    impRecordNo: metricStr(metrics, 'imp_record_no', 'impRecordNo'),
    member: metricStr(metrics, 'member'),
    minister: metricStr(metrics, 'minister'),
    remarks: metricStr(metrics, 'remarks'),
    signalCategory: metricStr(metrics, 'signal_category'),
  };
}

export function resolveCitationHref(
  cit: {
    role?: string | null;
    source_url?: string | null;
    source_ref?: string | null;
    retrieval_url?: string | null;
    source_landing_page?: string | null;
    sha256?: string | null;
  },
  artifactSha?: string,
): string | null {
  const role = (cit.role || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (role === 'statutory_benchmark') {
    return (
      safeExternalUrl(cit.source_landing_page) ||
      safeExternalUrl(cit.source_url) ||
      safeExternalUrl(cit.retrieval_url) ||
      safeExternalUrl(cit.source_ref)
    );
  }
  const ownUrl = safeExternalUrl(cit.source_url) || safeExternalUrl(cit.retrieval_url);
  const ownDocument =
    ownUrl && cit.sha256 && artifactSha && cit.sha256 !== artifactSha
      ? ownUrl
      : null;
  return (
    ownDocument ||
    safeExternalUrl(cit.source_ref) ||
    ownUrl ||
    safeExternalUrl(cit.source_landing_page)
  );
}

export function formatCitationRoleLabel(role?: string | null): string | null {
  const r = (role || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!r) return null;
  const map: Record<string, string> = {
    primary_tender: 'Primary Tender Record',
    repeat_winner_cohort: 'Repeat-Winner Cohort',
    statutory_benchmark: 'Statutory Benchmark',
    original_promise: 'Original Promise',
    subsequent_walkback: 'Subsequent Walk-Back',
    promise_document: 'Original Promise Record',
    walkback_document: 'Subsequent Revision Record',
    original_schedule: 'Original Exam Schedule',
    conduct_outcome: 'Conduct / Disruption Notice',
    schedule_document: 'Original Schedule Document',
    outcome_document: 'Conduct Outcome Document',
    corroborating_record: 'Corroborating Record',
    recorded_status: 'Recorded Status',
    followup_answer: 'Follow-Up Answer',
    acquittal_and_custody_order: 'Acquittal & Custody Order',
    contempt_and_release_outcome: 'Contempt & Release Outcome',
    contempt_order_document: 'Contempt Order Record',
    acquittal_order_document: 'Acquittal Order Record',
    release_or_compliance_record: 'Release / Compliance Record',
  };
  if (map[r]) return map[r];
  const readable = r.replace(/_/g, ' ');
  return readable.charAt(0).toUpperCase() + readable.slice(1);
}

export interface ParsedOnlyOneBidMetrics {
  caseKey: string | null;
  auditMode: string | null;
  verdict: string | null;
  signalCategory: string | null;
  triggeredRules: string[];
  portal: string | null;
  authority: string | null;
  authorityKey: string | null;
  jurisdiction: string | null;
  jurisdictionLevel: string | null;
  tenderId: string | null;
  ocid: string | null;
  tenderTitle: string | null;
  itemCategory: string | null;
  procurementMethod: string | null;
  exemptionStatus: string | null;
  bidsReceived: number | null;
  technicallyQualifiedBids: number | null;
  effectiveBids: number | null;
  singleBidMechanism: string | null;
  bidWindowDays: number | null;
  publishDate: string | null;
  closeDate: string | null;
  awardDate: string | null;
  fiscalYear: string | null;
  fiscalYearStart: string | null;
  fiscalYearEnd: string | null;
  amountType: string | null;
  awardValueInr: number | null;
  tenderEstimateInr: number | null;
  /** Target tender's own value only (award value, else tender estimate) — NEVER the cohort total. */
  targetTenderValueInr: number | null;
  winnerName: string | null;
  normalizedWinnerKey: string | null;
  winnerTotalWins: number | null;
  winnerSingleBidWins: number | null;
  /** Separate multi-award cohort total for context only — never summed into project exposure. */
  winnerCohortTotalInr: number | null;
  winnerShareByCountPct: number | null;
  winnerShareByValuePct: number | null;
  consecutiveWinStreak: number | null;
  authorityCohortTenders: number | null;
  authoritySingleBidRatePct: number | null;
  relatedTenderIds: string[];
  governingInstrument: string | null;
  sourceLocator: string | null;
  isAnchorCase: boolean;
}

const P7_SIGNAL_SET = new Set([
  'single_bidder_repeat_winner',
  'unexplained_single_bidder',
  'repeat_winner_concentration',
  'short_window_or_process_gap',
]);

export function extractOnlyOneBidMetrics(
  metrics?: Record<string, unknown> | null,
): ParsedOnlyOneBidMetrics | null {
  if (!metrics || typeof metrics !== 'object') return null;

  const tenderId = metricStr(metrics, 'tender_id');
  const ocid = metricStr(metrics, 'ocid');
  const winnerName = metricStr(metrics, 'winner_name');
  const singleBidMechanism = metricStr(metrics, 'single_bid_mechanism');
  const signalCategory = metricStr(metrics, 'signal_category');
  const bidsReceived = metricNum(metrics, 'bids_received');
  const technicallyQualifiedBids = metricNum(metrics, 'technically_qualified_bids');
  const effectiveBids = metricNum(metrics, 'effective_bids');
  const winnerTotalWins = metricNum(metrics, 'winner_total_wins');

  const hasP7Signal = Boolean(signalCategory && P7_SIGNAL_SET.has(signalCategory.toLowerCase()));
  if (
    !tenderId &&
    !ocid &&
    !winnerName &&
    !singleBidMechanism &&
    bidsReceived === null &&
    technicallyQualifiedBids === null &&
    effectiveBids === null &&
    winnerTotalWins === null &&
    !hasP7Signal
  ) {
    return null;
  }

  const awardValueInr = metricNum(metrics, 'award_value_inr');
  const tenderEstimateInr = metricNum(metrics, 'tender_estimate_inr');
  const targetTenderValueInr =
    awardValueInr != null && awardValueInr > 0
      ? awardValueInr
      : tenderEstimateInr != null && tenderEstimateInr > 0
        ? tenderEstimateInr
        : null;

  return {
    caseKey: metricStr(metrics, 'case_key'),
    auditMode: metricStr(metrics, 'audit_mode'),
    verdict: metricStr(metrics, 'verdict'),
    signalCategory,
    triggeredRules: metricStrList(metrics, 'triggered_rules'),
    portal: metricStr(metrics, 'portal'),
    authority: metricStr(metrics, 'authority'),
    authorityKey: metricStr(metrics, 'authority_key'),
    jurisdiction: metricStr(metrics, 'jurisdiction'),
    jurisdictionLevel: metricStr(metrics, 'jurisdiction_level'),
    tenderId,
    ocid,
    tenderTitle: metricStr(metrics, 'tender_title'),
    itemCategory: metricStr(metrics, 'item_category'),
    procurementMethod: metricStr(metrics, 'procurement_method'),
    exemptionStatus: metricStr(metrics, 'exemption_status'),
    bidsReceived,
    technicallyQualifiedBids,
    effectiveBids,
    singleBidMechanism,
    bidWindowDays: metricNum(metrics, 'bid_window_days'),
    publishDate: metricStr(metrics, 'publish_date'),
    closeDate: metricStr(metrics, 'close_date'),
    awardDate: metricStr(metrics, 'award_date'),
    fiscalYear: metricStr(metrics, 'fiscal_year'),
    fiscalYearStart: metricStr(metrics, 'fiscal_year_start'),
    fiscalYearEnd: metricStr(metrics, 'fiscal_year_end'),
    amountType: metricStr(metrics, 'amount_type'),
    awardValueInr,
    tenderEstimateInr,
    targetTenderValueInr,
    winnerName,
    normalizedWinnerKey: metricStr(metrics, 'normalized_winner_key'),
    winnerTotalWins,
    winnerSingleBidWins: metricNum(metrics, 'winner_single_bid_wins'),
    winnerCohortTotalInr: metricNum(metrics, 'winner_cohort_total_inr'),
    winnerShareByCountPct: metricNum(metrics, 'winner_share_by_count_pct'),
    winnerShareByValuePct: metricNum(metrics, 'winner_share_by_value_pct'),
    consecutiveWinStreak: metricNum(metrics, 'consecutive_win_streak'),
    authorityCohortTenders: metricNum(metrics, 'authority_cohort_tenders'),
    authoritySingleBidRatePct: metricNum(metrics, 'authority_single_bid_rate_pct'),
    relatedTenderIds: metricStrList(metrics, 'related_tender_ids'),
    governingInstrument: metricStr(metrics, 'governing_instrument'),
    sourceLocator: metricStr(metrics, 'source_locator'),
    isAnchorCase: metricBool(metrics, 'is_anchor_case'),
  };
}

export function formatJurisdictionLabel(
  jurisdiction?: string | null,
  stateOrUt?: string | null,
  level?: string | null,
): string {
  const lvl = (level || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  const s = (stateOrUt || '').trim();
  const j = (jurisdiction || '').trim();
  if (lvl === 'multi_state' || lvl === 'multistate' || /^multi[-_\s]?state\b/i.test(j)) {
    if (j && !/^(?:state|ut):/i.test(j)) return j;
    return 'Multi-State';
  }
  if (s) {
    if (lvl === 'ut' && !/\(ut\)$/i.test(s)) return `${s} (UT)`;
    return s;
  }
  if (/^state:/i.test(j)) return j.slice(6).trim();
  if (/^ut:/i.test(j)) {
    const utName = j.slice(3).trim();
    return /\(ut\)$/i.test(utName) ? utName : `${utName} (UT)`;
  }
  return j || 'Union of India';
}

function positiveSchemeAmount(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 1e16;
}

/** Mirror the hub's P8 rejection markers. Older reports can omit the assessment. */
export function publishedSchemeExposure(finding: FindingMetricSource): number | null {
  const metrics = finding.anomaly_metrics;
  const checked = metrics?.estimated_exposure_inr_verified;
  const estimate = metrics?.estimated_exposure_inr;
  if (
    finding.quarantined || finding.status === 'quarantined' ||
    (checked !== undefined && checked !== true) ||
    metrics?.unverified_estimated_exposure_claimed != null ||
    (estimate !== undefined && !positiveSchemeAmount(estimate))
  ) return null;

  // An explicit zero is a withdrawal. Legacy responses may omit the field.
  const amount = finding.monetary_exposure_inr ?? estimate;
  return positiveSchemeAmount(amount) ? amount : null;
}

export function sanitizeSchemeElapsedDays(metrics?: Record<string, unknown> | null): number | null {
  if (!metrics || typeof metrics !== 'object') return null;
  const elapsed = metricNum(metrics, 'days_from_promise_to_walkback');
  return elapsed != null && Number.isSafeInteger(elapsed) && elapsed >= 0 ? elapsed : null;
}

export function sanitizeSchemeExposureBasis(
  finding: FindingMetricSource,
  publishedExposure?: number | null,
): string | null {
  const exposure = publishedExposure !== undefined ? publishedExposure : publishedSchemeExposure(finding);
  if (exposure == null || !finding.anomaly_metrics || typeof finding.anomaly_metrics !== 'object') {
    return null;
  }
  return metricStr(finding.anomaly_metrics, 'exposure_basis');
}

export interface ParsedSovereignLiesMetrics {
  caseKey: string | null;
  schemeName: string | null;
  schemeSlug: string | null;
  trancheOrPhase: string | null;
  jurisdiction: string | null;
  jurisdictionLevel: string | null;
  stateOrUt: string | null;
  authority: string | null;
  authorityKey: string | null;
  schemeCategory: string | null;
  governmentEraOrLaunchYear: string | null;
  launchYear: string | null;
  walkbackYear: string | null;
  promiseDate: string | null;
  promiseSummary: string | null;
  promiseDocumentRef: string | null;
  promiseExcerpt: string | null;
  promiseLocator: string | null;
  promiseTokensMatched: string[];
  walkbackDate: string | null;
  walkbackSummary: string | null;
  walkbackDocumentRef: string | null;
  walkbackExcerpt: string | null;
  walkbackLocator: string | null;
  walkbackTokensMatched: string[];
  daysFromPromiseToWalkback: number | null;
  walkbackMechanism: string | null;
  retroactiveImpact: string | null;
  signalCategory: string | null;
  verdict: string | null;
  triggeredRules: string[];
  promisedMetric: string | null;
  revisedMetric: string | null;
  metricUnit: string | null;
  affectedGroup: string | null;
  estimatedExposureInr: number | null;
  exposureBasis: string | null;
  statutoryAnchor: string | null;
  secondaryRole: string | null;
  isSgbAnchor: boolean;
  isAnchorCase: boolean;
  asOfDate: string | null;
  sourceLocator: string | null;
}

const P8_MECHANISM_SET = new Set([
  'retroactive_tax_reversal',
  'midstream_benefit_cut',
  'premature_discontinuation',
  'eligibility_narrowing',
  'lockin_or_exit_restriction',
  'arrears_or_unfunded_promise',
  'grandfathered_or_honored',
  'p8_retroactive_tax_reversal',
  'p8_midstream_benefit_cut',
  'p8_premature_discontinuation',
  'p8_eligibility_narrowing',
  'p8_lockin_or_exit_restriction',
  'p8_arrears_or_unfunded_promise',
]);

export function extractSovereignLiesMetrics(
  metrics?: Record<string, unknown> | null,
  findingExposureInr?: number | null,
): ParsedSovereignLiesMetrics | null {
  if (!metrics || typeof metrics !== 'object') return null;

  const schemeName = metricStr(metrics, 'scheme_name');
  const walkbackMechanism = metricStr(metrics, 'walkback_mechanism');
  const promiseSummary = metricStr(metrics, 'promise_summary');
  const walkbackSummary = metricStr(metrics, 'walkback_summary');
  const promisedMetric = metricStr(metrics, 'promised_metric');
  const revisedMetric = metricStr(metrics, 'revised_metric');
  const retroactiveImpact = metricStr(metrics, 'retroactive_impact');
  const signalCategory = metricStr(metrics, 'signal_category');

  const normSignal = (signalCategory || '').toLowerCase().replace(/[\s-]+/g, '_');
  const hasP8Signal = Boolean(normSignal && P8_MECHANISM_SET.has(normSignal));

  if (
    !schemeName &&
    !walkbackMechanism &&
    !promiseSummary &&
    !walkbackSummary &&
    !promisedMetric &&
    !revisedMetric &&
    !retroactiveImpact &&
    !hasP8Signal
  ) {
    return null;
  }

  const exposure = publishedSchemeExposure({
    methodology_code: 'P8',
    monetary_exposure_inr: findingExposureInr,
    anomaly_metrics: metrics,
  });

  return {
    caseKey: metricStr(metrics, 'case_key'),
    schemeName,
    schemeSlug: metricStr(metrics, 'scheme_slug'),
    trancheOrPhase: metricStr(metrics, 'tranche_or_phase'),
    jurisdiction: metricStr(metrics, 'jurisdiction'),
    jurisdictionLevel: metricStr(metrics, 'jurisdiction_level'),
    stateOrUt: metricStr(metrics, 'state_or_ut'),
    authority: metricStr(metrics, 'authority'),
    authorityKey: metricStr(metrics, 'authority_key'),
    schemeCategory: metricStr(metrics, 'scheme_category'),
    governmentEraOrLaunchYear: metricStr(metrics, 'government_era_or_launch_year'),
    launchYear: metricStr(metrics, 'launch_year'),
    walkbackYear: metricStr(metrics, 'walkback_year'),
    promiseDate: metricStr(metrics, 'promise_date'),
    promiseSummary,
    promiseDocumentRef: metricStr(metrics, 'promise_document_ref'),
    promiseExcerpt: metricStr(metrics, 'promise_excerpt'),
    promiseLocator: metricStr(metrics, 'promise_locator'),
    promiseTokensMatched: metricStrList(metrics, 'promise_tokens_matched'),
    walkbackDate: metricStr(metrics, 'walkback_date'),
    walkbackSummary,
    walkbackDocumentRef: metricStr(metrics, 'walkback_document_ref'),
    walkbackExcerpt: metricStr(metrics, 'walkback_excerpt'),
    walkbackLocator: metricStr(metrics, 'walkback_locator'),
    walkbackTokensMatched: metricStrList(metrics, 'walkback_tokens_matched'),
    daysFromPromiseToWalkback: sanitizeSchemeElapsedDays(metrics),
    walkbackMechanism,
    retroactiveImpact,
    signalCategory,
    verdict: metricStr(metrics, 'verdict'),
    triggeredRules: metricStrList(metrics, 'triggered_rules'),
    promisedMetric,
    revisedMetric,
    metricUnit: metricStr(metrics, 'metric_unit'),
    affectedGroup: metricStr(metrics, 'affected_group'),
    estimatedExposureInr: exposure,
    exposureBasis: exposure != null ? metricStr(metrics, 'exposure_basis') : null,
    statutoryAnchor: metricStr(metrics, 'statutory_anchor'),
    secondaryRole: metricStr(metrics, 'secondary_role'),
    isSgbAnchor: metricBool(metrics, 'is_sgb_anchor'),
    isAnchorCase: metricBool(metrics, 'is_anchor_case'),
    asOfDate: metricStr(metrics, 'as_of_date'),
    sourceLocator: metricStr(metrics, 'source_locator'),
  };
}

export interface ParsedAuditingGovernmentExamsMetrics {
  caseKey: string | null;
  verdict: string | null;
  signalCategory: string | null;
  triggeredRules: string[];
  examName: string | null;
  examSlug: string | null;
  cycleOrStage: string | null;
  examYear: number | null;
  jurisdiction: string | null;
  jurisdictionLevel: string | null;
  stateOrUt: string | null;
  authority: string | null;
  authorityKey: string | null;
  authorityType: string | null;
  examCategory: string | null;
  scheduledDate: string | null;
  actualOrEventDate: string | null;
  delayDays: number | null;
  disruptionType: string | null;
  disruptionReasonCategory: string | null;
  studentsTookExamBeforeCancellation: boolean;
  scheduleSummary: string | null;
  scheduleDocumentRef: string | null;
  scheduleExcerpt: string | null;
  scheduleLocator: string | null;
  scheduleTokensMatched: string[];
  outcomeSummary: string | null;
  outcomeDocumentRef: string | null;
  outcomeExcerpt: string | null;
  outcomeLocator: string | null;
  outcomeTokensMatched: string[];
  affectedCandidatesCount: number | null;
  affectedCandidatesBasis: string | null;
  statutoryAnchor: string | null;
  secondaryRole: string | null;
  isAnchorCase: boolean;
  asOfDate: string | null;
  sourceLocator: string | null;
}

const P9_DISRUPTION_SET = new Set([
  'cancelled_after_conduct',
  'postponed',
  'rescheduled',
  'delayed',
  'cancelled_before_conduct',
  'partial_reexam_or_glitch',
  'flawless_conduct',
  'p9_cancelled_after_conduct',
  'p9_postponed',
  'p9_rescheduled',
  'p9_delayed',
  'p9_cancelled_before_conduct',
  'p9_partial_reexam_or_glitch',
]);

export function extractAuditingGovernmentExamsMetrics(
  metrics?: Record<string, unknown> | null,
): ParsedAuditingGovernmentExamsMetrics | null {
  if (!metrics || typeof metrics !== 'object') return null;

  const examName = metricStr(metrics, 'exam_name');
  const disruptionType = metricStr(metrics, 'disruption_type');
  const scheduleSummary = metricStr(metrics, 'schedule_summary');
  const outcomeSummary = metricStr(metrics, 'outcome_summary');
  const scheduledDate = metricStr(metrics, 'scheduled_date');
  const actualOrEventDate = metricStr(metrics, 'actual_or_event_date');
  const signalCategory = metricStr(metrics, 'signal_category');

  const normSignal = (signalCategory || '').toLowerCase().replace(/[\s-]+/g, '_');
  const hasP9Signal = Boolean(normSignal && P9_DISRUPTION_SET.has(normSignal));

  if (
    !examName &&
    !disruptionType &&
    !scheduleSummary &&
    !outcomeSummary &&
    !scheduledDate &&
    !actualOrEventDate &&
    !hasP9Signal
  ) {
    return null;
  }

  return {
    caseKey: metricStr(metrics, 'case_key'),
    verdict: metricStr(metrics, 'verdict'),
    signalCategory,
    triggeredRules: metricStrList(metrics, 'triggered_rules'),
    examName,
    examSlug: metricStr(metrics, 'exam_slug'),
    cycleOrStage: metricStr(metrics, 'cycle_or_stage'),
    examYear: metricNum(metrics, 'exam_year'),
    jurisdiction: metricStr(metrics, 'jurisdiction'),
    jurisdictionLevel: metricStr(metrics, 'jurisdiction_level'),
    stateOrUt: metricStr(metrics, 'state_or_ut'),
    authority: metricStr(metrics, 'authority'),
    authorityKey: metricStr(metrics, 'authority_key'),
    authorityType: metricStr(metrics, 'authority_type'),
    examCategory: metricStr(metrics, 'exam_category'),
    scheduledDate,
    actualOrEventDate,
    delayDays: metricNum(metrics, 'delay_days'),
    disruptionType,
    disruptionReasonCategory: metricStr(metrics, 'disruption_reason_category'),
    studentsTookExamBeforeCancellation: metricBool(
      metrics,
      'students_took_exam_before_cancellation',
    ),
    scheduleSummary,
    scheduleDocumentRef: metricStr(metrics, 'schedule_document_ref'),
    scheduleExcerpt: metricStr(metrics, 'schedule_excerpt'),
    scheduleLocator: metricStr(metrics, 'schedule_locator'),
    scheduleTokensMatched: metricStrList(metrics, 'schedule_tokens_matched'),
    outcomeSummary,
    outcomeDocumentRef: metricStr(metrics, 'outcome_document_ref'),
    outcomeExcerpt: metricStr(metrics, 'outcome_excerpt'),
    outcomeLocator: metricStr(metrics, 'outcome_locator'),
    outcomeTokensMatched: metricStrList(metrics, 'outcome_tokens_matched'),
    affectedCandidatesCount: metricNum(metrics, 'affected_candidates_count'),
    affectedCandidatesBasis: metricStr(metrics, 'affected_candidates_basis'),
    statutoryAnchor: metricStr(metrics, 'statutory_anchor'),
    secondaryRole: metricStr(metrics, 'secondary_role'),
    isAnchorCase: metricBool(metrics, 'is_anchor_case'),
    asOfDate: metricStr(metrics, 'as_of_date'),
    sourceLocator: metricStr(metrics, 'source_locator'),
  };
}

export interface ParsedInnocentButLockedUpMetrics {
  caseKey: string | null;
  caseTitle: string | null;
  portalCategory: string | null;
  courtTier: string | null;
  stateUt: string | null;
  jurisdiction: string | null;
  year: number | null;
  documentDate: string | null;
  documentRef: string | null;
  overrunMechanism: string | null;
  signalCategory: string | null;
  verdict: string | null;
  triggeredRules: string[];
  stagesVerifiedCount: number | null;
  chainStatus: string | null;
  stage1AcquittalVerified: boolean;
  acquittalOrderDate: string | null;
  acquittalCourt: string | null;
  acquittalCaseNumber: string | null;
  acquittalOrderType: string | null;
  acquittalQuote: string | null;
  stage2ContinuedDetentionVerified: boolean;
  prisonName: string | null;
  custodyAuthority: string | null;
  nonReleaseReason: string | null;
  overrunDays: number | null;
  overrunWindow: string | null;
  stage3ContemptVerified: boolean;
  contemptCaseNumber: string | null;
  contemptCourt: string | null;
  contemptFilingDate: string | null;
  contemptOrderDate: string | null;
  contemptQuote: string | null;
  stage4ReleaseVerified: boolean;
  releaseDate: string | null;
  releaseVerified: boolean;
  compensationInr: number | null;
  judicialDirectionSummary: string | null;
  custodyOrderExcerpt: string | null;
  custodyOrderLocator: string | null;
  custodyOrderTokensMatched: string[];
  contemptOrOutcomeExcerpt: string | null;
  contemptOrOutcomeLocator: string | null;
  contemptOrOutcomeTokensMatched: string[];
  statutoryAnchor: string | null;
  secondaryRole: string | null;
  isAnchorCase: boolean;
  asOfDate: string | null;
  sourceLocator: string | null;
}

const P10_MECHANISM_SET = new Set([
  'post_acquittal_contempt_overrun',
  'bail_or_release_order_contempt',
  'warrant_or_faster_transmission_delay',
  'statutory_commission_detention_finding',
  'institutional_compliance_gap',
  'timely_release_or_compliant',
  'p10_post_acquittal_contempt_overrun',
  'p10_release_order_contempt_overrun',
  'p10_warrant_transmission_delay',
  'p10_statutory_unlawful_detention',
  'p10_institutional_compliance_gap',
]);

// The dashboard and the finding API can both carry older, sparse assessments.
// Explicit verification results take priority over inferred stages and totals.
export function normalizeCustodyEvidence<T extends Record<string, unknown>>(raw: T) {
  const accepted = (key: string) => raw[key] === undefined || metricBool(raw, key);
  const stage = (key: string, fallback: boolean) =>
    raw[key] === undefined ? fallback : metricBool(raw, key);
  const chain = metricStr(raw, 'chain_status');
  const count = metricNum(raw, 'stages_verified_count');
  const mechanism = (metricStr(raw, 'overrun_mechanism', 'signal_category') ?? '')
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  const compliant =
    ['timely_release_or_compliant', 'compliant_control', 'cleared'].includes(mechanism) ||
    chain?.toLowerCase() === 'compliant_control';
  const stageKeys = [
    'stage_1_acquittal_verified',
    'stage_2_continued_detention_verified',
    'stage_3_contempt_verified',
    'stage_4_release_verified',
  ];
  const assessed = stageKeys.some((key) => raw[key] !== undefined);
  const legacyFull = !assessed && !compliant && (chain === 'full_4_stage_chain' || count === 4);
  const orderDate = accepted('acquittal_order_date_verified')
    ? metricStr(raw, 'acquittal_order_date')
    : null;
  const days = metricNum(raw, 'overrun_days');
  const duration = accepted('overrun_days_verified') && days != null &&
    Number.isSafeInteger(days) && days >= 0 && days <= 36_500 ? days : null;
  const amount = metricNum(raw, 'compensation_inr');
  const compensation = accepted('compensation_inr_verified') && amount != null &&
    amount >= 0 && amount <= 1e14 ? amount : null;
  const releaseDate = accepted('release_date_verified') ? metricStr(raw, 'release_date') : null;
  // Mirror hub CustodyEvidence::read: when only one of stage_4_release_verified
  // or release_verified is present on a legacy record, use it as an alias for the other.
  const rawStage4 = raw[stageKeys[3]] === undefined ? undefined : metricBool(raw, stageKeys[3]);
  const rawRelease = raw.release_verified === undefined ? undefined : metricBool(raw, 'release_verified');
  const release = rawRelease !== undefined
    ? rawRelease
    : rawStage4 !== undefined
      ? rawStage4
      : Boolean(releaseDate);
  const s1 = stage(stageKeys[0], legacyFull || Boolean(orderDate || raw.acquittal_case_number || raw.acquittal_quote));
  const s2 = stage(stageKeys[1], legacyFull || (!compliant && Boolean((duration ?? 0) > 0 || raw.non_release_reason)));
  const s3 = stage(stageKeys[2], legacyFull || Boolean(
    raw.contempt_case_number || raw.contempt_court || raw.contempt_filing_date ||
    raw.contempt_order_date || raw.contempt_quote,
  ));
  const s4 = rawStage4 !== undefined
    ? rawStage4
    : rawRelease !== undefined
      ? rawRelease
      : legacyFull || release;
  const computed = [s1, s2, s3, s4].filter(Boolean).length;
  const derivedChain = computed === 4 ? 'full_4_stage_chain'
    : computed === 3 ? 'partial_3_stage' : 'institutional_record';

  return {
    ...raw,
    stages_verified_count: assessed ? computed : count ?? (computed || null),
    chain_status: assessed && !compliant ? derivedChain : chain ?? undefined,
    stage_1_acquittal_verified: s1,
    stage_2_continued_detention_verified: s2,
    stage_3_contempt_verified: s3,
    stage_4_release_verified: s4,
    acquittal_order_date: s1 ? orderDate : null,
    acquittal_quote: s1 ? metricStr(raw, 'acquittal_quote') : null,
    non_release_reason: s2 ? metricStr(raw, 'non_release_reason') : null,
    overrun_days: s2 || duration === 0 ? duration : null,
    overrun_window: s2 && duration != null ? metricStr(raw, 'overrun_window') : null,
    contempt_case_number: s3 ? metricStr(raw, 'contempt_case_number') : null,
    contempt_court: s3 ? metricStr(raw, 'contempt_court') : null,
    contempt_filing_date: s3 ? metricStr(raw, 'contempt_filing_date') : null,
    contempt_order_date: s3 ? metricStr(raw, 'contempt_order_date') : null,
    contempt_quote: s3 ? metricStr(raw, 'contempt_quote') : null,
    release_verified: release,
    release_date: release ? releaseDate : null,
    compensation_inr: compensation,
  };
}

export function extractInnocentButLockedUpMetrics(
  metrics?: Record<string, unknown> | null,
): ParsedInnocentButLockedUpMetrics | null {
  if (!metrics || typeof metrics !== 'object') return null;

  const evidence = normalizeCustodyEvidence(metrics);
  const overrunMechanism = metricStr(metrics, 'overrun_mechanism');
  const portalCategory = metricStr(metrics, 'portal_category');
  const acquittalCourt = metricStr(metrics, 'acquittal_court');
  const acquittalCaseNumber = metricStr(metrics, 'acquittal_case_number');
  const contemptCaseNumber = evidence.contempt_case_number;
  const prisonName = metricStr(metrics, 'prison_name');
  const chainStatus = evidence.chain_status ?? null;
  const signalCategory = metricStr(metrics, 'signal_category');
  const overrunDays = evidence.overrun_days;

  const normSignal = (signalCategory || '').toLowerCase().replace(/[\s-]+/g, '_');
  const hasP10Signal = Boolean(normSignal && P10_MECHANISM_SET.has(normSignal));

  if (
    !overrunMechanism &&
    !portalCategory &&
    !acquittalCourt &&
    !acquittalCaseNumber &&
    !contemptCaseNumber &&
    !prisonName &&
    !chainStatus &&
    overrunDays === null &&
    !hasP10Signal
  ) {
    return null;
  }

  return {
    caseKey: metricStr(metrics, 'case_key'),
    caseTitle: metricStr(metrics, 'case_title'),
    portalCategory,
    courtTier: metricStr(metrics, 'court_tier'),
    stateUt: metricStr(metrics, 'state_ut'),
    jurisdiction: metricStr(metrics, 'jurisdiction'),
    year: metricNum(metrics, 'year'),
    documentDate: metricStr(metrics, 'document_date'),
    documentRef: metricStr(metrics, 'document_ref'),
    overrunMechanism,
    signalCategory,
    verdict: metricStr(metrics, 'verdict'),
    triggeredRules: metricStrList(metrics, 'triggered_rules'),
    stagesVerifiedCount: evidence.stages_verified_count,
    chainStatus,
    stage1AcquittalVerified: evidence.stage_1_acquittal_verified,
    acquittalOrderDate: evidence.acquittal_order_date,
    acquittalCourt,
    acquittalCaseNumber,
    acquittalOrderType: metricStr(metrics, 'acquittal_order_type'),
    acquittalQuote: evidence.acquittal_quote,
    stage2ContinuedDetentionVerified: evidence.stage_2_continued_detention_verified,
    prisonName,
    custodyAuthority: metricStr(metrics, 'custody_authority'),
    nonReleaseReason: evidence.non_release_reason,
    overrunDays,
    overrunWindow: evidence.overrun_window,
    stage3ContemptVerified: evidence.stage_3_contempt_verified,
    contemptCaseNumber,
    contemptCourt: evidence.contempt_court,
    contemptFilingDate: evidence.contempt_filing_date,
    contemptOrderDate: evidence.contempt_order_date,
    contemptQuote: evidence.contempt_quote,
    stage4ReleaseVerified: evidence.stage_4_release_verified,
    releaseDate: evidence.release_date,
    releaseVerified: evidence.release_verified,
    compensationInr: evidence.compensation_inr,
    judicialDirectionSummary: metricStr(metrics, 'judicial_direction_summary'),
    custodyOrderExcerpt: metricStr(metrics, 'custody_order_excerpt'),
    custodyOrderLocator: metricStr(metrics, 'custody_order_locator'),
    custodyOrderTokensMatched: metricStrList(metrics, 'custody_order_tokens_matched'),
    contemptOrOutcomeExcerpt: metricStr(metrics, 'contempt_or_outcome_excerpt'),
    contemptOrOutcomeLocator: metricStr(metrics, 'contempt_or_outcome_locator'),
    contemptOrOutcomeTokensMatched: metricStrList(metrics, 'contempt_or_outcome_tokens_matched'),
    statutoryAnchor: metricStr(metrics, 'statutory_anchor'),
    secondaryRole: metricStr(metrics, 'secondary_role'),
    isAnchorCase: metricBool(metrics, 'is_anchor_case'),
    asOfDate: metricStr(metrics, 'as_of_date'),
    sourceLocator: metricStr(metrics, 'source_locator'),
  };
}

type FindingMetricSource = {
  methodology_code: string;
  monetary_exposure_inr?: number | null;
  amount_label?: string | null;
  anomaly_metrics?: Record<string, unknown> | null;
  quarantined?: boolean;
  status?: string;
};

export function custodyCompensation(
  finding: FindingMetricSource,
  record: ParsedInnocentButLockedUpMetrics | null,
): number | null {
  const metrics = finding.anomaly_metrics;
  // Legacy exposure is an alias only for reports without a compensation assessment.
  const amount = metrics?.compensation_inr !== undefined || metrics?.compensation_inr_verified !== undefined
    ? record ? record.compensationInr : normalizeCustodyEvidence(metrics).compensation_inr
    : finding.monetary_exposure_inr;
  return amount != null && amount > 0 && amount <= 1e14 ? amount : null;
}
