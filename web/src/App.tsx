import { Suspense, lazy, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AgentViewPanel, AgentViewProvider, useAgentView } from './components/AgentView';
import { BackToTop } from './components/BackToTop';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Footer } from './components/Footer';
import { Header } from './components/Header';
import { ToastProvider } from './components/Toast';
import { useHub } from './hooks/useHub';
import { useScrollMemory } from './hooks/useScrollMemory';
import { initAnalytics } from './lib/analytics';
import { resolveRoute, resolveRouteMeta } from './lib/routeMeta';
import { HomePage } from './pages/HomePage';
import { NotFoundPage } from './pages/NotFoundPage';
import { RouterProvider, useRouter } from './router';

const FindingsPage = lazy(() => import('./pages/FindingsPage').then((m) => ({ default: m.FindingsPage })));
const FindingPage = lazy(() => import('./pages/FindingPage').then((m) => ({ default: m.FindingPage })));
const ProjectsPage = lazy(() => import('./pages/ProjectsPage').then((m) => ({ default: m.ProjectsPage })));
const ProjectPage = lazy(() => import('./pages/ProjectPage').then((m) => ({ default: m.ProjectPage })));
const PeoplePage = lazy(() => import('./pages/PeoplePage').then((m) => ({ default: m.PeoplePage })));
const PersonPage = lazy(() => import('./pages/PersonPage').then((m) => ({ default: m.PersonPage })));
const LivePage = lazy(() => import('./pages/LivePage').then((m) => ({ default: m.LivePage })));
const GraveyardPage = lazy(() => import('./pages/GraveyardPage').then((m) => ({ default: m.GraveyardPage })));
const ReleasesPage = lazy(() => import('./pages/ReleasesPage').then((m) => ({ default: m.ReleasesPage })));
const ChangelogPage = lazy(() => import('./pages/ChangelogPage').then((m) => ({ default: m.ChangelogPage })));
const BriefPage = lazy(() => import('./pages/BriefPage').then((m) => ({ default: m.BriefPage })));
const MethodPage = lazy(() => import('./pages/MethodPage').then((m) => ({ default: m.MethodPage })));
const MoneyPage = lazy(() => import('./pages/MoneyPage').then((m) => ({ default: m.MoneyPage })));
const JoinModal = lazy(() => import('./components/JoinModal').then((m) => ({ default: m.JoinModal })));

/** Reload once when a deploy has removed the file a page needs. theme-init.js guards the first load. */
function useStaleBuildReload(): void {
  useEffect(() => {
    const onPreloadError = (event: Event) => {
      event.preventDefault();
      try {
        const key = 'aw.staleReload';
        const last = Number(window.sessionStorage.getItem(key) || 0);
        if (Date.now() - last < 60_000) return;
        window.sessionStorage.setItem(key, String(Date.now()));
      } catch {
        return;
      }
      window.location.reload();
    };
    window.addEventListener('vite:preloadError', onPreloadError);
    return () => window.removeEventListener('vite:preloadError', onPreloadError);
  }, []);
}

function setHeadTag(selector: string, attribute: string, value: string): void {
  document.querySelector?.(selector)?.setAttribute(attribute, value);
}

function PageLoading() {
  return (
    <div className="wrap band page-loading" role="status">
      <span className="sr-only">Loading</span>
      <span className="ruled" />
      <span className="ruled" />
      <span className="ruled" />
    </div>
  );
}

function AppShell() {
  const { pathname, search, hash, navigate } = useRouter();
  const { isAgentView } = useAgentView();
  const cleanPath = pathname.replace(/\/+$/, '') || '/';
  const route = useMemo(() => resolveRoute(cleanPath, search), [cleanPath, search]);
  const routeKey = route.name === 'finding' ? `/findings/${route.id}` : cleanPath;
  const isLiveRoute = route.name === 'home' || route.name === 'live';

  const hub = useHub(isLiveRoute, routeKey);
  const { head, refreshTick } = hub;
  const [joinOpen, setJoinOpen] = useState(false);
  const [joinSeq, setJoinSeq] = useState(0);
  /** Title a page found out for itself, such as a finding's headline. */
  const [ownTitle, setOwnTitle] = useState<{ key: string; title: string } | null>(null);

  useScrollMemory();
  useStaleBuildReload();
  useEffect(() => {
    initAnalytics();
  }, []);

  // Old links opened a finding on top of another page. Send them to the finding's own address.
  const isOldFindingLink = route.name === 'finding' && new URLSearchParams(search).has('finding');
  useEffect(() => {
    if (!isOldFindingLink) return;
    const rest = new URLSearchParams(search);
    rest.delete('finding');
    const keep = rest.get('view') === 'agent' ? '?view=agent' : '';
    navigate(`${routeKey}${keep}${hash}`, { replace: true });
  }, [isOldFindingLink, navigate, routeKey, search, hash]);

  const missions = head?.missions;
  useEffect(() => {
    const meta = resolveRouteMeta(cleanPath, search, missions);
    const title = ownTitle?.key === routeKey ? `${ownTitle.title} — AI Watchdogs India` : meta.title;
    document.title = title;
    setHeadTag('link[rel="canonical"]', 'href', meta.canonicalUrl);
    setHeadTag('meta[name="description"]', 'content', meta.description);
    setHeadTag('meta[property="og:title"]', 'content', title);
    setHeadTag('meta[property="og:description"]', 'content', meta.description);
    setHeadTag('meta[property="og:url"]', 'content', meta.canonicalUrl);
    setHeadTag('meta[name="twitter:title"]', 'content', title);
    setHeadTag('meta[name="twitter:description"]', 'content', meta.description);
    setHeadTag('link[rel="alternate"][type="text/markdown"]', 'href', meta.markdownHref);
  }, [cleanPath, search, missions, ownTitle, routeKey]);

  const openJoin = useCallback(() => {
    setJoinSeq((n) => n + 1);
    setJoinOpen(true);
  }, []);
  const closeJoin = useCallback(() => setJoinOpen(false), []);
  const handleTitle = useCallback((title: string) => setOwnTitle({ key: routeKey, title }), [routeKey]);

  if (isAgentView) return <AgentViewPanel />;

  let page: ReactNode;
  switch (route.name) {
    case 'home':
      page = <HomePage hub={hub} />;
      break;
    case 'findings':
      page = <FindingsPage missions={missions} refreshTick={refreshTick} />;
      break;
    case 'finding':
      page = <FindingPage key={route.id} id={route.id} onTitle={handleTitle} refreshTick={refreshTick} />;
      break;
    case 'projects':
      page = <ProjectsPage missions={missions} error={hub.headError} refreshTick={refreshTick} />;
      break;
    case 'project':
      page = <ProjectPage key={route.slug} slug={route.slug} onTitle={handleTitle} refreshTick={refreshTick} />;
      break;
    case 'people':
      page = <PeoplePage refreshTick={refreshTick} />;
      break;
    case 'person':
      page = <PersonPage key={route.handle} handle={route.handle} refreshTick={refreshTick} />;
      break;
    case 'live':
      page = <LivePage hub={hub} onOpenJoin={openJoin} />;
      break;
    case 'graveyard':
      page = <GraveyardPage refreshTick={refreshTick} retracted={hub.head?.disposition.retracted} />;
      break;
    case 'releases':
      page = <ReleasesPage refreshTick={refreshTick} />;
      break;
    case 'changelog':
      page = <ChangelogPage />;
      break;
    case 'brief':
      page = <BriefPage missions={missions} counts={hub.head?.disposition} />;
      break;
    case 'method':
      page = <MethodPage />;
      break;
    case 'ledger':
    case 'sponsors':
    case 'back':
      page = <MoneyPage key={route.name} mode={route.name} onOpenJoin={openJoin} />;
      break;
    default:
      page = <NotFoundPage path={cleanPath} />;
  }

  return (
    <div className="app">
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>
      <Header onOpenJoin={openJoin} agentsActive={hub.workingNow} connection={hub.status} />

      {hub.headError && (
        <div className="offline" role="alert">
          <div className="offline-row">
            <span>
              The hub is not answering, so some numbers on this page may be missing or old. (
              {hub.headError.replace(/\.$/, '')})
            </span>
            <button type="button" onClick={hub.refresh}>
              Try again
            </button>
          </div>
        </div>
      )}

      <main id="main-content" className="app-main" tabIndex={-1}>
        <ErrorBoundary resetKey={routeKey} inline label="this page">
          <Suspense fallback={<PageLoading />}>{page}</Suspense>
        </ErrorBoundary>
      </main>

      <Footer agentsActive={hub.workingNow} verifiedCount={hub.verifiedCount} onOpenJoin={openJoin} />
      <BackToTop hidden={joinOpen} />

      {joinOpen && (
        <ErrorBoundary resetKey={`join-${joinSeq}`} overlay label="the join dialog" onDismiss={closeJoin}>
          <Suspense fallback={null}>
            <JoinModal open={joinOpen} onClose={closeJoin} />
          </Suspense>
        </ErrorBoundary>
      )}
    </div>
  );
}

export function App() {
  return (
    <RouterProvider>
      <ToastProvider>
        <AgentViewProvider>
          <AppShell />
        </AgentViewProvider>
      </ToastProvider>
    </RouterProvider>
  );
}

export default App;
