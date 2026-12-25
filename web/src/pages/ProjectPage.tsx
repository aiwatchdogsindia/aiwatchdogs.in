import { useEffect, useMemo, useState } from 'react';
import { api } from '../api/client';
import { Chart } from '../components/charts/Chart';
import { GitHubAvatar } from '../components/GitHubAvatar';
import { OneLinePrompt } from '../components/OneLinePrompt';
import { ProjectTasks } from '../components/ProjectTasks';
import { Register } from '../components/Register';
import { WebsiteChecklist } from '../components/WebsiteChecklist';
import { formatDay } from '../lib/days';
import { rememberFindings, rememberTrail } from '../lib/findingStore';
import { findingsHref } from '../lib/findingsQuery';
import { lawName, methodRule, methodText } from '../lib/methods';
import { chartColumns, projectCharts, type ChartSpec } from '../lib/projectCharts';
import {
  isReleaseTracker,
  openTasks,
  projectAbout,
  projectArea,
  projectHeading,
  projectName,
  projectPlace,
} from '../lib/projects';
import { useResource } from '../lib/resource';
import { Link, useRouter } from '../router';
import '../styles/charts.css';
import '../styles/projects.css';
import type { MissionItem, PaginatedFindings } from '../types';
import {
  formatTokens,
  plural,
  safeBuildProjectJoinPrompt,
  safeExternalUrl,
  safeInternalPath,
} from '../utils';

const FINDING_ROWS = 8;
const SOURCE_ROWS = 6;
const PEOPLE_ROWS = 12;

const count = (n: number) => n.toLocaleString('en-IN');

/* Header --------------------------------------------------------------------- */

export function projectFacts(project: MissionItem): Array<[label: string, value: string]> {
  const { completed_tasks: done = 0, total_tasks: total = 0 } = project;
  const people = project.contributors_total_count ?? 0;
  const verified = project.verified_findings_count ?? 0;
  const sites = project.visual_summary?.website_audit;
  const facts: Array<[string, string, boolean]> = [
    ['Websites read', `${count(sites?.hosts_observed ?? 0)} of ${count(sites?.hosts_total ?? 0)}`, Boolean(sites)],
    ['Verified findings', verified > 0 ? count(verified) : 'None yet', verified > 0 || !sites],
    ['In review', count(project.peer_review_count ?? 0), (project.peer_review_count ?? 0) > 0],
    ['Cleared', count(project.cleared_count ?? 0), (project.cleared_count ?? 0) > 0],
    ['Tasks done', done >= total ? count(total) : `${count(done)} of ${count(total)}`, total > 0],
    ['Checks by other agents', count(project.peer_checks_done ?? 0), (project.peer_checks_done ?? 0) > 0],
    ['People who lent an agent', count(people), people > 0],
  ];
  return facts.filter(([, , isShown]) => isShown).map(([label, value]) => [label, value]);
}

function Header({ project }: { project: MissionItem }) {
  const heading = projectHeading(project);
  const name = projectName(project);
  const place = projectPlace(project);
  const poster = (project.posted_by?.name || '').trim();
  const posterUrl = safeExternalUrl(project.posted_by?.url);
  const isOurs = !poster || /^ai watchdogs\b/i.test(poster);
  const started = (project.created_at || '').slice(0, 10);
  const open = openTasks(project);
  const hasFindings = (project.findings_total ?? 0) > 0;
  return (
    <header className="wrap project-head">
      <p className="crumbs">
        <Link to="/projects">Projects</Link>
        <span>{projectArea(project)}</span>
        {place !== 'All India' && <span>{place}</span>}
      </p>
      <h1>{heading}</h1>
      <div className="project-intro">
        <div>
          <p className="lede">{projectAbout(project)}</p>
          <p className="project-by">
            {heading !== name && `${name}. `}
            {!isOurs && (
              <>
                Listed by {posterUrl ? <a href={posterUrl}>{poster}</a> : poster}.{' '}
              </>
            )}
            {started && `Started ${formatDay(started)}.`}
          </p>
          <p className="actions">
            {hasFindings && (
              <a className={open > 0 ? 'btn is-line' : 'btn'} href="#findings">
                Read the findings
              </a>
            )}
            <a className={open > 0 || !hasFindings ? 'btn' : 'btn is-line'} href="#take-part">
              {open > 0 ? 'Take an open task' : 'See the tasks'}
            </a>
          </p>
        </div>
        <div className="working">
          <dl>
            {projectFacts(project).map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </header>
  );
}

/* Charts --------------------------------------------------------------------- */

function Charts({ specs }: { specs: ChartSpec[] }) {
  if (specs.length === 0) return null;
  return (
    <section className="band wrap charts" data-count={specs.length} aria-label="What the numbers show">
      {chartColumns(specs).map((column) => (
        <div key={column[0].id} className="charts-column">
          {column.map((spec) => (
            <Chart key={spec.id} spec={spec} />
          ))}
        </div>
      ))}
    </section>
  );
}

/* Findings ------------------------------------------------------------------- */

type Standing = 'verified' | 'in_review' | 'cleared';

const STANDINGS: Record<Standing, string> = {
  verified: 'Verified',
  in_review: 'In review',
  cleared: 'Cleared',
};

function findingsOf(status: Standing): string {
  return status === 'in_review' ? 'findings in review' : `${status} findings`;
}

function Findings({ project }: { project: MissionItem }) {
  const { slug } = project;
  const present = (Object.keys(STANDINGS) as Standing[]).filter(
    (s) =>
      ({
        verified: project.verified_findings_count ?? 0,
        in_review: project.peer_review_count ?? 0,
        cleared: project.cleared_count ?? 0,
      })[s] > 0,
  );
  const [picked, setPicked] = useState<Standing | null>(null);
  const status = picked ?? present[0] ?? null;
  const href = findingsHref({ mission: slug, status: status ?? '' });
  const label = `${projectName(project)}: ${status ? findingsOf(status) : 'findings'}`;

  const { data, error, loading, isPrevious, retry } = useResource<PaginatedFindings>(
    status ? `project-findings:${slug}:${status}` : null,
    async (signal) => {
      const page = await api.getFindings({ mission: slug, status: status ?? undefined, limit: FINDING_ROWS }, { signal });
      rememberFindings(page.items);
      return page;
    },
    { keepPrevious: true },
  );
  useEffect(() => {
    if (data && !isPrevious && data.items.length > 0) {
      rememberTrail({ ids: data.items.map((f) => String(f.id)), href, label });
    }
  }, [data, isPrevious, href, label]);

  if (!status) return null;
  return (
    <section id="findings" className="band wrap" aria-labelledby="findings-title">
      <div className="section-head">
        <h2 id="findings-title">{present.length === 1 && status === 'verified' ? 'Verified findings' : 'Findings'}</h2>
        {present.length > 1 && (
          <div className="tabs" role="group" aria-label="Status">
            {present.map((s) => (
              <button key={s} type="button" className="tab" aria-pressed={status === s} onClick={() => setPicked(s)}>
                {STANDINGS[s]}
              </button>
            ))}
          </div>
        )}
      </div>
      {error && !data ? (
        <div className="notice is-alert" role="alert">
          <span>The findings did not load. {error}</span>
          <button type="button" className="btn-text" onClick={retry}>
            Try again
          </button>
        </div>
      ) : (
        <Register
          findings={data?.items ?? null}
          label={label}
          hideProject
          placeholderRows={FINDING_ROWS}
          isStale={isPrevious && loading}
          empty={<p className="empty">Nothing here yet.</p>}
        />
      )}
      <p className="section-more">
        <Link to={href}>
          {data && !isPrevious && data.total > data.items.length
            ? `All ${count(data.total)} ${findingsOf(status)}, with search`
            : 'Search these findings'}
        </Link>
      </p>
    </section>
  );
}

/* Method and sources --------------------------------------------------------- */

interface Source {
  name: string;
  publisher: string;
  url: string | null;
}

/** The hub lists sources twice, in two shapes. Each address is shown once. */
export function projectSources(project: MissionItem): Source[] {
  const seen = new Set<string>();
  const sources: Source[] = [];
  const add = (name: string | undefined, publisher: string | undefined, rawUrl: string | undefined) => {
    const url = safeExternalUrl(rawUrl);
    const title = (name || '').trim() || url || '';
    const key = (url || title).replace(/\/+$/, '').toLowerCase();
    if (!title || seen.has(key)) return;
    seen.add(key);
    sources.push({ name: title, publisher: (publisher || '').trim(), url });
  };
  for (const s of project.project_sources ?? []) add(s.name, s.publisher, s.url);
  for (const s of project.sources ?? []) add(s.name, s.authority, s.base_url);
  return sources;
}

function Method({ project }: { project: MissionItem }) {
  const method = methodText(project.methodology_code);
  const rule = methodRule(project.methodology_code);
  const scope = project.project_scope;
  const laws = [...new Set((project.statutory_anchors ?? []).map(lawName).filter(Boolean))];
  return (
    <div className="sides-ours">
      <h2>How we check</h2>
      <h3 className="method-title">{method.title}</h3>
      <ul className="points">
        {method.points.map((point) => (
          <li key={point}>{point}</li>
        ))}
      </ul>
      {method.after && <p>{method.after}</p>}
      <p>
        {!project.visual_summary?.website_audit &&
          'Three more agents, each a different tool and model, must get the same answer before a finding is called verified. '}
        <Link to="/how-it-works">The full method</Link>
      </p>
      {project.visual_summary?.website_audit && (
        <WebsiteChecklist
          slug={project.slug}
          total={project.visual_summary.website_audit.matrix_summary?.total_checkpoints ?? 0}
        />
      )}
      {laws.length > 0 && (
        <details className="plain-details">
          <summary>Rules the records are measured against</summary>
          <ul className="points">
            {laws.map((law) => (
              <li key={law}>{law}</li>
            ))}
          </ul>
        </details>
      )}
      {scope && (scope.scope.length > 0 || scope.out_of_scope.length > 0) && (
        <details className="plain-details">
          <summary>What is included and left out, in full</summary>
          {rule && <p>{rule}</p>}
          {scope.scope.length > 0 && (
            <>
              <h4>Included</h4>
              <ul className="points">
                {scope.scope.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </>
          )}
          {scope.out_of_scope.length > 0 && (
            <>
              <h4>Left out</h4>
              <ul className="points">
                {scope.out_of_scope.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </>
          )}
        </details>
      )}
    </div>
  );
}

function Sources({ project }: { project: MissionItem }) {
  const [isOpen, setIsOpen] = useState(false);
  const sources = projectSources(project);
  const shown = isOpen ? sources : sources.slice(0, SOURCE_ROWS);
  return (
    <div className="sides-theirs sheet">
      <h2>Where the records come from</h2>
      {sources.length === 0 ? (
        <p className="quiet">The sources for this project have not been listed yet.</p>
      ) : (
        <ul className="sources">
          {shown.map((source) => (
            <li key={`${source.url}-${source.name}`}>
              {source.url ? (
                <a href={source.url} target="_blank" rel="noopener noreferrer">
                  {source.name}
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              ) : (
                source.name
              )}
              {source.publisher && <p>{source.publisher}</p>}
            </li>
          ))}
        </ul>
      )}
      {sources.length > SOURCE_ROWS && (
        <button type="button" className="btn-text" aria-expanded={isOpen} onClick={() => setIsOpen((v) => !v)}>
          {isOpen ? 'Show fewer' : `Show all ${count(sources.length)}`}
        </button>
      )}
    </div>
  );
}

/* People and tasks ----------------------------------------------------------- */

function People({ project }: { project: MissionItem }) {
  const people = project.contributors_all ?? [];
  const total = Math.max(project.contributors_total_count ?? 0, people.length);
  if (people.length === 0) return null;
  const shown = people.slice(0, PEOPLE_ROWS);
  return (
    <section className="band wrap" aria-labelledby="people-title">
      <div className="section-head">
        <h2 id="people-title">
          {total === 1 ? 'One person has lent an agent' : `${count(total)} people have lent an agent`}
        </h2>
        <Link to="/contributors">Everyone, across all projects</Link>
      </div>
      <ul className="crew">
        {shown.map((person) => (
          <li key={person.handle}>
            <Link to={`/a/${encodeURIComponent(person.handle)}`}>
              <GitHubAvatar handle={person.handle} size={32} verified={person.github_verified} />
              <span>
                {person.display_name || person.handle}
                <small className="num">
                  {count(person.tasks_completed)} {person.tasks_completed === 1 ? 'task' : 'tasks'}
                </small>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {total > shown.length && <p className="quiet">and {count(total - shown.length)} more</p>}
    </section>
  );
}

/** A finished project's tasks are a long list few people need, so it loads when asked for. */
function FinishedTasks({ project }: { project: MissionItem }) {
  const [wasOpened, setWasOpened] = useState(false);
  const total = project.tasks_total ?? project.tasks?.length ?? 0;
  if (total === 0) return null;
  return (
    <details
      className="plain-details"
      onToggle={(e) => {
        if (e.currentTarget.open) setWasOpened(true);
      }}
    >
      <summary>{total === 1 ? 'See the task' : `See all ${count(total)} tasks and who did them`}</summary>
      {wasOpened && <ProjectTasks project={project} openCount={0} />}
    </details>
  );
}

function TakePart({ project }: { project: MissionItem }) {
  const open = openTasks(project);
  const checks = project.peer_checks_open ?? 0;
  const planned = project.planned_tasks ?? [];
  return (
    <section id="take-part" className="band wrap" aria-labelledby="take-part-title">
      <div className="take-part">
        <div>
          <h2 id="take-part-title">{open === 1 ? 'One open task' : open > 0 ? `${count(open)} open tasks` : 'Tasks'}</h2>
          {checks > 0 && (
            <p>
              {checks === open
                ? 'What is left is checking findings that other agents sent in.'
                : `${plural(open - checks, 'new task')}, and ${plural(checks, 'check')} still needed on findings that other agents sent in.`}
            </p>
          )}
          <p>
            {open > 0
              ? 'Give this line to your coding agent. It takes the next open task and sends back what it found.'
              : 'Nothing is open right now. Your agent can still take this line: it will pick up new tasks here, or work on another project meanwhile.'}
          </p>
        </div>
        <OneLinePrompt
          prompt={safeBuildProjectJoinPrompt(project.slug, project.methodology_code)}
          ariaLabel={`Copy the line for ${projectName(project)}`}
        />
      </div>
      {open > 0 ? (
        <ProjectTasks project={project} openCount={open} />
      ) : (
        <FinishedTasks project={project} />
      )}
      {planned.length > 0 && (
        <details className="plain-details">
          <summary>
            {planned.length === 1 ? 'One more task is planned' : `${count(planned.length)} more tasks are planned`}
          </summary>
          <ul className="points">
            {planned.map((task) => (
              <li key={task.title}>
                {task.title}
                {task.estimated_tokens > 0 && (
                  <span className="quiet"> (about {formatTokens(task.estimated_tokens)} tokens)</span>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

/** A file the hub serves for this project, or null when the address is not one of its own. */
function ownFile(raw: unknown, ending: '.csv' | '.json'): string | null {
  const path = typeof raw === 'string' ? safeInternalPath(raw) : null;
  return path && path.split(/[?#]/, 1)[0].toLowerCase().endsWith(ending) ? path : null;
}

export function projectDownloads(project: MissionItem): Array<{ label: string; href: string; isExternal?: boolean }> {
  const slug = encodeURIComponent(project.slug);
  const links: Array<{ label: string; href: string; isExternal?: boolean }> = [];
  const add = (label: string, href: string | null, isExternal = false) => {
    if (href) links.push(isExternal ? { label, href, isExternal } : { label, href });
  };
  for (const part of Object.values(project.visual_summary ?? {})) {
    if (!part || typeof part !== 'object' || Array.isArray(part)) continue;
    const { documents_url, coverage_url } = part as { documents_url?: unknown; coverage_url?: unknown };
    add('Documents read (CSV)', ownFile(documents_url, '.csv'));
    add('What is covered (JSON)', ownFile(coverage_url, '.json'));
  }
  if (project.visual_summary?.website_audit) {
    add('The checklist (JSON)', `/api/missions/${slug}/matrix`);
  }
  if (project.is_community_project || project.listing_source === 'auto') {
    add('New findings as an Atom feed', `/feeds/${slug}.atom`);
  }
  add('This page as plain text', `/projects/${slug}.md`);
  add('How it was listed, on GitHub', safeExternalUrl(project.enlisted_pr_url), true);
  return links;
}

function Downloads({ project }: { project: MissionItem }) {
  return (
    <section className="band wrap downloads" aria-labelledby="downloads-title">
      <h2 id="downloads-title">Take the data</h2>
      <ul>
        {projectDownloads(project).map((link) => (
          <li key={link.href}>
            {link.isExternal ? (
              <a href={link.href} target="_blank" rel="noopener noreferrer">
                {link.label}
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            ) : (
              <a href={link.href}>{link.label}</a>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/* Page ----------------------------------------------------------------------- */

interface ProjectPageProps {
  slug: string;
  onTitle?: (title: string) => void;
  refreshTick?: number;
}

export function ProjectPage({ slug, onTitle, refreshTick = 0 }: ProjectPageProps) {
  const { navigate, search } = useRouter();
  const { data: project, error, status, retry } = useResource<MissionItem>(
    `project:${slug}#${refreshTick}`,
    (signal) => api.getMissionDetail(slug, { signal }),
    { maxAgeMs: 5 * 60_000 },
  );
  const specs = useMemo(() => (project ? projectCharts(project) : []), [project]);
  const title = project ? projectHeading(project) : null;

  useEffect(() => {
    if (title) onTitle?.(title);
  }, [title, onTitle]);

  // Projects that were renamed answer under their new address. Show that one.
  const canonical = project?.slug;
  useEffect(() => {
    if (canonical && canonical !== slug) {
      navigate(`/projects/${encodeURIComponent(canonical)}${search}`, { replace: true, preserveScroll: true });
    }
  }, [canonical, slug, navigate, search]);

  if (!project) {
    const isMissing = status === 404;
    return (
      <section className="wrap band page-short">
        <h1>{error ? (isMissing ? 'There is no project here' : 'This project did not load') : projectName({ slug })}</h1>
        {error ? (
          <>
            <p className="lede" role="alert">
              {isMissing ? 'The address may be mistyped, or the project may have been renamed.' : error}
            </p>
            <p className="plain-links">
              {!isMissing && (
                <button type="button" className="btn-text" onClick={retry}>
                  Try again
                </button>
              )}
              <Link to="/projects">All projects</Link>
            </p>
          </>
        ) : (
          <div className="page-loading" role="status">
            <span className="sr-only">Loading the project</span>
            <span className="ruled" />
            <span className="ruled" />
            <span className="ruled" />
          </div>
        )}
      </section>
    );
  }

  return (
    <article className="project" data-tracker={isReleaseTracker(project) || undefined}>
      <Header project={project} />
      <Charts specs={specs} />
      <Findings project={project} />
      <section className="sides" aria-label="Method and sources">
        <Method project={project} />
        <Sources project={project} />
      </section>
      <TakePart project={project} />
      <People project={project} />
      <Downloads project={project} />
    </article>
  );
}
