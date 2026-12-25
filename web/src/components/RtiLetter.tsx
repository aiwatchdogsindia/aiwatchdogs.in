import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { api } from '../api/client';
import { isRtiHeld, rtiHoldKind } from '../lib/findingReview';
import {
  MAX_AUTHORITY_LENGTH,
  MAX_RTI_WORDS,
  defaultAuthority,
  filingGuide,
  hasLetter,
  letterAsFile,
  letterToCopy,
} from '../lib/rti';
import type { FindingItem, RtiDraft } from '../types';
import { copyToClipboard, downloadTextFile } from '../utils';
import { useToast } from './Toast';

const HOLD_WORDS = {
  editorial:
    'This finding is on hold while a person reviews it. The letter cannot be written, copied or downloaded until the review is done.',
  disputed:
    'A checker disagreed with this finding. The letter cannot be written, copied or downloaded until that is settled.',
} as const;

function portalName(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/**
 * A draft Right to Information letter for the office behind a finding. It is written by our
 * system, so it stays on green. We never file it: a citizen reads it, changes it and sends it.
 */
export function RtiLetter({ finding, hasNotice }: { finding: FindingItem; hasNotice: boolean }) {
  const toast = useToast();
  const [draft, setDraft] = useState<RtiDraft | null>(finding.rti_draft ?? null);
  const [suggested, setSuggested] = useState(() => defaultAuthority(finding, finding.rti_draft));
  const [authority, setAuthority] = useState(suggested);
  const [writing, setWriting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const letterText = useRef<HTMLDivElement>(null);
  const copiedTimer = useRef(0);

  useEffect(
    () => () => {
      request.current?.abort();
      window.clearTimeout(copiedTimer.current);
    },
    [],
  );

  // The list version of a finding has no letter. Take it over when the full record arrives,
  // unless the reader has already asked for one of their own.
  const incoming = finding.rti_draft ?? null;
  useEffect(() => {
    if (!incoming) return;
    setDraft((current) => current ?? incoming);
    const next = defaultAuthority(finding, incoming);
    setSuggested(next);
    setAuthority((current) => (current.trim() ? current : next));
    // Only a new draft should run this, not every refresh of the finding.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incoming]);

  const hold = rtiHoldKind(finding, draft);
  const written = hasLetter(draft);
  const isEdited = authority.trim().length > 0 && authority.trim() !== suggested.trim();

  const write = async () => {
    if (hold) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setWriting(true);
    setError(null);
    try {
      const next = await api.generateRtiDraft(
        finding.id,
        isEdited ? authority.trim() : undefined,
        isEdited ? { preview: true, signal: controller.signal } : { signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      flushSync(() => {
        setDraft(next);
        setWriting(false);
        if (!isEdited && !isRtiHeld(finding, next) && next.public_authority) {
          const name = next.public_authority.slice(0, MAX_AUTHORITY_LENGTH);
          setSuggested(name);
          setAuthority(name);
        }
      });
      if (isRtiHeld(finding, next)) return;
      // The button that asked for the letter goes away. Move on to the letter itself.
      letterText.current?.focus();
      toast(`Letter written: ${next.word_count} words`);
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(err instanceof Error ? err.message : 'The hub did not answer.');
    } finally {
      if (!controller.signal.aborted) setWriting(false);
    }
  };

  const copy = async () => {
    if (hold || !hasLetter(draft)) return;
    if (!(await copyToClipboard(letterToCopy(draft)))) {
      toast('Your browser did not allow copying. Select the text instead.');
      return;
    }
    toast('Letter copied');
    setCopied(true);
    window.clearTimeout(copiedTimer.current);
    copiedTimer.current = window.setTimeout(() => setCopied(false), 2000);
  };

  const download = () => {
    if (hold || !hasLetter(draft)) return;
    downloadTextFile(`rti-letter-${String(finding.id)}.txt`, letterAsFile(draft, finding));
    toast('Letter downloaded');
  };

  const guide = written ? filingGuide(draft, finding) : null;
  const caution = draft?.editorial_warning?.trim();

  return (
    <section className={hold && !written ? 'rti is-held' : 'rti'} id="rti" aria-labelledby="rti-title">
      <div className="rti-guide">
        <h2 id="rti-title">Ask the office for the papers</h2>
        <p>
          Any citizen can ask for these records under the Right to Information Act, 2005.
          {written && ' This is a draft for you to read, change and file yourself. We never file anything.'}
          {!written && !hold && ' We can draft the letter. You read it, change it and file it yourself.'}
        </p>
        {(hold || caution || hasNotice) && (
          <div className="rti-hold" role="status">
            {hold && <p>{HOLD_WORDS[hold]}</p>}
            {caution && <p>{caution}</p>}
            {!hold && !caution && (
              <p>This finding has a correction or an open review. Read it at the top of the page before you file.</p>
            )}
          </div>
        )}
        {!hold && (
          <form
            className="rti-form"
            onSubmit={(e) => {
              e.preventDefault();
              void write();
            }}
          >
            <label className="label" htmlFor="rti-authority">
              Office it is addressed to
            </label>
            <input
              id="rti-authority"
              className="field"
              type="text"
              value={authority}
              maxLength={MAX_AUTHORITY_LENGTH}
              disabled={writing}
              autoComplete="off"
              aria-describedby="rti-authority-hint"
              onChange={(e) => setAuthority(e.target.value)}
            />
            <p id="rti-authority-hint" className="hint">
              Know a better office? Change the name. Only you see that version.
            </p>
            {(!written || isEdited || writing) && (
              <button type="submit" className="btn" disabled={writing}>
                {writing ? 'Writing the letter' : isEdited ? 'Write it to this office' : 'Write the letter'}
              </button>
            )}
            {error && (
              <p className="rti-error" role="alert">
                The letter was not written. {error}
              </p>
            )}
          </form>
        )}
        {!hold && guide && (
          <ol className="rti-steps">
            <li>
              <strong>Where to file.</strong>{' '}
              {guide.portal && (
                <>
                  <a href={guide.portal} target="_blank" rel="noopener noreferrer">
                    {portalName(guide.portal)}
                    <span className="sr-only">, opens in a new tab</span>
                  </a>
                  {guide.kind === 'central'
                    ? `. Choose the office named in the letter and paste the text. The limit is ${MAX_RTI_WORDS} words. `
                    : '. '}
                </>
              )}
              {!guide.portal && `${guide.channel} `}
              {guide.warning}
            </li>
            <li>
              <strong>What it costs.</strong> {guide.fee}
            </li>
            <li>
              <strong>When they must answer.</strong> Within 30 days. If they do not, you can appeal
              under Section 19(1).
            </li>
          </ol>
        )}
      </div>
      {(written || !hold) && (
        <div className="rti-letter">
          {written ? (
            <>
              <div className="rti-bar">
                <p className="quiet">
                  {draft.word_count.toLocaleString('en-IN')} of {MAX_RTI_WORDS} words
                  {draft.is_preview ? ', your own version' : ''}
                </p>
                <button type="button" className="btn is-small" disabled={hold !== null} onClick={() => void copy()}>
                  {copied ? 'Copied' : 'Copy the letter'}
                </button>
                <button type="button" className="btn is-line is-small" disabled={hold !== null} onClick={download}>
                  Download
                </button>
              </div>
              <div className="rti-text" ref={letterText} tabIndex={-1}>
                {draft.body_text}
              </div>
            </>
          ) : (
            <p className="rti-blank">
              No letter has been written for this finding yet. Yours will name the document and the
              records to ask for.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
