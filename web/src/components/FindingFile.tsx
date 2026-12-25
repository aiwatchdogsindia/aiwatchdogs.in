import type { ReactNode } from 'react';
import {
  citationLink,
  citationRole,
  citationTitle,
  mayNamePeople,
  recordEntries,
  recordView,
  type RecordView,
} from '../lib/citations';
import {
  findingFacts,
  findingHeadline,
  findingPlace,
  findingYears,
  markExcerpt,
  type ExcerptPart,
  type FindingMarks,
  type KeyFigure,
  type WorkingRow,
} from '../lib/findingFacts';
import { projectName } from '../lib/projects';
import { Link } from '../router';
import type { Citation, FindingItem } from '../types';
import { CheckNames } from './Checks';
import { Tick } from './Marks';
import { MetaLine } from './MetaLine';

export function FigureLine({ figure, struck = false }: { figure: KeyFigure; struck?: boolean }) {
  const size = !figure.numeric ? 'is-word' : figure.value.length > 8 ? 'is-long' : '';
  return (
    <p className={`figure-line ${size}`.trim()}>
      {struck ? <s className="figure-value">{figure.value}</s> : <span className="figure-value">{figure.value}</span>}
      {figure.label && <span className="figure-label"> {figure.label}</span>}
    </p>
  );
}

/** The sum behind the figure, laid out the way you would check it on paper. */
export function WorkingTable({ rows }: { rows: WorkingRow[] }) {
  if (rows.length === 0) return null;
  return (
    <div className="working" role="group" aria-label="How the figure is worked out">
      <dl>
        {rows.map((row) => (
          <div key={row.label} className={row.total ? 'is-total' : row.long ? 'is-long' : undefined}>
            <dt>{row.label}</dt>
            <dd>{row.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

const WINDOW = 130;

/** Long excerpts are cut around the marked figures when there is little room. */
function trimmed(parts: ExcerptPart[]): ExcerptPart[] {
  const total = parts.reduce((n, p) => n + p.text.length, 0);
  if (total <= 330) return parts;
  return parts.map((part, i) => {
    if (part.marked || part.text.length <= WINDOW) return part;
    const isFirst = i === 0;
    const isLast = i === parts.length - 1;
    if (isFirst && !isLast) {
      const tail = part.text.slice(-WINDOW);
      return { ...part, text: `… ${tail.slice(tail.indexOf(' ') + 1)}` };
    }
    const room = isFirst ? 300 : WINDOW;
    const head = part.text.slice(0, room);
    const cut = `${head.slice(0, Math.max(head.lastIndexOf(' '), 1))} …`;
    if (isLast) return { ...part, text: cut };
    const tail = part.text.slice(-WINDOW);
    return part.text.length > WINDOW * 2
      ? { ...part, text: `${cut} ${tail.slice(tail.indexOf(' ') + 1)}` }
      : part;
  });
}

function Quote({ text, marks, compact }: { text: string; marks: FindingMarks; compact: boolean }) {
  const all = markExcerpt(text, marks);
  const parts = compact ? trimmed(all) : all;
  return (
    <blockquote className="quote">
      <p>
        {parts.map((part, i) =>
          part.marked ? (
            <mark key={i}>
              {part.text}
              <Tick />
            </mark>
          ) : (
            <span key={i}>{part.text}</span>
          ),
        )}
      </p>
    </blockquote>
  );
}

/** What one citation holds: words copied from the document, values read from it, or our note. */
function RecordBody({
  view,
  marks,
  mayName,
  compact,
}: {
  view: RecordView;
  marks: FindingMarks;
  mayName: boolean;
  compact: boolean;
}) {
  if (view.kind === 'none') return null;
  if (view.kind === 'remark') {
    return (
      <p className="slip">
        <span className="sr-only">Our note: </span>
        {view.text}
      </p>
    );
  }
  if (view.kind === 'fields') {
    const isPlain = view.fields.every((f) => !f.label);
    return (
      <div className="fields">
        <p className="fields-caption">{view.caption}</p>
        <dl className={isPlain ? 'fields-list is-plain' : 'fields-list'}>
          {(compact ? view.fields.slice(0, 7) : view.fields).map((f, i) => (
            <div key={`${f.label}-${i}`}>
              <dt className={f.label ? undefined : 'sr-only'}>{f.label || `Number ${i + 1}`}</dt>
              <dd>{f.value}</dd>
            </div>
          ))}
        </dl>
      </div>
    );
  }
  if (!mayName) return <Quote text={view.text} marks={marks} compact={compact} />;
  if (compact) {
    return (
      <p className="entry-withheld">
        The copied text may name people who are not officials. It is on the finding’s own page.
      </p>
    );
  }
  return (
    <details className="entry-fold">
      <summary>Read the copied text</summary>
      <p className="quiet">It may name people who are not officials.</p>
      <Quote text={view.text} marks={marks} compact={false} />
    </details>
  );
}

interface RecordEntryProps {
  /** Everything cited from one page of one document. */
  cits: Citation[];
  finding: FindingItem;
  marks: FindingMarks;
  compact?: boolean;
  withNames?: boolean;
  children?: ReactNode;
}

/** One document the finding rests on: its name, a link to the page, and what we copied from it. */
export function RecordEntry({ cits, finding, marks, compact = false, withNames = false, children }: RecordEntryProps) {
  const [first] = cits;
  const role = citationRole(first);
  const link = citationLink(first, finding);
  const mayName = mayNamePeople(finding);
  const shown = compact ? cits.slice(0, 2) : cits;
  return (
    <figure className="entry">
      <figcaption className="entry-head">
        <span className="entry-name">
          {role && <span className="entry-role">{role}</span>}
          <span className="entry-title">{citationTitle(first, finding)}</span>
        </span>
        {link && (
          <a className="entry-link" href={link.href} target="_blank" rel="noopener noreferrer">
            {link.label}
            <span className="sr-only"> on {link.host}, opens in a new tab</span>
          </a>
        )}
      </figcaption>
      {shown.map((cit, i) => (
        <RecordBody
          key={i}
          view={recordView(cit, finding, { withNames })}
          marks={marks}
          mayName={mayName}
          compact={compact}
        />
      ))}
      {children}
    </figure>
  );
}

/** "Union Budget · Union government · 2019-20" */
export function findingContext(finding: FindingItem): string[] {
  return [
    projectName({ slug: finding.mission_slug, title: finding.mission_title }),
    findingPlace(finding),
    findingYears(finding),
  ];
}

function RuledFile() {
  return (
    <div className="file is-loading" aria-hidden="true">
      <div className="note-side">
        {Array.from({ length: 9 }, (_, i) => (
          <span key={i} className="ruled" />
        ))}
      </div>
      <div className="sheet record-side">
        {Array.from({ length: 9 }, (_, i) => (
          <span key={i} className="ruled" />
        ))}
      </div>
    </div>
  );
}

/**
 * One finding as an open file. The green note says what our agents worked out, the white sheet
 * shows what the government printed.
 */
export function FindingFile({
  finding,
  animate = false,
  foot,
}: {
  finding: FindingItem | null;
  animate?: boolean;
  foot?: ReactNode;
}) {
  if (!finding) return <RuledFile />;
  const facts = findingFacts(finding);
  const records = recordEntries(finding).slice(0, 2);
  return (
    <article className={animate ? 'file is-drawn' : 'file'}>
      <div className="note-side">
        <MetaLine className="file-context" items={findingContext(finding)} />
        {facts.figure && <FigureLine figure={facts.figure} />}
        <h2 className="file-headline">
          <Link to={`/findings/${encodeURIComponent(String(finding.id))}`}>{findingHeadline(finding)}</Link>
        </h2>
        <WorkingTable rows={facts.working.slice(0, 5)} />
        <CheckNames finding={finding} animate={animate} />
      </div>
      <div className="sheet record-side">
        {records.map((cits, i) => (
          <RecordEntry key={i} cits={cits} finding={finding} marks={facts.marks} compact />
        ))}
        {foot && <div className="file-foot">{foot}</div>}
      </div>
    </article>
  );
}
