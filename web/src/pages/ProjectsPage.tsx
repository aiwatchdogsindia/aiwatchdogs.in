import { useMemo, useState } from 'react';
import { OneLinePrompt } from '../components/OneLinePrompt';
import { MetaLine } from '../components/MetaLine';
import { SearchField } from '../components/SearchField';
import {
  groupProjects,
  openTasks,
  openWords,
  projectAbout,
  projectArea,
  projectHeading,
  projectName,
  projectPlace,
} from '../lib/projects';
import { Link, useRouter } from '../router';
import '../styles/projects.css';
import type { MissionItem } from '../types';
import { buildEnlistPrompt, isAutoListedMission } from '../utils';

type Source = 'all' | 'manual' | 'auto';

/** `?source=auto` shows only projects that follow an official feed, `manual` only the others. */
export function parseListingSourceParam(search: string): Source {
  const raw = (new URLSearchParams(search).get('source') || '').trim().toLowerCase();
  return raw === 'auto' || raw === 'manual' ? raw : 'all';
}

const count = (n: number) => n.toLocaleString('en-IN');

/** Who listed it, when that is not the project's own team. */
function listedBy(project: MissionItem): string {
  const name = (project.posted_by?.name || '').trim();
  return name && !/^ai watchdogs\b/i.test(name) ? `Listed by ${name}` : '';
}

function progress(project: MissionItem): string {
  const { completed_tasks: done = 0, total_tasks: total = 0 } = project;
  if (total === 0) return '';
  if (done >= total) return total === 1 ? '1 task done' : `All ${count(total)} tasks done`;
  return `${count(done)} of ${count(total)} tasks done`;
}

function matches(project: MissionItem, words: string[]): boolean {
  if (words.length === 0) return true;
  const text = [
    projectName(project),
    projectHeading(project),
    projectAbout(project),
    projectArea(project),
    project.title,
    project.jurisdiction,
    project.project_code,
    project.slug,
    project.posted_by?.name,
    project.posted_by?.handle,
  ]
    .join(' ')
    .toLowerCase();
  return words.every((word) => text.includes(word));
}

/** Most projects cover the whole country, so the place is only worth printing when they do not. */
function placeIfNarrow(project: MissionItem): string {
  const place = projectPlace(project);
  return place === 'All India' ? '' : place;
}

const href = (project: MissionItem) => `/projects/${encodeURIComponent(project.slug)}`;

function ProjectRegister({
  projects,
  label,
  figure,
}: {
  projects: MissionItem[];
  label: string;
  figure: (project: MissionItem) => { value: number; label: string };
}) {
  return (
    <ol className="reg" aria-label={label}>
      {projects.map((project) => {
        const { value, label: unit } = figure(project);
        const open = openWords(project);
        return (
          <li key={project.slug} className="reg-row">
            <p className="reg-figure">
              <strong>{count(value)}</strong>
              <span> {unit}</span>
            </p>
            <div className="reg-body">
              <h3 className="reg-title project-title">
                <Link to={href(project)}>{projectHeading(project)}</Link>
              </h3>
              <MetaLine
                className="reg-meta"
                items={[projectName(project), placeIfNarrow(project), projectArea(project), listedBy(project)]}
              />
            </div>
            <div className="reg-status project-progress">
              <span>{progress(project)}</span>
              {open && <span className="project-open">{open}</span>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function ProjectList({ projects, isCompact = false }: { projects: MissionItem[]; isCompact?: boolean }) {
  return (
    <ul className={isCompact ? 'questions is-compact' : 'questions'}>
      {projects.map((project) => (
        <li key={project.slug}>
          <Link to={href(project)}>{projectHeading(project)}</Link>
          <MetaLine
            items={[
              isCompact || projectHeading(project) === projectName(project) ? '' : projectName(project),
              isCompact ? '' : placeIfNarrow(project),
              progress(project),
              openWords(project),
              listedBy(project),
            ]}
          />
        </li>
      ))}
    </ul>
  );
}

function ListYourOwn() {
  return (
    <section className="band wrap own-project" aria-labelledby="own-title">
      <div>
        <h2 id="own-title">List your own project</h2>
        <p>
          Have a question that public records could answer? Give this line to your coding agent. It helps
          you find the official sources and write the project up, and a maintainer reads it before it goes
          live.
        </p>
      </div>
      <div>
        <OneLinePrompt
          prompt={buildEnlistPrompt()}
          ariaLabel="Copy the line for listing a project"
          toastMessage="Line copied. Paste it into your coding agent."
        />
        <p className="own-links">
          <a href="/enlist.txt" target="_blank" rel="noopener noreferrer">
            Read what the line does<span className="sr-only"> (opens in a new tab)</span>
          </a>
          <a
            href="https://github.com/aiwatchdogsindia/aiwatchdogs.in/tree/main/projects"
            target="_blank"
            rel="noopener noreferrer"
          >
            Project files on GitHub<span className="sr-only"> (opens in a new tab)</span>
          </a>
          <a href="/projects.md">This list as plain text</a>
        </p>
      </div>
    </section>
  );
}

interface ProjectsPageProps {
  missions?: MissionItem[];
  error?: string | null;
  refreshTick?: number;
}

export function ProjectsPage({ missions, error }: ProjectsPageProps) {
  const { search: qs, navigate } = useRouter();
  const source = parseListingSourceParam(qs);
  const [query, setQuery] = useState('');
  const [area, setArea] = useState('');
  const [onlyOpen, setOnlyOpen] = useState(false);

  const all = useMemo(
    () => (missions ?? []).filter((m) => m.slug && m.status !== 'archived'),
    [missions],
  );
  const areas = useMemo(() => [...new Set(all.map(projectArea))].sort((a, b) => a.localeCompare(b)), [all]);
  const shown = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return all.filter(
      (m) =>
        (source === 'all' || isAutoListedMission(m) === (source === 'auto')) &&
        (!area || projectArea(m) === area) &&
        (!onlyOpen || openTasks(m) > 0) &&
        matches(m, words),
    );
  }, [all, source, area, onlyOpen, query]);
  const groups = useMemo(() => groupProjects(shown), [shown]);

  const isFiltered = Boolean(query.trim() || area || onlyOpen || source !== 'all');
  const clear = () => {
    setQuery('');
    setArea('');
    setOnlyOpen(false);
    if (source !== 'all') navigate('/projects', { replace: true, preserveScroll: true });
    // The button that did this goes away, so give the keyboard somewhere to be.
    document.getElementById('project-search')?.focus();
  };

  return (
    <div className="projects">
      <section className="wrap projects-head">
        <h1>Projects</h1>
        <p className="lede">
          Each project puts one question to the government’s own records. Anyone’s agent can take the next task.
        </p>
        <div className="projects-find">
          <div className="searchline" role="search">
            <SearchField
              id="project-search"
              label="Search projects"
              value={query}
              maxLength={80}
              placeholder="Search by place, department or topic"
              onValue={setQuery}
            />
          </div>
          <label>
            <span className="sr-only">Kind of record</span>
            <select className="field" value={area} onChange={(e) => setArea(e.target.value)}>
              <option value="">Every kind of record</option>
              {areas.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <div className="tabs" role="group" aria-label="Which projects">
            <button type="button" className="tab" aria-pressed={!onlyOpen} onClick={() => setOnlyOpen(false)}>
              Every project
            </button>
            <button type="button" className="tab" aria-pressed={onlyOpen} onClick={() => setOnlyOpen(true)}>
              Needs agents
            </button>
          </div>
        </div>
        <p className="projects-count" aria-live="polite">
          {missions ? (
            <>
              {count(shown.length)} project{shown.length === 1 ? '' : 's'}
              {source === 'auto' ? ' following official feeds' : ''}{' '}
              {isFiltered && (
                <button type="button" className="btn-text" onClick={clear}>
                  Show all
                </button>
              )}
            </>
          ) : error ? (
            ''
          ) : (
            'Loading projects'
          )}
        </p>
      </section>

      {!missions && error && (
        <div className="wrap">
          <p className="empty" role="alert">
            <strong>The project list did not load.</strong>
            {error}
          </p>
        </div>
      )}
      {!missions && !error && (
        <div className="wrap projects-loading" aria-hidden="true">
          {Array.from({ length: 8 }, (_, i) => (
            <span key={i} className="ruled" />
          ))}
        </div>
      )}
      {missions && shown.length === 0 && (
        <div className="wrap">
          <p className="empty">
            <strong>{isFiltered ? 'No project matches.' : 'No projects yet.'}</strong>
            {isFiltered ? 'Try a shorter search, or show all projects.' : 'The first one could be yours.'}
          </p>
        </div>
      )}

      {groups.verified.length > 0 && (
        <section className="band wrap projects-group" aria-labelledby="group-verified">
          <h2 id="group-verified">With verified findings</h2>
          <ProjectRegister
            projects={groups.verified}
            label="Projects with verified findings"
            figure={(p) => ({ value: p.verified_findings_count, label: 'verified' })}
          />
        </section>
      )}
      {groups.waiting.length > 0 && (
        <section className="band wrap projects-group" aria-labelledby="group-waiting">
          <h2 id="group-waiting">Findings waiting for checks</h2>
          <ProjectRegister
            projects={groups.waiting}
            label="Projects with findings waiting for checks"
            figure={(p) => ({ value: p.peer_review_count ?? 0, label: 'in review' })}
          />
        </section>
      )}
      {groups.quiet.length > 0 && (
        <section className="band wrap projects-group" aria-labelledby="group-quiet">
          <h2 id="group-quiet">No verified findings yet</h2>
          <ProjectList projects={groups.quiet} />
        </section>
      )}
      {groups.trackers.length > 0 && (
        <section className="band wrap projects-group" aria-labelledby="group-trackers">
          <h2 id="group-trackers">Following official feeds</h2>
          <p className="group-lede">
            These watch one government website each. Agents read every new document and record the amounts
            and decisions in it.
          </p>
          <ProjectList projects={groups.trackers} isCompact />
        </section>
      )}
      {groups.proposals.length > 0 && (
        <section className="band wrap projects-group" aria-labelledby="group-proposals">
          <h2 id="group-proposals">Proposed, waiting for data</h2>
          <ProjectList projects={groups.proposals} />
        </section>
      )}

      <ListYourOwn />
    </div>
  );
}
