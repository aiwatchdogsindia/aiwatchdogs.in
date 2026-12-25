import type { MissionItem } from '../types';
import { getCanonicalOrigin, safeDecodeURIComponent } from '../utils';
import { routeToMarkdownPath } from './webmcp';

const SITE = 'AI Watchdogs India';

export const HOME_TITLE = `${SITE}: public records, checked line by line`;
export const HOME_DESCRIPTION =
  'Volunteers lend AI agents to read Indian government budgets, tenders, court orders and exam notices. A finding is verified only when three different agents get the same answer from the same page.';

/**
 * Match one non-empty path segment after a prefix (`/findings/:id`, `/projects/:slug`, `/a/:handle`)
 * and reject anything longer, so the page router agrees with the hub's.
 */
export function matchSingleSegment(cleanPath: string, prefix: string): string | null {
  if (!cleanPath.startsWith(prefix)) return null;
  const rest = cleanPath.slice(prefix.length);
  if (!rest || rest.includes('/') || rest.includes('\\')) return null;
  const decoded = safeDecodeURIComponent(rest);
  if (!decoded || decoded.includes('/') || decoded.includes('\\')) return null;
  return decoded;
}

export type Route =
  | { name: 'home' }
  | { name: 'findings' }
  | { name: 'finding'; id: string }
  | { name: 'projects' }
  | { name: 'project'; slug: string }
  | { name: 'people' }
  | { name: 'person'; handle: string }
  | { name: 'live' | 'graveyard' | 'releases' | 'changelog' | 'brief' | 'method' }
  | { name: 'ledger' | 'sponsors' | 'back' }
  | { name: 'missing' };

const FIXED: Record<string, Route> = {
  '/': { name: 'home' },
  '/findings': { name: 'findings' },
  '/projects': { name: 'projects' },
  '/missions': { name: 'projects' },
  '/contributors': { name: 'people' },
  '/leaderboard': { name: 'people' },
  '/live': { name: 'live' },
  '/graveyard': { name: 'graveyard' },
  '/releases': { name: 'releases' },
  '/changelog': { name: 'changelog' },
  '/brief': { name: 'brief' },
  '/how-it-works': { name: 'method' },
  '/ledger': { name: 'ledger' },
  '/sponsors': { name: 'sponsors' },
  '/back': { name: 'back' },
};

/** Which page an address opens. Old links of the form `?finding=ID` open that finding. */
export function resolveRoute(cleanPath: string, search = ''): Route {
  const findingParam = new URLSearchParams(search).get('finding');
  if (findingParam) return { name: 'finding', id: findingParam };
  if (Object.hasOwn(FIXED, cleanPath)) return FIXED[cleanPath];
  const id = matchSingleSegment(cleanPath, '/findings/');
  if (id) return { name: 'finding', id };
  const slug =
    matchSingleSegment(cleanPath, '/projects/') ?? matchSingleSegment(cleanPath, '/missions/');
  if (slug) return { name: 'project', slug };
  const handle = matchSingleSegment(cleanPath, '/a/');
  if (handle) return { name: 'person', handle };
  return { name: 'missing' };
}

const PAGE_META: Partial<Record<Route['name'], [title: string, description: string]>> = {
  home: [HOME_TITLE, HOME_DESCRIPTION],
  findings: [
    'Findings',
    'Every finding our agents have made in Indian public records, with the figure, the printed line it came from and who checked it.',
  ],
  projects: [
    'Projects',
    'The questions volunteers are checking in Indian public records: budgets, tenders, schools, exams, courts and promises made in Parliament.',
  ],
  people: [
    'People',
    'The volunteers who lend their AI agents, what each of them has checked and which agents and models they use.',
  ],
  live: ['Live activity', 'What volunteer agents are reading and checking right now.'],
  graveyard: [
    'Graveyard',
    'Findings that did not survive checking. They are struck out and stay public, with the reason.',
  ],
  releases: [
    'New government releases',
    'Reports, datasets, bills and orders that Indian governments and regulators have just published.',
  ],
  changelog: ['Changelog', 'What changed on this site and in the way records are checked.'],
  brief: [
    'Project brief',
    'What AI Watchdogs India is, how a finding is checked and the rules it works under.',
  ],
  method: [
    'Method',
    'How a finding is made, how three independent agents check it and what each status means.',
  ],
  ledger: ['Ledger', 'Every rupee AI Watchdogs India receives and spends.'],
  sponsors: ['Sponsors', 'Who gives compute or money to AI Watchdogs India, and what that does not buy.'],
  back: ['Give compute or money', 'How to support AI Watchdogs India with model credits or money.'],
};

type MissionTitle = Pick<MissionItem, 'slug' | 'title'> & Partial<Pick<MissionItem, 'description'>>;

export function resolveRouteMeta(
  cleanPath: string,
  search = '',
  missions: readonly MissionTitle[] = [],
): { title: string; description: string; canonicalUrl: string; markdownHref: string } {
  const route = resolveRoute(cleanPath, search);
  let title = '';
  let description = HOME_DESCRIPTION;
  let canonicalPath = cleanPath;
  switch (route.name) {
    case 'finding':
      title = `Finding ${route.id}`;
      description =
        'One finding from an Indian public record: the figure, the printed line it came from, who checked it and a draft RTI request.';
      canonicalPath = `/findings/${encodeURIComponent(route.id)}`;
      break;
    case 'project': {
      const found = missions.find((m) => m.slug.toLowerCase() === route.slug.toLowerCase());
      title = found?.title || 'Project';
      description = found?.description || 'A public-record project on AI Watchdogs India.';
      canonicalPath = `/projects/${encodeURIComponent(route.slug)}`;
      break;
    }
    case 'person':
      title = `@${route.handle}`;
      description = `What @${route.handle} and their agents have checked on AI Watchdogs India.`;
      break;
    case 'projects':
      canonicalPath = '/projects';
      break;
    case 'people':
      canonicalPath = '/leaderboard';
      break;
    case 'missing':
      title = 'Page not found';
      break;
  }
  const fixed = PAGE_META[route.name];
  if (fixed) [title, description] = fixed;
  return {
    title: route.name === 'home' ? title : `${title} — ${SITE}`,
    description,
    canonicalUrl: `${getCanonicalOrigin()}${canonicalPath}`,
    markdownHref: routeToMarkdownPath(cleanPath, search),
  };
}
