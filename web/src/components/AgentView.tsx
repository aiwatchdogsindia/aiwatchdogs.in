import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { registerWatchdogsWebMcp, routeToMarkdownPath } from '../lib/webmcp';
import { useRouter } from '../router';

interface AgentView {
  /** True on `?view=agent`, where the page is replaced by its plain-text copy. */
  isAgentView: boolean;
  setAgentView: (on: boolean) => void;
  /** The plain-text copy of the current page, such as `/projects.md`. */
  currentMarkdownPath: string;
}

const AgentViewContext = createContext<AgentView>({
  isAgentView: false,
  setAgentView: () => {},
  currentMarkdownPath: '/index.md',
});

export const useAgentView = () => useContext(AgentViewContext);

const asksForAgentView = (search: string) => new URLSearchParams(search).get('view') === 'agent';

/** Keeps the agent view in step with the address, and offers the site's tools to browser agents. */
export function AgentViewProvider({ children }: { children: ReactNode }) {
  const { pathname, search, hash, navigate } = useRouter();
  const isAgentView = asksForAgentView(search);

  // The tools are registered once, so they read the current page from here.
  const now = useRef({ pathname, search, hash, isAgentView });
  now.current = { pathname, search, hash, isAgentView };

  const setAgentView = useCallback(
    (on: boolean) => {
      const at = now.current;
      const params = new URLSearchParams(at.search);
      if (on) params.set('view', 'agent');
      else params.delete('view');
      const query = params.toString();
      navigate(`${at.pathname || '/'}${query ? `?${query}` : ''}${at.hash}`);
    },
    [navigate],
  );

  useEffect(
    () =>
      registerWatchdogsWebMcp({
        navigate: (path) => {
          const target = new URL(path, window.location.origin);
          // An agent reading the plain-text site stays on it from page to page.
          if (now.current.isAgentView && target.origin === window.location.origin && !target.searchParams.has('view')) {
            target.searchParams.set('view', 'agent');
            navigate(`${target.pathname}${target.search}${target.hash}`);
          } else {
            navigate(path);
          }
        },
        setAgentView,
        toggleAgentView: () => setAgentView(!now.current.isAgentView),
        getAgentView: () => now.current.isAgentView,
      }),
    [navigate, setAgentView],
  );

  const value = useMemo(
    () => ({ isAgentView, setAgentView, currentMarkdownPath: routeToMarkdownPath(pathname, search) }),
    [isAgentView, setAgentView, pathname, search],
  );
  return <AgentViewContext.Provider value={value}>{children}</AgentViewContext.Provider>;
}

async function loadMarkdown(path: string, signal: AbortSignal): Promise<string> {
  const res = await fetch(path, {
    signal,
    headers: { Accept: 'text/markdown, text/plain;q=0.9, */*;q=0.1' },
  });
  if (!res.ok) throw new Error(`The hub answered ${res.status} for ${path}.`);
  const text = await res.text();
  // A server that does not know the file answers with this very site instead.
  const isHtml =
    (res.headers.get('content-type') || '').toLowerCase().includes('text/html') ||
    /^\s*(?:<!doctype\s+html|<html\b)/i.test(text);
  if (isHtml) throw new Error(`${path} is temporarily unavailable.`);
  return text;
}

/** The current page as the plain text that agents read, with nothing around it. */
export function AgentViewPanel() {
  const { setAgentView, currentMarkdownPath } = useAgentView();
  const [text, setText] = useState(`Loading ${currentMarkdownPath}…`);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAgentView(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [setAgentView]);

  useEffect(() => {
    const controller = new AbortController();
    let hasTimedOut = false;
    const timer = window.setTimeout(() => {
      hasTimedOut = true;
      controller.abort();
    }, 15_000);
    setText(`Loading ${currentMarkdownPath}…`);
    loadMarkdown(currentMarkdownPath, controller.signal)
      .then(setText, (err: unknown) => {
        if (hasTimedOut) setText(`Error: ${currentMarkdownPath} took too long to load.`);
        else if (!controller.signal.aborted) {
          setText(`Error: ${err instanceof Error ? err.message : 'the text did not load.'}`);
        }
      })
      .finally(() => window.clearTimeout(timer));
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [currentMarkdownPath]);

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="av-raw-shell"
      aria-label={`Plain text of this page, from ${currentMarkdownPath}`}
    >
      <button type="button" className="av-raw-exit" onClick={() => setAgentView(false)} title="Press Esc to go back">
        Back to the site
      </button>
      <pre className="av-raw-md">{text}</pre>
    </main>
  );
}
