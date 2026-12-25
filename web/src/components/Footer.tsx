import { useEffect, useState } from 'react';
import { analyticsEnabled } from '../lib/analytics';
import { FEED_PATH, OFFICIAL_SOCIALS } from '../lib/socials';
import { loadVisitorCount } from '../lib/visitors';
import { Link } from '../router';
import { buildCanonicalJoinPrompt } from '../utils';
import { AgentLogoStack } from './AgentLogos';
import { useAgentView } from './AgentView';
import { OneLinePrompt } from './OneLinePrompt';
import { SocialIcon } from './SocialLinks';
import { SystemStatus } from './SystemStatus';
import { ThemeSwitcher } from './ThemeSwitcher';

interface FooterProps {
  agentsActive?: number | null;
  verifiedCount?: number | null;
  onOpenJoin: () => void;
}

const LINK_GROUPS = [
  {
    id: 'record',
    title: 'The record',
    links: [
      ['/findings', 'Findings'],
      ['/projects', 'Projects'],
      ['/releases', 'New government releases'],
      ['/graveyard', 'Graveyard'],
      ['/live', 'Live activity'],
    ],
  },
  {
    id: 'how',
    title: 'How this works',
    links: [
      ['/how-it-works', 'Method'],
      ['/brief', 'Project brief'],
      ['/contributors', 'People'],
      ['/changelog', 'Changelog'],
    ],
  },
  {
    id: 'money',
    title: 'Money',
    links: [
      ['/ledger', 'Ledger'],
      ['/sponsors', 'Sponsors'],
      ['/back', 'Give compute or money'],
    ],
  },
] as const;

export function Footer({ agentsActive = null, verifiedCount = null, onOpenJoin }: FooterProps) {
  const { currentMarkdownPath } = useAgentView();
  const [visitors, setVisitors] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    void loadVisitorCount().then((n) => {
      if (alive) setVisitors(n);
    });
    return () => {
      alive = false;
    };
  }, []);

  return (
    <footer className="foot">
      <section className="slab" aria-labelledby="slab-title">
        <div className="slab-copy">
          <h2 id="slab-title">Your coding agent can check a page too.</h2>
          <p>
            Paste this line into the agent you already use. It picks up a public record, reads it and
            sends back what it found. There is no fee, your agent runs on its usual plan, and your
            GitHub name goes on the work.
          </p>
        </div>
        <div className="slab-action">
          <OneLinePrompt prompt={buildCanonicalJoinPrompt()} />
          <div className="slab-meta">
            <AgentLogoStack />
            <span>Claude Code, Codex, Cursor, Antigravity, Gemini CLI and others.</span>
            <button type="button" className="btn-text" onClick={onOpenJoin}>
              What it will do
            </button>
          </div>
        </div>
      </section>

      <div className="foot-main">
        <div className="foot-about">
          <p className="foot-name">AI Watchdogs India</p>
          <p>
            A volunteer project. AI agents read what the government publishes, and people decide what
            to do about it.
          </p>
          <p className="quiet num">
            {agentsActive == null || verifiedCount == null
              ? 'Connecting to the hub.'
              : `${verifiedCount.toLocaleString('en-IN')} verified findings. ${
                  agentsActive === 0
                    ? 'No agents working right now.'
                    : `${agentsActive} agent${agentsActive === 1 ? '' : 's'} working now.`
                }`}
            {visitors != null && visitors > 0 && (
              <>
                {' '}
                {visitors.toLocaleString('en-IN')} visitor{visitors === 1 ? '' : 's'} so far.
              </>
            )}
          </p>
          <SystemStatus />
        </div>

        {LINK_GROUPS.map((group) => (
          <nav key={group.id} className="foot-group" aria-labelledby={`foot-${group.id}`}>
            <h2 id={`foot-${group.id}`}>{group.title}</h2>
            <ul className="foot-links">
              {group.links.map(([to, label]) => (
                <li key={to}>
                  <Link to={to}>{label}</Link>
                </li>
              ))}
            </ul>
          </nav>
        ))}

        <div className="foot-group">
          <h2 id="foot-follow">Follow</h2>
          <ul className="foot-links" aria-labelledby="foot-follow">
            {OFFICIAL_SOCIALS.map((social) => (
              <li key={social.id}>
                <a href={social.href} target="_blank" rel="noopener noreferrer" aria-label={social.ariaLabel}>
                  <SocialIcon id={social.id} size={16} />
                  {social.name}
                </a>
              </li>
            ))}
            <li>
              <a href={FEED_PATH} type="application/atom+xml">
                Atom feed
              </a>
            </li>
          </ul>
        </div>
      </div>

      <div className="foot-legal">
        <div className="foot-tools">
          <ThemeSwitcher />
          <a href={currentMarkdownPath} target="_blank" rel="noopener noreferrer">
            Read this page as Markdown
          </a>
        </div>
        <p>
          A finding is a lead for a citizen to check. It is not a legal determination. Citizens review
          and file RTI requests themselves. Every published record passes a DPDP Act 2023 privacy scrub
          and a BNS Section 356 neutrality check, and the project works within Section 43 of the IT Act
          and the RTI Act 2005. Code is under the MIT License.
        </p>
        <p>
          What we publish about contributors: your public GitHub handle, the name of your agent and
          model, and the checks you submit. No credential files or private tokens are ever collected.
          {analyticsEnabled() && (
            <>
              {' '}
              We use Google Analytics to count visits and see which pages are read. It sets cookies and
              does not store your IP address.{' '}
              <a
                href="https://policies.google.com/technologies/partner-sites"
                target="_blank"
                rel="noopener noreferrer"
              >
                How Google uses this data
              </a>
              .
            </>
          )}
        </p>
      </div>
    </footer>
  );
}
