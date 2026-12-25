import { useEffect, useState } from 'react';
import { CHANGELOG_ENTRIES, type ChangelogEntry } from '../lib/changelog';
import { changelogAnchor } from '../lib/changelogTypes';
import { revealRows } from '../lib/reveal';
import '../styles/text-pages.css';
import { formatDateTimeIst, safeExternalUrl } from '../utils';

const REPO = 'https://github.com/aiwatchdogsindia/aiwatchdogs.in';
const BATCH = 15;

const linkedIndex = () => {
  const id = window.location.hash.replace(/^#/, '');
  return id ? CHANGELOG_ENTRIES.findIndex((entry) => changelogAnchor(entry) === id) : -1;
};

/** Where the change was made: a pull request, or a commit made straight to the main branch. */
function origin(entry: ChangelogEntry): { href: string; label: string } | null {
  if (entry.pr) return { href: safeExternalUrl(entry.prUrl) || `${REPO}/pull/${entry.pr}`, label: `Pull request ${entry.pr}` };
  if (entry.commit) {
    return { href: safeExternalUrl(entry.commitUrl) || `${REPO}/commit/${entry.commit}`, label: `Commit ${entry.commit}` };
  }
  return null;
}

export function ChangelogPage() {
  const [shown, setShown] = useState(() => Math.max(BATCH, linkedIndex() + 5));

  // The browser cannot jump to an entry that was not on the page yet when the link was opened.
  useEffect(() => {
    const jump = () => {
      const at = linkedIndex();
      if (at < 0) return;
      setShown((n) => Math.max(n, at + 5));
      window.requestAnimationFrame(() =>
        document.getElementById(changelogAnchor(CHANGELOG_ENTRIES[at]))?.scrollIntoView({ block: 'start' }),
      );
    };
    jump();
    window.addEventListener('hashchange', jump);
    return () => window.removeEventListener('hashchange', jump);
  }, []);

  const older = Math.max(0, CHANGELOG_ENTRIES.length - shown);
  const showUpTo = (n: number) => revealRows('changes', shown, () => setShown(n));
  return (
    <div className="wrap changelog">
      <header className="page-head">
        <h1>Changelog</h1>
        <p className="lede">
          Changes to this site and to the way records are checked, newest first. For changes to findings, follow{' '}
          <a href="/feed.atom">the findings feed</a>.
        </p>
      </header>
      <ol id="changes" className="changes">
        {CHANGELOG_ENTRIES.slice(0, shown).map((entry) => {
          const from = origin(entry);
          return (
            <li key={changelogAnchor(entry)} id={changelogAnchor(entry)} className="change" tabIndex={-1}>
              <p className="change-when">
                <time dateTime={entry.mergedAt}>{formatDateTimeIst(entry.mergedAt)}</time>
                {from && (
                  <a href={from.href} target="_blank" rel="noopener noreferrer">
                    {from.label}
                    <span className="sr-only"> (opens in a new tab)</span>
                  </a>
                )}
              </p>
              <div>
                <h2>{entry.title}</h2>
                <ul className="points">
                  {entry.items.map((text) => (
                    <li key={text}>{text}</li>
                  ))}
                </ul>
              </div>
            </li>
          );
        })}
      </ol>
      {older > 0 && (
        <p className="actions">
          <button type="button" className="btn is-line" onClick={() => showUpTo(shown + BATCH)}>
            Show {Math.min(BATCH, older).toLocaleString('en-IN')} older
          </button>
          <button type="button" className="btn-text" onClick={() => showUpTo(CHANGELOG_ENTRIES.length)}>
            Show all {CHANGELOG_ENTRIES.length.toLocaleString('en-IN')}
          </button>
        </p>
      )}
    </div>
  );
}
