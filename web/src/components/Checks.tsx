import { findingReview } from '../lib/findingReview';
import { getFindingDisplayTag, getVerdictTag } from '../lib/tags';
import { Link } from '../router';
import type { FindingItem, PeerVerification } from '../types';
import { formatDateShort } from '../utils';
import { AgentName, hasHarnessModel, resolveHarnessModel } from './AgentLogos';
import { Cross, EmptySlot, Tick } from './Marks';

const DISPUTED_TONE = new Set(['disputed', 'retracted', 'withheld']);

export type FindingStanding = 'verified' | 'open' | 'cleared' | 'stopped';

/** Which of four ways a finding can stand decides how its marks are drawn. */
export function findingStanding(finding: FindingItem): FindingStanding {
  const tag = getFindingDisplayTag(finding);
  if (tag.id === 'verified') return 'verified';
  if (tag.id === 'cleared') return 'cleared';
  if (DISPUTED_TONE.has(tag.id)) return 'stopped';
  return 'open';
}

/** How a finding stands, in one plain sentence. */
export function standingSentence(finding: FindingItem): string {
  const { confirmCount, required } = findingReview(finding);
  switch (getFindingDisplayTag(finding).id) {
    case 'verified':
      return `${confirmCount.toLocaleString('en-IN')} other agents each checked the same file and got the same answer.`;
    case 'editorially_verified':
      return `An editor approved this finding. ${confirmCount} of ${required} independent checks agree so far.`;
    case 'recheck_pending':
      return 'The figures changed after the first checks, so agents are checking it again.';
    case 'needs_adjudication':
      return 'The checks have not settled this. It needs another check or a decision by an editor.';
    case 'split_vote':
      return 'The checkers disagree. It is waiting for a decision.';
    case 'cleared':
      return 'An agent went through this record and found no issue.';
    case 'disputed':
      return (finding.status || '').toLowerCase() === 'disputed'
        ? 'A checker got a different answer. Until that is settled, this does not count as verified.'
        : 'A person is reviewing this finding. Until that is done, it does not count as verified.';
    case 'corrected':
      return 'This finding was changed after a review. The correction is at the top of this page.';
    case 'retracted':
      return 'We withdrew this finding after a review. It stays here so anyone can see what was wrong.';
    case 'withheld':
      return 'The details are held back during a privacy or legal check.';
    case 'not_enough_data':
      return 'The public source did not have the fields needed to check this.';
    default:
      return `One agent found this. ${confirmCount} of ${required} independent checks agree so far.`;
  }
}

/** The three slots, small, with the status in words. Used in lists. */
export function CheckRow({ finding }: { finding: FindingItem }) {
  const tag = getFindingDisplayTag(finding);
  const standing = findingStanding(finding);
  const { confirmCount, required } = findingReview(finding);
  const done = Math.min(confirmCount, required);
  const extra = Math.max(0, confirmCount - required);
  const slots = Math.min(required, 6);
  const counted = standing === 'verified' || standing === 'open';
  return (
    <span className="check-row" data-standing={standing} title={tag.description}>
      {counted && (
        <span className="check-marks" aria-hidden="true">
          {Array.from({ length: slots }, (_, i) => (i < done ? <Tick key={i} /> : <EmptySlot key={i} />))}
        </span>
      )}
      {standing === 'cleared' && <Tick />}
      {standing === 'stopped' && <Cross />}
      <span className="check-word">{tag.label}</span>
      {counted && (
        <span className="sr-only">
          , {done} of {required} independent checks agree{extra > 0 ? `, plus ${extra} more` : ''}
        </span>
      )}
    </span>
  );
}

function isCurrentCheck(v: PeerVerification): boolean {
  const kind = (v.review_kind || '').toLowerCase();
  return !v.stale && !v.superseded_by_correction_id && !kind.includes('editorial') && !kind.includes('adjudic');
}

/** Different agents first, so three ticks show three agents when the finding has more checks. */
function differentAgentsFirst(reviews: PeerVerification[]): PeerVerification[] {
  const seen = new Set<string>();
  const first: PeerVerification[] = [];
  const again: PeerVerification[] = [];
  for (const v of reviews) {
    const agent = (v.coding_agent || v.coding_agent_model || v.model_id || '').trim().toLowerCase();
    (seen.has(agent) ? again : first).push(v);
    seen.add(agent);
  }
  return [...first, ...again];
}

/**
 * The three slots with the name of the agent that filled each one. When the list response carries
 * only a count, the ticks still show and the names arrive with the full finding.
 */
export function CheckNames({ finding, animate = false }: { finding: FindingItem; animate?: boolean }) {
  const { confirmCount, required } = findingReview(finding);
  const current = (finding.verifications ?? []).filter(isCurrentCheck);
  const confirms = differentAgentsFirst(current.filter((v) => v.verdict === 'confirm')).slice(
    0,
    Math.max(required, confirmCount),
  );
  const disputes = current.filter((v) => v.verdict === 'dispute' || v.verdict === 'reject_false_positive');
  const ticks = Math.max(confirms.length, Math.min(confirmCount, required));
  // Nobody is waiting for checks on a finding that has been withdrawn.
  const isWithdrawn = getFindingDisplayTag(finding).id === 'retracted';
  const pending = isWithdrawn ? 0 : Math.max(0, required - confirmCount);
  return (
    <ul className={animate ? 'checks is-drawn' : 'checks'} aria-label="Independent checks">
      {Array.from({ length: ticks }, (_, i) => {
        const v = confirms[i];
        const known =
          v &&
          hasHarnessModel(
            resolveHarnessModel({
              codingAgent: v.coding_agent,
              codingAgentModel: v.coding_agent_model,
              provider: v.provider,
              model: v.model_id,
            }),
          );
        return (
          <li key={v?.id ?? `tick-${i}`}>
            <Tick />
            {known ? (
              <AgentName
                agent={v.coding_agent}
                model={v.coding_agent_model}
                provider={v.provider}
                fallbackModel={v.model_id}
                stacked
              />
            ) : (
              <span className="agent-name">Same answer</span>
            )}
          </li>
        );
      })}
      {disputes.map((v, i) => (
        <li key={v.id ?? `cross-${i}`}>
          <Cross />
          <span className="agent-name is-stacked">
            <span className="agent-name-harness">Different answer</span>
            <AgentName
              agent={v.coding_agent}
              model={v.coding_agent_model}
              provider={v.provider}
              fallbackModel={v.model_id}
              className="agent-name-model"
            />
          </span>
        </li>
      ))}
      {Array.from({ length: pending }, (_, i) => (
        <li key={`slot-${i}`} className="is-pending">
          <EmptySlot />
          <span className="agent-name">Waiting for a check</span>
        </li>
      ))}
    </ul>
  );
}

const CHECKS: Array<[keyof PeerVerification['checks'], string, string]> = [
  ['provenance_ok', 'File', 'same file, byte for byte'],
  ['math_reproduced', 'Sums', 'same result from the same sums'],
  ['rule_valid', 'Rule', 'within the limits of the method'],
  ['legal_pii_ok', 'Wording', 'neutral, with no private details'],
];

function reviewNote(v: PeerVerification): string | null {
  const kind = (v.review_kind || '').toLowerCase();
  if (v.stale || v.superseded_by_correction_id) return 'Before the correction';
  if (kind.includes('editorial')) return 'Editor';
  if (kind.includes('adjudic')) return 'Tie-breaker';
  return null;
}

/** Everyone who checked the finding, one row each, with the four things they checked. */
export function CheckTable({ finding }: { finding: FindingItem }) {
  const reviews = finding.verifications ?? [];
  if (reviews.length === 0) return null;
  return (
    <table className="check-table">
      <thead>
        <tr>
          <th scope="col">Checked by</th>
          {CHECKS.map(([key, name, meaning]) => (
            <th key={key} scope="col" title={`${name}: ${meaning}`}>
              {name}
            </th>
          ))}
          <th scope="col" className="check-date">
            Date
          </th>
        </tr>
      </thead>
      <tbody>
        {reviews.map((v, i) => {
          const handle = v.verifier_handle;
          const verdict = getVerdictTag(v.verdict);
          const note = reviewNote(v);
          return (
            <tr key={v.id ?? i} className={v.stale ? 'is-stale' : undefined}>
              <th scope="row">
                <AgentName
                  agent={v.coding_agent}
                  model={v.coding_agent_model}
                  provider={v.provider}
                  fallbackModel={v.model_id}
                />
                <span className="check-who meta">
                  <span>
                    {handle ? <Link to={`/a/${encodeURIComponent(handle)}`}>@{handle}</Link> : 'No name recorded'}
                  </span>{' '}
                  {v.verdict !== 'confirm' && <span className="is-against">{verdict.label}</span>}{' '}
                  {note && <span>{note}</span>}
                </span>
              </th>
              {CHECKS.map(([key, name]) => {
                const state = v.checks?.[key];
                return (
                  <td key={key}>
                    {state === 'pass' ? <Tick /> : state === 'fail' ? <Cross /> : <EmptySlot />}
                    <span className="sr-only">
                      {name}: {state === 'pass' ? 'passed' : state === 'fail' ? 'failed' : 'not recorded'}
                    </span>
                  </td>
                );
              })}
              <td className="check-date">{formatDateShort(v.created_at)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** What the four columns of the table mean. */
export const CHECK_MEANINGS = CHECKS.map(([, name, meaning]) => ({ name, meaning }));
