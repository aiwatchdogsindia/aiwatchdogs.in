import { useCallback, useEffect, useRef, useState } from 'react';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { OFFICIAL_SOCIALS } from '../lib/socials';
import { Link, useRouter } from '../router';
import type { SseStatus } from '../types';
import { SocialIcon } from './SocialLinks';
import { ThemeToggle } from './ThemeToggle';
import { WatchdogLogo } from './WatchdogLogo';

interface HeaderProps {
  onOpenJoin: () => void;
  /** Agents auditing right now; shown on the live link. `null` while the hub is connecting. */
  agentsActive?: number | null;
  connection?: SseStatus;
}

const MENU_ID = 'site-menu';

const NAV_ITEMS = [
  { to: '/findings', label: 'Findings', key: 'findings' },
  { to: '/projects', label: 'Projects', key: 'projects' },
  { to: '/releases', label: 'Releases', key: 'releases' },
  { to: '/live', label: 'Live', key: 'live' },
  { to: '/contributors', label: 'People', key: 'contributors' },
  { to: '/how-it-works', label: 'Method', key: 'how-it-works' },
] as const;

const MORE_ITEMS = [
  { to: '/graveyard', label: 'Graveyard' },
  { to: '/brief', label: 'Project brief' },
  { to: '/ledger', label: 'Money' },
  { to: '/changelog', label: 'Changelog' },
] as const;

const SINGLE_SEGMENT_PROJECT_RE = /^\/(?:projects|missions)\/[^/\\]+$/;
const SINGLE_SEGMENT_FINDING_RE = /^\/findings\/[^/\\]+$/;
const SINGLE_SEGMENT_AGENT_RE = /^\/a\/[^/\\]+$/;
const ENCODED_SLASH_RE = /%(?:2f|5c)/i;

/** Matches only the routes App.tsx and router.rs accept, so a 404 never lights up a nav item. */
export function isHeaderNavActive(key: string, pathname: string): boolean {
  const cleanPath = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  if (ENCODED_SLASH_RE.test(cleanPath) || cleanPath.includes('\\')) return false;
  switch (key) {
    case 'projects':
      return (
        cleanPath === '/projects' ||
        cleanPath === '/missions' ||
        SINGLE_SEGMENT_PROJECT_RE.test(cleanPath)
      );
    case 'findings':
      return cleanPath === '/findings' || SINGLE_SEGMENT_FINDING_RE.test(cleanPath);
    case 'contributors':
      return (
        cleanPath === '/contributors' ||
        cleanPath === '/leaderboard' ||
        SINGLE_SEGMENT_AGENT_RE.test(cleanPath)
      );
    case 'releases':
      return cleanPath === '/releases';
    case 'live':
      return cleanPath === '/live';
    case 'how-it-works':
      return cleanPath === '/how-it-works';
    default:
      return false;
  }
}

export function Header({ onOpenJoin, agentsActive = null, connection }: HeaderProps) {
  const { pathname, hash } = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  const cleanPath = pathname.replace(/\/+$/, '') || '/';

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname, hash]);

  useDialogFocus(menuOpen, menuRef, closeMenu);

  useEffect(() => {
    if (!menuOpen || typeof document === 'undefined') return;
    // Turning the phone or widening the window can hide the button while the menu has focus.
    const desktop = window.matchMedia?.('(min-width: 961px)');
    if (desktop?.matches) {
      closeMenu();
      return;
    }
    const handleResize = () => {
      if (desktop?.matches) closeMenu();
    };
    desktop?.addEventListener?.('change', handleResize);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      desktop?.removeEventListener?.('change', handleResize);
      document.body.style.overflow = prevOverflow;
    };
  }, [menuOpen, closeMenu]);

  const working = agentsActive != null && agentsActive > 0 ? agentsActive : 0;
  const liveLabel =
    working > 0 ? `Live, ${working} agent${working === 1 ? '' : 's'} working now` : 'Live';

  return (
    <header className="bar" data-connection={connection}>
      <div className="bar-row">
        <Link to="/" className="bar-brand" onClick={closeMenu} aria-label="AI Watchdogs India, home">
          <WatchdogLogo className="bar-logo" />
          <span className="bar-name">
            AI Watchdogs <span className="bar-place">India</span>
          </span>
        </Link>

        <nav className="bar-nav" aria-label="Main">
          {NAV_ITEMS.map((item) => (
            <Link
              key={item.key}
              to={item.to}
              className="bar-link"
              aria-current={isHeaderNavActive(item.key, pathname) ? 'page' : undefined}
              aria-label={item.key === 'live' ? liveLabel : undefined}
            >
              {item.label}
              {item.key === 'live' && working > 0 && (
                <span className="bar-count num" aria-hidden="true">
                  {working}
                </span>
              )}
            </Link>
          ))}
        </nav>

        <div className="bar-tools">
          <ThemeToggle />
          <button type="button" className="btn is-small bar-join" onClick={onOpenJoin}>
            Lend an agent
          </button>
          <button
            type="button"
            className="bar-menu"
            aria-expanded={menuOpen}
            aria-controls={MENU_ID}
            onClick={() => setMenuOpen((v) => !v)}
          >
            {menuOpen ? 'Close' : 'Menu'}
          </button>
        </div>
      </div>

      <div
        id={MENU_ID}
        ref={menuRef}
        role="dialog"
        aria-modal={menuOpen ? true : undefined}
        aria-label="Menu"
        tabIndex={-1}
        hidden={!menuOpen}
        inert={!menuOpen}
        className="menu"
      >
        <ul className="menu-main">
          {NAV_ITEMS.map((item) => (
            <li key={item.key}>
              <Link
                to={item.to}
                onClick={closeMenu}
                aria-current={isHeaderNavActive(item.key, pathname) ? 'page' : undefined}
              >
                {item.label}
                {item.key === 'live' && working > 0 && (
                  <span className="quiet"> {working} working now</span>
                )}
              </Link>
            </li>
          ))}
        </ul>
        <ul className="menu-more">
          {MORE_ITEMS.map((item) => (
            <li key={item.to}>
              <Link
                to={item.to}
                onClick={closeMenu}
                aria-current={cleanPath === item.to ? 'page' : undefined}
              >
                {item.label}
              </Link>
            </li>
          ))}
        </ul>
        <div className="menu-foot">
          <button
            type="button"
            className="btn"
            onClick={() => {
              setMenuOpen(false);
              onOpenJoin();
            }}
          >
            Lend an agent
          </button>
          <ThemeToggle variant="compact" />
        </div>
        <ul className="menu-social">
          {OFFICIAL_SOCIALS.map((social) => (
            <li key={social.id}>
              <a
                href={social.href}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={social.ariaLabel}
                onClick={closeMenu}
              >
                <SocialIcon id={social.id} size={20} />
              </a>
            </li>
          ))}
        </ul>
      </div>
    </header>
  );
}
