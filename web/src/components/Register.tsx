import type { ReactNode } from 'react';
import {
  findingFacts,
  findingHeadline,
  findingPlace,
  findingYears,
  isWithheld,
  type KeyFigure,
} from '../lib/findingFacts';
import { projectName } from '../lib/projects';
import { Link } from '../router';
import type { FindingItem } from '../types';
import { plural } from '../utils';
import { CheckRow, findingStanding } from './Checks';
import { MetaLine } from './MetaLine';

const CLEARED_FIGURE: KeyFigure = { value: 'No issue', label: 'found in this record', numeric: false };

function RegisterFigure({ figure, struck }: { figure: KeyFigure | null; struck: boolean }) {
  if (!figure) return <p className="reg-figure is-blank" aria-hidden="true" />;
  const size = !figure.numeric ? 'is-word' : figure.value.length > 9 ? 'is-long' : '';
  return (
    <p className={`reg-figure ${size}`.trim()}>
      {struck ? <s>{figure.value}</s> : <strong>{figure.value}</strong>}
      {figure.label && <span> {figure.label}</span>}
    </p>
  );
}

interface RegisterRowProps {
  finding: FindingItem;
  /** Leave the project name out on a project's own page. */
  hideProject?: boolean;
  isActive?: boolean;
  onPreview?: (finding: FindingItem) => void;
  headingLevel?: 'h2' | 'h3';
}

export function RegisterRow({
  finding,
  hideProject = false,
  isActive = false,
  onPreview,
  headingLevel: Heading = 'h3',
}: RegisterRowProps) {
  const withheld = isWithheld(finding);
  const standing = findingStanding(finding);
  const facts = findingFacts(finding);
  const figure = standing === 'cleared' ? CLEARED_FIGURE : facts.figure;
  const place = withheld ? '' : findingPlace(finding);
  const entity = withheld ? '' : (finding.entity_name || '').trim();
  const meta: Array<string | undefined> = [
    // Many entity names already carry the place ("Assam PWD"), so do not print it twice.
    entity,
    place && !entity.toLowerCase().includes(place.toLowerCase()) ? place : '',
    withheld ? '' : findingYears(finding),
    hideProject ? '' : projectName({ slug: finding.mission_slug, title: finding.mission_title }),
    finding.is_demo_sample ? 'Sample data, not a real finding' : '',
  ];
  const score = finding.vote_score ?? 0;
  return (
    <li
      className="reg-row"
      data-standing={standing}
      data-active={isActive || undefined}
      onMouseEnter={onPreview ? () => onPreview(finding) : undefined}
      onFocus={onPreview ? () => onPreview(finding) : undefined}
    >
      <RegisterFigure figure={figure} struck={standing === 'stopped' && figure !== null} />
      <div className="reg-body">
        <Heading className="reg-title">
          <Link to={`/findings/${encodeURIComponent(String(finding.id))}`}>
            {withheld ? 'Details withheld during a privacy or legal check' : findingHeadline(finding)}
          </Link>
        </Heading>
        <MetaLine className="reg-meta" items={meta} />
      </div>
      <div className="reg-status">
        <CheckRow finding={finding} />
        {score !== 0 && (
          <span className="reg-votes">
            {score > 0 ? '+' : '−'}
            {plural(Math.abs(score), 'vote')}
          </span>
        )}
      </div>
    </li>
  );
}

interface RegisterProps {
  findings: FindingItem[] | null;
  label: string;
  hideProject?: boolean;
  activeId?: string | null;
  onPreview?: (finding: FindingItem) => void;
  /** Rows of ruled lines to show while the first answer is on its way. */
  placeholderRows?: number;
  /** The rows are about to be replaced by a newer answer. */
  isStale?: boolean;
  headingLevel?: 'h2' | 'h3';
  empty?: ReactNode;
}

/** A list of findings set like a register: figures in the margin, entries beside them. */
export function Register({
  findings,
  label,
  hideProject,
  activeId,
  onPreview,
  placeholderRows = 8,
  isStale = false,
  headingLevel,
  empty,
}: RegisterProps) {
  if (!findings) {
    return (
      <div className="reg is-loading" role="status" aria-label={`Loading ${label.toLowerCase()}`}>
        {Array.from({ length: placeholderRows }, (_, i) => (
          <div key={i} className="reg-row" aria-hidden="true">
            <span className="reg-figure is-blank" />
            <span className="reg-body">
              <span className="ruled" />
              <span className="ruled" />
            </span>
          </div>
        ))}
      </div>
    );
  }
  if (findings.length === 0) return <>{empty ?? null}</>;
  return (
    <ol className={isStale ? 'reg is-stale' : 'reg'} aria-label={label} aria-busy={isStale || undefined}>
      {findings.map((finding) => (
        <RegisterRow
          key={String(finding.id)}
          finding={finding}
          hideProject={hideProject}
          isActive={activeId != null && String(finding.id) === activeId}
          onPreview={onPreview}
          headingLevel={headingLevel}
        />
      ))}
    </ol>
  );
}
