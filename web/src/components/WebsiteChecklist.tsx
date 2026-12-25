import { useMemo, useState } from 'react';
import { api } from '../api/client';
import { oneDecimal } from '../lib/findingFacts';
import { useResource } from '../lib/resource';
import type { VisualWebsiteMatrixItem } from '../types';
import { safeExternalUrl } from '../utils';

const SECTIONS: Record<string, string> = {
  quality: 'Quality',
  lifecycle: 'Keeping the site up to date',
  accessibility: 'Use by people with disabilities',
  security: 'Security',
  rti_act: 'What the RTI Act says must be published',
  dopt_rti: 'Union government orders on the RTI Act',
  statutory_rights_governance: 'Disability rights, languages, the emblem and grievances',
  statutory_security_data: 'Data protection and open data',
};

/** Points in the order the rulebooks give them, under one heading per section. */
export function checklistSections(items: readonly VisualWebsiteMatrixItem[]): Array<[string, VisualWebsiteMatrixItem[]]> {
  const groups = new Map<string, VisualWebsiteMatrixItem[]>();
  for (const item of items) {
    const name = SECTIONS[item.section_id] ?? item.section_name ?? 'Other';
    groups.set(name, [...(groups.get(name) ?? []), item]);
  }
  return [...groups];
}

function Point({ item }: { item: VisualWebsiteMatrixItem }) {
  const source = safeExternalUrl(item.source_url);
  const rule = item.citation || item.wcag_reference || '';
  return (
    <li>
      {item.requirement_text || item.title}
      <p className="quiet">
        {source ? (
          <a href={source} target="_blank" rel="noopener noreferrer">
            {rule || 'The rule'}
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        ) : (
          rule
        )}
        {typeof item.observed_pct === 'number'
          ? `. Seen on ${oneDecimal(item.observed_pct)}% of the websites read.`
          : '. Needs a person or an agent to judge.'}
      </p>
    </li>
  );
}

/** The rulebook behind the website project, loaded only when someone opens it. */
export function WebsiteChecklist({ slug, total }: { slug: string; total: number }) {
  const [wasOpened, setWasOpened] = useState(false);
  const { data, error, retry } = useResource(
    wasOpened ? `checklist:${slug}` : null,
    (signal) => api.getWebsiteMatrix(slug, { signal }),
    { maxAgeMs: 30 * 60_000 },
  );
  const sections = useMemo(() => checklistSections(data?.matrix ?? []), [data]);
  return (
    <details
      className="plain-details checklist"
      onToggle={(e) => {
        if (e.currentTarget.open) setWasOpened(true);
      }}
    >
      <summary>{total > 0 ? `All ${total.toLocaleString('en-IN')} points on the checklist` : 'The whole checklist'}</summary>
      {error && (
        <p role="alert">
          The checklist did not load. {error}{' '}
          <button type="button" className="btn-text" onClick={retry}>
            Try again
          </button>
        </p>
      )}
      {wasOpened && !data && !error && <p role="status">Loading the checklist</p>}
      {sections.map(([name, items]) => (
        <details key={name}>
          <summary>
            {name} ({items.length.toLocaleString('en-IN')})
          </summary>
          <ul className="points">
            {items.map((item) => (
              <Point key={item.id} item={item} />
            ))}
          </ul>
        </details>
      ))}
    </details>
  );
}
