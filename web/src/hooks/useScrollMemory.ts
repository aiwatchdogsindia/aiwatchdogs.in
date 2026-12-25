import { useEffect } from 'react';

const RESTORE_FOR_MS = 1500;

function here(): string {
  return window.location.pathname + window.location.search;
}

/**
 * Puts the reader back where they were when they press Back. The browser tries to do this itself,
 * but gives up when a list is still loading, so remember the position and wait for the page to be
 * tall enough. Any scroll, touch or key press from the reader wins.
 */
export function useScrollMemory(): void {
  useEffect(() => {
    const positions = new Map<string, number>();
    let frame = 0;
    let isRestoring = false;
    if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual';

    const stop = () => {
      isRestoring = false;
      window.cancelAnimationFrame(frame);
    };
    const onScroll = () => {
      if (!isRestoring) positions.set(here(), window.scrollY);
    };
    const onPop = () => {
      stop();
      // The router scrolls to an anchor by itself.
      if (window.location.hash) return;
      const wanted = positions.get(here()) ?? 0;
      const startedAt = performance.now();
      isRestoring = true;
      const step = () => {
        if (!isRestoring) return;
        const room = document.documentElement.scrollHeight - window.innerHeight;
        window.scrollTo({ top: Math.min(wanted, Math.max(room, 0)), behavior: 'instant' as ScrollBehavior });
        if (room >= wanted || performance.now() - startedAt > RESTORE_FOR_MS) {
          stop();
          return;
        }
        frame = window.requestAnimationFrame(step);
      };
      frame = window.requestAnimationFrame(step);
    };
    // Leaving for another site or reloading: the browser's own memory works there.
    const onPageHide = () => {
      if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'auto';
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('popstate', onPop);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('wheel', stop, { passive: true });
    window.addEventListener('touchstart', stop, { passive: true });
    window.addEventListener('keydown', stop);
    return () => {
      stop();
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('wheel', stop);
      window.removeEventListener('touchstart', stop);
      window.removeEventListener('keydown', stop);
    };
  }, []);
}
