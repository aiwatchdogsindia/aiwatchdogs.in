import { CHANGELOG_ENTRIES, type ChangelogEntry } from '../lib/changelog';
import { Link } from '../router';

const SHORT_DATE = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  timeZone: 'Asia/Kolkata',
});

/** One-word kind of release, read from its title. */
export function changelogKind(title: string): string {
  const t = title.trim();
  if (/^enlist\b|^P\d+\s+—|new .*projects?\b/i.test(t)) return 'New project';
  if (/\btests?\b|invariant/i.test(t)) return 'Tests';
  if (/faster|\bcache\b|fewer polls|startup|dead code/i.test(t)) return 'Performance';
  if (/^ui\b|dark mode|laid out|easier-to-read|opens in white|homepage|\bmap\b/i.test(t)) return 'Design';
  if (/^fix\b|harden|redact|^strip\b|^restore\b|no more|http \d{3}|exploit|closes/i.test(t)) return 'Fix';
  return 'Update';
}

/** Anchor id of an entry on /changelog. */
export function changelogAnchor(entry: ChangelogEntry): string {
  return entry.pr ? `pr-${entry.pr}` : `commit-${entry.commit || entry.mergedAt}`;
}

function shortDate(iso: string): string {
  const parsed = Date.parse(iso);
  return Number.isNaN(parsed) ? '' : SHORT_DATE.format(parsed);
}

/** Homepage card: the latest releases on a vertical timeline. */
export function ChangelogCard({ limit = 6 }: { limit?: number }) {
  const entries = CHANGELOG_ENTRIES.slice(0, limit);
  if (entries.length === 0) return null;

  return (
    <section className="changelog-card" aria-labelledby="changelog-card-title">
      <header className="changelog-card-head">
        <h2 id="changelog-card-title">Changelog</h2>
        <Link to="/changelog" className="changelog-card-open" aria-label="Open the full changelog">
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
            <path d="M5 11L11 5M6 5h5v5" fill="none" stroke="currentColor" strokeWidth="1.6" />
          </svg>
        </Link>
      </header>

      <ol className="changelog-timeline">
        {entries.map((entry) => {
          const anchor = changelogAnchor(entry);
          return (
            <li key={anchor} className="changelog-timeline-item">
              <span className="changelog-timeline-dot" aria-hidden="true" />
              <div className="changelog-timeline-meta">
                {changelogKind(entry.title)}
                {' · '}
                <time dateTime={entry.mergedAt}>{shortDate(entry.mergedAt)}</time>
              </div>
              <Link to={`/changelog#${anchor}`} className="changelog-timeline-title">
                {entry.title}
              </Link>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
