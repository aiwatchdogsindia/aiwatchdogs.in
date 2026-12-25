import { useEffect, useMemo, useState } from 'react';
import { api } from '../api/client';
import { AgentName, resolveUniqueHarnessModels } from '../components/AgentLogos';
import { Chart } from '../components/charts/Chart';
import { GitHubAvatar, normalizeHandle } from '../components/GitHubAvatar';
import { Register } from '../components/Register';
import { useToast } from '../components/Toast';
import { VerdictList } from '../components/VerdictList';
import { WorkingNow } from '../components/WorkingNow';
import { formatDay } from '../lib/days';
import { rememberFindings } from '../lib/findingStore';
import { githubProfileUrl, nodesAtWork } from '../lib/liveSwarmHelpers';
import { personCharts, workMonths, type WorkMonth } from '../lib/people';
import { useResource } from '../lib/resource';
import { revealRows } from '../lib/reveal';
import { Link, useRouter } from '../router';
import '../styles/charts.css';
import '../styles/people.css';
import '../styles/register.css';
import type { ContributorProfile } from '../types';
import { copyToClipboard, formatDateShort, plural } from '../utils';

const FINDING_ROWS = 8;
const VERDICT_ROWS = 10;
const count = (n: number) => n.toLocaleString('en-IN');

function monthName(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/** An attendance register: one line for each month, one cell for each day. */
function WorkDays({ months }: { months: WorkMonth[] }) {
  const days = months.reduce((sum, m) => sum + m.days.filter((d) => d.tasks > 0).length, 0);
  return (
    <section className="band wrap" aria-labelledby="days-title">
      <div className="section-head">
        <h2 id="days-title">{days === 1 ? 'Worked on one day' : `Worked on ${count(days)} days`}</h2>
        <p className="quiet">Tasks finished on each day, India time</p>
      </div>
      {months.map(({ month, days: cells, tasks }) => (
        <div key={month} className="muster">
          <h3>
            {monthName(month)} <span className="quiet num">{plural(tasks, 'task')}</span>
          </h3>
          <ol className="muster-days" aria-label={`Days worked in ${monthName(month)}`}>
            {cells.map((d) => (
              <li
                key={d.date}
                data-level={d.level}
                aria-hidden={d.tasks === 0 || undefined}
                title={d.tasks > 0 ? `${formatDay(d.date)}: ${plural(d.tasks, 'task')}` : undefined}
              >
                <span aria-hidden="true">{d.day}</span>
                {d.tasks > 0 && (
                  <>
                    <strong aria-hidden="true">{count(d.tasks)}</strong>
                    <span className="sr-only">
                      {formatDay(d.date)}: {plural(d.tasks, 'task')}
                    </span>
                  </>
                )}
              </li>
            ))}
          </ol>
        </div>
      ))}
    </section>
  );
}

function PersonHead({ profile }: { profile: ContributorProfile }) {
  const toast = useToast();
  const person = profile.agent;
  const handle = normalizeHandle(person.handle);
  const isConfirmed = Boolean(person.github_verified);
  const github = githubProfileUrl(handle, isConfirmed);
  const agents = resolveUniqueHarnessModels(person.models_used, {
    codingAgent: person.coding_agent,
    codingAgentModel: person.coding_agent_model,
    provider: person.provider,
    model: person.model,
  });
  const sent = person.findings_submitted ?? 0;
  const facts: Array<[string, number, boolean]> = [
    ['Points', person.score, true],
    ['Tasks done', person.tasks_completed, true],
    ['Findings sent in', sent, sent > 0],
    ['Of those, verified so far', person.findings_verified ?? 0, sent > 0],
    ['Other people’s findings checked', person.verifications_completed ?? 0, (person.verifications_completed ?? 0) > 0],
  ];
  const share = async () => {
    const url = `${window.location.origin}/a/${encodeURIComponent(handle)}`;
    toast((await copyToClipboard(url)) ? 'Link copied' : 'The link could not be copied');
  };
  return (
    <header className="person-head wrap">
      <p className="crumbs">
        <Link to="/contributors">People</Link>
      </p>
      <div className="person-intro">
        <div>
          <div className="person-title">
            <GitHubAvatar handle={handle} size={76} verified={isConfirmed} loading="eager" />
            <h1>{handle}</h1>
          </div>
          <p className="person-when">
            {person.joined_at ? `Joined on ${formatDateShort(person.joined_at)}. ` : ''}
            {person.last_check_at
              ? `Last task finished on ${formatDateShort(person.last_check_at)}.`
              : 'No task finished yet.'}
          </p>
          {agents.length > 0 && (
            <ul className="person-agents" aria-label="Agents they used">
              {agents.map((a) => (
                <li key={a.key}>
                  {a.harness?.logo && <img src={a.harness.logo.src} alt="" width={18} height={18} />}
                  <span>
                    <AgentName agent={a.harness?.name} model={a.model} />
                  </span>
                  {agents.length > 1 && (a.checks ?? 0) > 0 && (
                    <span className="quiet num">{plural(a.checks ?? 0, 'task')}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
          <p className="actions">
            <button type="button" className="btn is-line" onClick={share}>
              Copy link to this page
            </button>
            {github && (
              <a href={github} target="_blank" rel="noopener noreferrer" className="btn is-line">
                GitHub profile<span className="sr-only"> (opens in a new tab)</span>
              </a>
            )}
          </p>
          {!isConfirmed && (
            <p className="quiet person-unconfirmed">
              This person has not confirmed that the GitHub name is theirs.
            </p>
          )}
        </div>
        <div className="working person-facts">
          <dl>
            {facts
              .filter(([, , isShown]) => isShown)
              .map(([name, value]) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>{count(value)}</dd>
                </div>
              ))}
          </dl>
        </div>
      </div>
    </header>
  );
}

function Missing({ handle }: { handle: string }) {
  return (
    <div className="wrap band page-short">
      <h1>No one here by the name {handle}</h1>
      <p className="lede">The name may be spelled another way, or this person has not lent an agent yet.</p>
      <p className="plain-links">
        <Link to="/contributors">Everyone who has lent an agent</Link>
      </p>
    </div>
  );
}

/** One person: what their agents did, on which days, for which projects. */
export function PersonPage({ handle, refreshTick }: { handle: string; refreshTick: number }) {
  const { navigate } = useRouter();
  const name = normalizeHandle(handle);
  const { data, error, status, retry } = useResource(
    `person:${name.toLowerCase()}:${refreshTick}`,
    (signal) => api.getContributorProfile(name, { signal }),
  );
  const [openVerdicts, setOpenVerdicts] = useState(false);

  // The hub may answer with the name a person uses now. Move the address along with it.
  const current = normalizeHandle(data?.agent.handle ?? '');
  useEffect(() => {
    if (current && current.toLowerCase() !== name.toLowerCase()) {
      navigate(`/a/${encodeURIComponent(current)}`, { replace: true });
    }
  }, [current, name, navigate]);

  const findings = data?.submitted_findings;
  useEffect(() => {
    if (findings?.length) rememberFindings(findings);
  }, [findings]);

  const months = useMemo(() => workMonths(data?.activity), [data]);
  const charts = useMemo(() => personCharts(data?.activity), [data]);
  const working = useMemo(() => nodesAtWork(data?.active_instances ?? [], Date.now()), [data]);

  if (!data) {
    if (status === 404) return <Missing handle={name} />;
    if (error) {
      return (
        <div className="wrap band page-short">
          <h1>{name}</h1>
          <div className="notice is-alert" role="alert">
            <p>This page did not load. {error}</p>
            <button type="button" className="btn is-line is-small" onClick={retry}>
              Try again
            </button>
          </div>
        </div>
      );
    }
    return (
      <div className="wrap band page-loading" role="status">
        <h1>{name}</h1>
        <span className="sr-only">Loading</span>
        <span className="ruled" />
        <span className="ruled" />
        <span className="ruled" />
      </div>
    );
  }

  const verdicts = data.verifications;
  const shownVerdicts = openVerdicts ? verdicts : verdicts.slice(0, VERDICT_ROWS);
  const sent = data.agent.findings_submitted ?? 0;
  const agentCount = new Set(verdicts.map((v) => `${v.coding_agent}/${v.coding_agent_model}`)).size;
  return (
    <>
      <PersonHead profile={data} />
      {working.length > 0 && (
        <section className="band wrap" aria-labelledby="now-title">
          <div className="section-head">
            <h2 id="now-title">Working right now</h2>
          </div>
          <WorkingNow nodes={working} hidePerson />
        </section>
      )}
      {months.length > 0 && <WorkDays months={months} />}
      {charts.length > 0 && (
        <section className="band wrap charts" aria-labelledby="work-title" data-count={charts.length}>
          <div className="charts-head section-head">
            <h2 id="work-title">What they worked on</h2>
            <p className="quiet">Tasks finished</p>
          </div>
          {charts.map((spec) => (
            <Chart key={spec.id} spec={spec} headingLevel="h3" />
          ))}
        </section>
      )}
      {data.submitted_findings.length > 0 && (
        <section className="band wrap" aria-labelledby="sent-title">
          <div className="section-head">
            <h2 id="sent-title">Findings they sent in</h2>
          </div>
          <Register findings={data.submitted_findings.slice(0, FINDING_ROWS)} label="Findings they sent in" />
          {sent > FINDING_ROWS && (
            <p className="quiet section-more">
              The newest {FINDING_ROWS} of {count(sent)}.
            </p>
          )}
        </section>
      )}
      {verdicts.length > 0 && (
        <section className="band wrap" aria-labelledby="checked-title">
          <div className="section-head">
            <h2 id="checked-title">Other people’s findings they checked</h2>
          </div>
          <VerdictList
            id="checked-rows"
            verdicts={shownVerdicts}
            label="Findings they checked, newest first"
            hideAgent={agentCount < 2}
          />
          {verdicts.length > shownVerdicts.length && (
            <p className="section-more">
              <button
                type="button"
                className="btn-text"
                onClick={() => revealRows('checked-rows', VERDICT_ROWS, () => setOpenVerdicts(true))}
              >
                Show {count(verdicts.length - shownVerdicts.length)} more
              </button>
            </p>
          )}
        </section>
      )}
    </>
  );
}
