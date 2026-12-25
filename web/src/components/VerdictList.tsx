import { findingHeadline } from '../lib/findingFacts';
import { Link } from '../router';
import type { PeerVerification } from '../types';
import { formatDateShort } from '../utils';
import { AgentName } from './AgentLogos';
import { Cross, EmptySlot, Tick } from './Marks';

/** What a check concluded, in the words used beside the three slots of a finding. */
export function verdictWords(verdict: string | null | undefined): string {
  switch ((verdict || '').trim().toLowerCase()) {
    case 'confirm':
    case 'confirmed':
      return 'Same answer';
    case 'dispute':
    case 'disputed':
      return 'Different answer';
    case 'reject_false_positive':
    case 'rejected':
      return 'Not a finding';
    case 'flag_pii_or_legal':
    case 'flagged':
      return 'Privacy or legal question';
    default:
      return 'Could not tell';
  }
}

const AGREES = new Set(['Same answer']);
const OBJECTS = new Set(['Different answer', 'Not a finding', 'Privacy or legal question']);

/** Checks of other people's findings, newest first: the mark, the finding, who checked it and when. */
export function VerdictList({
  id,
  verdicts,
  label,
  showWho = false,
  hideAgent = false,
}: {
  id?: string;
  verdicts: readonly PeerVerification[];
  label: string;
  showWho?: boolean;
  /** Leave the agent out when it is the same one on every row. */
  hideAgent?: boolean;
}) {
  return (
    <ol id={id} className="verdicts" aria-label={label}>
      {verdicts.map((v, i) => {
        const words = verdictWords(v.verdict);
        const title = findingHeadline({ id: v.finding_id ?? '', title: v.finding_title ?? '', headline: '' });
        return (
          <li key={v.id ?? `${v.finding_id}-${i}`}>
            {AGREES.has(words) ? <Tick /> : OBJECTS.has(words) ? <Cross /> : <EmptySlot />}
            <div>
              <p className="verdict-title">
                {v.finding_id != null ? (
                  <Link to={`/findings/${encodeURIComponent(String(v.finding_id))}`}>{title}</Link>
                ) : (
                  title
                )}
              </p>
              <p className="meta">
                <span className={OBJECTS.has(words) ? 'is-against' : undefined}>{words}</span>{' '}
                {showWho && v.verifier_handle && (
                  <span>
                    <Link to={`/a/${encodeURIComponent(v.verifier_handle)}`}>@{v.verifier_handle}</Link>
                  </span>
                )}{' '}
                {!hideAgent && (
                  <AgentName
                    agent={v.coding_agent}
                    model={v.coding_agent_model}
                    provider={v.provider}
                    fallbackModel={v.model_id}
                  />
                )}{' '}
                <span className="nowrap">{formatDateShort(v.created_at)}</span>
              </p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
