import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { api } from '../api/client';
import { AgentName, hasHarnessModel, resolveHarnessModel } from '../components/AgentLogos';
import { CHECK_MEANINGS, CheckNames, CheckTable, findingStanding, standingSentence } from '../components/Checks';
import { FigureLine, RecordEntry, WorkingTable, findingContext } from '../components/FindingFile';
import { RtiLetter } from '../components/RtiLetter';
import { useToast } from '../components/Toast';
import { VoteButtons } from '../components/VoteButtons';
import { citationLink, citationTitle, recordEntries, ruleNames } from '../lib/citations';
import { findingBrief, findingFacts, findingHeadline, isWithheld } from '../lib/findingFacts';
import { rememberedFinding, trailFor, useFinding } from '../lib/findingStore';
import { recordedValues } from '../lib/recordedValues';
import { getEditorialStatusTag, getFindingDisplayTag, getFindingTag } from '../lib/tags';
import { Link } from '../router';
import type { FindingCorrection, FindingItem } from '../types';
import {
  METHODOLOGY_DESCRIPTIONS,
  copyToClipboard,
  formatBytes,
  formatDateShort,
  isOfficialGovUrl,
  plural,
  safeExternalUrl,
} from '../utils';
import '../styles/finding-page.css';

const viewsInFlight = new Set<string>();

/** Counts a read once per finding and browser session. A failed count is tried again next time. */
function useReadCount(id: string, isLoaded: boolean): void {
  useEffect(() => {
    if (!isLoaded) return;
    const key = `aw.read.${id}`;
    try {
      if (window.sessionStorage.getItem(key) || viewsInFlight.has(key)) return;
    } catch {
      // Without storage every visit would count again, so count none.
      return;
    }
    viewsInFlight.add(key);
    api
      .recordFindingView(id)
      .then(
        () => {
          try {
            window.sessionStorage.setItem(key, '1');
          } catch {
            // Storage filled up in the meantime.
          }
        },
        () => undefined,
      )
      .finally(() => viewsInFlight.delete(key));
  }, [id, isLoaded]);
}

function hasReviewNotice(finding: FindingItem): boolean {
  const editorial = finding.editorial_status;
  return Boolean(
    finding.has_corrections ||
      (editorial && editorial !== 'none') ||
      (finding.corrections?.length ?? 0) > 0 ||
      ['under_review', 'under_editorial_review', 'corrected', 'retracted', 'retracted_false_positive'].includes(
        finding.status,
      ),
  );
}

/** The log can hold the same correction twice, once per step. Keep the one that names the change. */
function distinctCorrections(all: FindingCorrection[]): FindingCorrection[] {
  const byText = new Map<string, FindingCorrection>();
  for (const c of all) {
    const key = `${c.summary}|${c.source_discrepancy ?? ''}`;
    const kept = byText.get(key);
    if (!kept || (!kept.previous_status && c.previous_status)) byText.set(key, c);
  }
  return [...byText.values()];
}

/** "editorial-audit-2026-11-29" -> "Editorial audit". */
function reviewerName(raw?: string): string {
  const name = (raw || 'Editorial desk').replace(/-\d{4}-\d{2}-\d{2}$/, '');
  if (!/^editorial/i.test(name)) return name;
  const words = name.replace(/[-_]+/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** What was corrected, by whom and why. It comes before the finding, not after it. */
function Corrections({ finding }: { finding: FindingItem }) {
  const corrections = distinctCorrections(finding.corrections ?? []);
  const tag = getEditorialStatusTag(finding.editorial_status) ?? getFindingDisplayTag(finding);
  return (
    <section className="corrections" aria-labelledby="corrections-title">
      <h2 id="corrections-title">{corrections.length > 0 ? 'What changed' : tag.label}</h2>
      {corrections.length === 0 ? (
        <p>{standingSentence(finding)}</p>
      ) : (
        <ol className="corrections-list">
          {corrections.map((c, i) => {
            const evidence = safeExternalUrl(c.source_evidence_url);
            return (
              <li key={c.id ?? i}>
                <p className="corrections-when">
                  {c.created_at ? formatDateShort(c.created_at) : 'Date not recorded'}
                  <span>{reviewerName(c.reviewer)}</span>
                </p>
                <div>
                  <p>
                    {c.previous_status && c.new_status && c.previous_status !== c.new_status && (
                      <strong>
                        {getFindingTag(c.previous_status).label} to {getFindingTag(c.new_status).label.toLowerCase()}.{' '}
                      </strong>
                    )}
                    {c.summary}
                  </p>
                  {c.source_discrepancy && <p>{c.source_discrepancy}</p>}
                  {c.rti_notice && <p>About the RTI letter: {c.rti_notice}</p>}
                  {evidence && (
                    <p>
                      <a href={evidence} target="_blank" rel="noopener noreferrer">
                        Open the document this rests on
                        <span className="sr-only"> (opens in a new tab)</span>
                      </a>
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

function OutLink({ url, children }: { url: string; children?: ReactNode }) {
  return (
    <a href={url} target="_blank" rel="noopener noreferrer">
      {children ?? url}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

function Fingerprint({ value }: { value: string }) {
  const toast = useToast();
  return (
    <span className="fingerprint">
      <code>{value}</code>
      <button
        type="button"
        className="btn-text"
        onClick={() => {
          void copyToClipboard(value).then((ok) => toast(ok ? 'Fingerprint copied' : 'Copying was blocked'));
        }}
      >
        Copy
      </button>
    </span>
  );
}

/** Everything needed to fetch the same bytes again: addresses, size, date and fingerprint. */
function FileFacts({ finding }: { finding: FindingItem }) {
  const prov = finding.provenance;
  const retrieval = safeExternalUrl(prov?.retrieval_url || finding.source_url);
  const landing = safeExternalUrl(prov?.source_landing_page);
  const mirror = safeExternalUrl(prov?.mirror_url);
  const archive = safeExternalUrl(prov?.archive_url);
  const second = safeExternalUrl(prov?.secondary_url);
  const rows: Array<[string, ReactNode]> = [];
  if (prov?.official_publisher) rows.push(['Publisher', prov.official_publisher]);
  if (landing) {
    rows.push([isOfficialGovUrl(landing) ? 'Official page' : 'Page it is listed on', <OutLink key="l" url={landing} />]);
  }
  if (retrieval) {
    rows.push([
      isOfficialGovUrl(retrieval) ? 'Official file' : 'Public copy we read',
      <OutLink key="r" url={retrieval} />,
    ]);
  }
  if (prov?.mirror_name || mirror) {
    rows.push([
      'Copy kept by',
      mirror ? <OutLink key="m" url={mirror}>{prov?.mirror_name || mirror}</OutLink> : prov?.mirror_name,
    ]);
  }
  if (archive) rows.push(['Archived copy', <OutLink key="a" url={archive} />]);
  if (prov?.source_locator) rows.push(['Place in the file', prov.source_locator]);
  rows.push(['Size', formatBytes(prov?.byte_size).replace('Unrecorded', 'Not recorded')]);
  rows.push(['Fetched', prov?.fetched_at ? formatDateShort(prov.fetched_at) : 'Not recorded']);
  rows.push([
    'SHA-256 fingerprint',
    prov?.observed_sha256 ? <Fingerprint key="s" value={prov.observed_sha256} /> : 'Not recorded',
  ]);
  if (second) rows.push(['Second file', <OutLink key="2" url={second} />]);
  if (prov?.secondary_sha256) {
    rows.push(['Its fingerprint', <Fingerprint key="s2" value={prov.secondary_sha256} />]);
  }
  return (
    <details className="file-facts">
      <summary>How to get the same file</summary>
      <dl>
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

function RecordSide({ finding, isComplete }: { finding: FindingItem; isComplete: boolean }) {
  const { marks } = useMemo(() => findingFacts(finding), [finding]);
  const records = recordEntries(finding);
  const rules = ruleNames(finding);
  const standing = findingStanding(finding);
  const document =
    records.length === 0
      ? citationLink({ source_url: finding.provenance?.retrieval_url || finding.source_url } as never, finding)
      : null;
  return (
    <div className="sheet record-side">
      {records.map((cits, i) => {
        const link = citationLink(cits[0], finding);
        const publisher = cits[0].official_publisher;
        const title = citationTitle(cits[0], finding);
        return (
          <RecordEntry key={i} cits={cits} finding={finding} marks={marks} withNames>
            {(link || publisher) && (
              <p className="entry-source">
                {publisher && publisher !== title ? `${publisher}. ` : ''}
                {link && (link.official ? `From ${link.host}.` : `From a public copy at ${link.host}.`)}
              </p>
            )}
          </RecordEntry>
        );
      })}
      {records.length === 0 && (
        <div className="entry">
          <p className="entry-head">
            <span className="entry-title">
              {finding.artifact_title || finding.provenance?.official_publisher || 'Source document'}
            </span>
            {document && (
              <a className="entry-link" href={document.href} target="_blank" rel="noopener noreferrer">
                Open document
                <span className="sr-only"> on {document.host}, opens in a new tab</span>
              </a>
            )}
          </p>
          <p className="entry-withheld">
            {standing === 'cleared'
              ? 'Nothing in this record was flagged, so there is no line to quote.'
              : isComplete
                ? 'No line was copied from the document.'
                : 'Loading the record.'}
          </p>
        </div>
      )}
      {rules.length > 0 && (
        <section className="rules" aria-labelledby="rules-title">
          <h2 id="rules-title">Measured against</h2>
          <ul>
            {rules.map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
        </section>
      )}
      <FileFacts finding={finding} />
    </div>
  );
}

function FoundBy({ finding }: { finding: FindingItem }) {
  const agent = finding.submitted_coding_agent;
  const model = finding.submitted_coding_agent_model;
  const isKnown = hasHarnessModel(resolveHarnessModel({ codingAgent: agent, codingAgentModel: model }));
  return (
    <p>
      {findingStanding(finding) === 'cleared' ? 'Read by' : 'Found by'}{' '}
      {finding.submitted_by ? (
        <Link to={`/a/${encodeURIComponent(finding.submitted_by)}`}>@{finding.submitted_by}</Link>
      ) : (
        'a volunteer’s agent'
      )}
      {isKnown && (
        <>
          {' '}
          with <AgentName agent={agent} model={model} />
        </>
      )}
      {finding.created_at && <> on {formatDateShort(finding.created_at)}</>}.
    </p>
  );
}

function CheckedBy({ finding, isComplete }: { finding: FindingItem; isComplete: boolean }) {
  const reviews = finding.verifications ?? [];
  const notes = reviews.filter((v) => v.notes?.trim());
  return (
    <section aria-labelledby="checked-title">
      <h2 id="checked-title">Who checked it</h2>
      <div className="checked-intro">
        <FoundBy finding={finding} />
      </div>
      {reviews.length > 0 ? (
        <>
          <CheckTable finding={finding} />
          <p className="hint">
            {CHECK_MEANINGS.map(({ name, meaning }) => `${name}: ${meaning}.`).join(' ')}
          </p>
          {notes.length > 0 && (
            <details className="plain-details checked-notes">
              <summary>Read {plural(notes.length, 'note')} from the checkers</summary>
              <ul>
                {notes.map((v, i) => (
                  <li key={v.id ?? i}>
                    <strong>@{v.verifier_handle}</strong> {v.notes}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      ) : (
        <p className="quiet">
          {!isComplete
            ? 'Loading the checks.'
            : findingStanding(finding) === 'cleared'
              ? 'Cleared records are published as they are logged. Nobody has rechecked this one yet.'
              : 'No agent has checked it yet. The check has to come from a different tool and model than the one that found it.'}
        </p>
      )}
    </section>
  );
}

function RecordedValues({ finding }: { finding: FindingItem }) {
  const values = useMemo(() => recordedValues(finding), [finding]);
  const method = METHODOLOGY_DESCRIPTIONS[finding.methodology_code];
  if (values.length === 0 && !method) return null;
  return (
    <details className="recorded">
      <summary>The rule, and every value we recorded</summary>
      {method && (
        <p className="recorded-rule">
          <strong>{method.name}.</strong> {method.rule}
          {finding.rule_triggered && (
            <>
              {' '}
              Rule code: <code>{finding.rule_triggered}</code>
            </>
          )}
        </p>
      )}
      {finding.summary && <p className="recorded-rule">{finding.summary}</p>}
      {values.length > 0 && (
        <table>
          <caption className="sr-only">Recorded values</caption>
          <tbody>
            {values.map((row) => (
              <tr key={row.key}>
                <th scope="row">{row.label}</th>
                <td className={row.value.length > 40 ? 'is-text' : undefined}>{row.value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </details>
  );
}

function ShareButton({ headline, id }: { headline: string; id: string }) {
  const toast = useToast();
  const share = async () => {
    const url = `${window.location.origin}/findings/${encodeURIComponent(id)}`;
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: headline, url });
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
      }
    }
    toast((await copyToClipboard(url)) ? 'Link copied' : 'Copying was blocked. The link is in your address bar.');
  };
  return (
    <button type="button" className="btn is-line is-small" onClick={() => void share()}>
      Share
    </button>
  );
}

function NextFinding({ id }: { id: string }) {
  const place = trailFor(id);
  if (!place) {
    return (
      <nav className="next-finding" aria-label="More findings">
        <Link to="/findings">All findings</Link>
      </nav>
    );
  }
  const next = rememberedFinding(place.next);
  const previous = rememberedFinding(place.previous);
  return (
    <nav className="next-finding" aria-label={place.trail.label}>
      <Link to={place.trail.href}>{place.trail.label}</Link>
      {previous && (
        <Link className="next-one" to={`/findings/${encodeURIComponent(String(previous.id))}`} rel="prev">
          <span className="quiet">Previous</span>
          {isWithheld(previous) ? 'Withheld finding' : findingHeadline(previous)}
        </Link>
      )}
      {next && (
        <Link className="next-one" to={`/findings/${encodeURIComponent(String(next.id))}`} rel="next">
          <span className="quiet">Next</span>
          {isWithheld(next) ? 'Withheld finding' : findingHeadline(next)}
        </Link>
      )}
    </nav>
  );
}

function Withheld({ finding }: { finding: FindingItem }) {
  return (
    <section className="wrap band page-short">
      <h1>This finding is withheld</h1>
      <p className="lede">
        {finding.quarantine_reason ||
          'It is on hold after a privacy or legal flag. Its figures, sources, checks and letter stay hidden while a person looks at it.'}
      </p>
      <p>
        <Link to="/findings">All findings</Link>
      </p>
    </section>
  );
}

export function FindingPage({
  id,
  onTitle,
}: {
  id: string;
  onTitle: (title: string) => void;
  refreshTick?: number;
}) {
  const { data: finding, isComplete, error, status, retry } = useFinding(id);
  const withheld = finding ? isWithheld(finding) : false;
  const headline = finding && !withheld ? findingHeadline(finding) : null;
  // Draw the ticks once, on arrival, not again when the full record replaces the list version.
  const [animate] = useState(() => !finding);
  useReadCount(id, isComplete);

  useEffect(() => {
    if (headline) onTitle(headline);
    else if (withheld) onTitle('Withheld finding');
  }, [headline, withheld, onTitle]);

  if (!finding) {
    if (error) {
      return (
        <section className="wrap band page-short">
          <h1>{status === 404 ? 'There is no finding at this address' : 'This finding did not load'}</h1>
          <p className="lede">
            {status === 404
              ? 'The link may be cut short. Published findings are never deleted, even when they are withdrawn.'
              : error}
          </p>
          <p className="page-actions">
            {status !== 404 && (
              <button type="button" className="btn" onClick={retry}>
                Try again
              </button>
            )}
            <Link to="/findings">All findings</Link>
          </p>
        </section>
      );
    }
    return (
      <div role="status" aria-label="Loading the finding">
        <div className="file is-page is-loading" aria-hidden="true">
          <div className="note-side">
            {Array.from({ length: 10 }, (_, i) => (
              <span key={i} className="ruled" />
            ))}
          </div>
          <div className="sheet record-side">
            {Array.from({ length: 12 }, (_, i) => (
              <span key={i} className="ruled" />
            ))}
          </div>
        </div>
      </div>
    );
  }
  if (withheld) return <Withheld finding={finding} />;

  const facts = findingFacts(finding);
  const standing = findingStanding(finding);
  const tag = getFindingDisplayTag(finding);
  const hasNotice = hasReviewNotice(finding);
  // Nothing is left to explain or to ask about once a record is cleared or a finding is withdrawn.
  const isClosed = standing === 'cleared' || tag.id === 'retracted';
  const [project, ...about] = findingContext(finding);
  const slug = finding.mission_slug;
  const explanations = finding.benign_explanations ?? [];
  const entity = (finding.entity_name || '').replace(/\|\|/g, ', ').trim();
  return (
    <article className="finding">
      {finding.is_demo_sample && (
        <p className="wrap sample-note">
          <strong>Sample data.</strong> This is a demonstration record, not a real finding.
        </p>
      )}
      {hasNotice && <Corrections finding={finding} />}
      <div className="file is-page">
        <div className="note-side">
          <div className="note-inner">
            <p className="file-context meta">
              {slug && project ? (
                <span className="nowrap">
                  <Link to={`/projects/${encodeURIComponent(slug)}`}>{project}</Link>
                </span>
              ) : (
                <span>{project}</span>
              )}
              {about.filter(Boolean).map((fact) => (
                <span key={fact}> {fact}</span>
              ))}
            </p>
            {standing === 'cleared' ? (
              <FigureLine figure={{ value: 'No issue', label: 'found in this record', numeric: false }} />
            ) : (
              facts.figure && <FigureLine figure={facts.figure} struck={standing === 'stopped'} />
            )}
            <h1 className="file-headline">{headline}</h1>
            <p className="file-brief">{findingBrief(finding)}</p>
            <WorkingTable rows={facts.working} />
            {entity && (
              <p className="file-entity">
                <span className="quiet">Record of</span> {entity}
              </p>
            )}
            <div className="file-standing" data-standing={standing}>
              <p>
                <strong>{tag.label}.</strong> {standingSentence(finding)}
              </p>
              {standing !== 'cleared' && <CheckNames finding={finding} animate={animate} />}
              <div className="file-actions">
                <span id="useful-label">Was this useful?</span>
                <VoteButtons findingId={finding.id} upvotes={finding.upvotes} downvotes={finding.downvotes} />
                <ShareButton headline={headline ?? ''} id={id} />
              </div>
            </div>
          </div>
        </div>
        <RecordSide finding={finding} isComplete={isComplete} />
      </div>

      {error && !isComplete && (
        <div className="wrap">
          <div className="notice is-alert" role="alert">
            <span>The checks and the letter did not load. {error}</span>
            <button type="button" className="btn-text" onClick={retry}>
              Try again
            </button>
          </div>
        </div>
      )}

      <div className="wrap band finding-more">
        {!isClosed && (
          <section aria-labelledby="explain-title">
            <h2 id="explain-title">What could explain it</h2>
            <p>A gap in the records is a reason to ask. It does not show that anyone did anything wrong.</p>
            <ul className="explanations">
              {(explanations.length > 0
                ? explanations
                : ['An exception or a waiver allowed by law may be on the official file.']
              ).map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ul>
            {finding.editorial_interpretation && (
              <p className="editor-note">
                <strong>Editor’s note.</strong> {finding.editorial_interpretation}
              </p>
            )}
          </section>
        )}
        <CheckedBy finding={finding} isComplete={isComplete} />
      </div>

      {!isClosed && <RtiLetter finding={finding} hasNotice={hasNotice} />}

      <div className="wrap band">
        <RecordedValues finding={finding} />
        <NextFinding id={id} />
      </div>
    </article>
  );
}

