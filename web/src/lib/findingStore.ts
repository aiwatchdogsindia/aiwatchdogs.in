import { api } from '../api/client';
import type { FindingItem } from '../types';
import { useResource, type Resource } from './resource';

/**
 * Lists already carry most of a finding. Remembering them means a finding opens at once, with the
 * names of the checkers and the RTI draft filled in when the full record arrives.
 */
const LIMIT = 400;
const listed = new Map<string, FindingItem>();

export function rememberFindings(items: readonly FindingItem[]): void {
  for (const item of items) {
    const id = String(item.id);
    listed.delete(id);
    listed.set(id, item);
  }
  while (listed.size > LIMIT) {
    const oldest = listed.keys().next().value;
    if (oldest === undefined) break;
    listed.delete(oldest);
  }
}

export interface FindingResource extends Resource<FindingItem> {
  /** False while only the shorter list version is on screen. */
  isComplete: boolean;
}

export function useFinding(id: string | null): FindingResource {
  const full = useResource<FindingItem>(
    id ? `finding:${id}` : null,
    (signal) => api.getFindingDetail(id as string, { signal }),
    { maxAgeMs: 45_000 },
  );
  if (full.data) return { ...full, isComplete: true };
  return { ...full, data: id ? listed.get(id) ?? null : null, isComplete: false };
}

/** The list a reader came from, so a finding can offer the next one in it. */
export interface Trail {
  ids: string[];
  /** Address of the list, with its filters. */
  href: string;
  /** What the list is: "Verified findings". */
  label: string;
}

let trail: Trail | null = null;

export function rememberTrail(next: Trail): void {
  trail = next;
}

export function trailFor(id: string): { trail: Trail; previous: string | null; next: string | null } | null {
  if (!trail) return null;
  const at = trail.ids.indexOf(id);
  if (at < 0) return null;
  return { trail, previous: trail.ids[at - 1] ?? null, next: trail.ids[at + 1] ?? null };
}

export function rememberedFinding(id: string | null): FindingItem | null {
  return id ? listed.get(id) ?? null : null;
}
