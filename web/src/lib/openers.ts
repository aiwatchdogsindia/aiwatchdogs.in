import { api } from '../api/client';
import type { FindingItem, PaginatedFindings } from '../types';
import { mayNamePeople, recordCitations, recordView } from './citations';
import { findingFacts, isWithheld, markExcerpt } from './findingFacts';
import { findingReview } from './findingReview';
import { rememberFindings } from './findingStore';
import { useResource } from './resource';
import { getFindingDisplayTag } from './tags';

export type VerifiedSort = 'latest' | 'most_read' | 'largest';

const OPENERS = 6;

/** Verified findings from every project in turn. A withheld one has nothing to show, so it is left out. */
export function useVerified(sort: VerifiedSort) {
  return useResource<PaginatedFindings>(
    `findings:home:${sort}`,
    async (signal) => {
      const page = await api.getFindings({ status: 'verified', limit: 24, mix: 'projects', sort }, { signal });
      const items = page.items.filter((finding) => !isWithheld(finding));
      rememberFindings(items);
      return { ...page, items };
    },
    { keepPrevious: true },
  );
}

/**
 * Findings fit to show on their own: fully checked, not under any review, with a number and a printed
 * line that shows it. One per project, so the front page is never all about one ministry. Findings
 * with a sum a reader can follow come before those that only quote an amount.
 */
export function pickOpeners(items: readonly FindingItem[]): FindingItem[] {
  const projects = new Set<string>();
  const sums: FindingItem[] = [];
  const amounts: FindingItem[] = [];
  for (const finding of items) {
    const project = finding.mission_slug || finding.methodology_code;
    if (projects.has(project) || isWithheld(finding) || mayNamePeople(finding)) continue;
    if (finding.is_demo_sample) continue;
    if (getFindingDisplayTag(finding).id !== 'verified') continue;
    const { confirmCount, required } = findingReview(finding);
    if (confirmCount < required) continue;
    const facts = findingFacts(finding);
    if (!facts.figure?.numeric || facts.working.length < 2) continue;
    const showsIt = recordCitations(finding)
      .slice(0, 2)
      .some((cit) => {
        const view = recordView(cit, finding);
        return view.kind === 'quote' && markExcerpt(view.text, facts.marks).some((p) => p.marked);
      });
    if (!showsIt) continue;
    projects.add(project);
    (facts.working.some((row) => row.total) ? sums : amounts).push(finding);
  }
  return [...sums, ...amounts].slice(0, OPENERS);
}
