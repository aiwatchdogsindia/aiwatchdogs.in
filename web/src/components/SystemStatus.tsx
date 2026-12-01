import { useEffect, useState } from 'react';

type Status = 'checking' | 'ok' | 'degraded' | 'unreachable';

const LABEL: Record<Status, string> = {
  checking: 'Checking status',
  ok: 'All systems normal.',
  degraded: 'Hub degraded.',
  unreachable: 'Hub unreachable.',
};

const RECHECK_MS = 60_000;

/**
 * Footer status line. Reads the hub's own `/health` endpoint (the same one
 * uptime monitors use) and links to it, so the line never claims more than
 * the hub reports.
 */
export function SystemStatus() {
  const [status, setStatus] = useState<Status>('checking');

  useEffect(() => {
    let cancelled = false;
    let seq = 0;
    let activeController: AbortController | null = null;

    const check = async () => {
      if (document.visibilityState === 'hidden') return;
      activeController?.abort();
      const controller = new AbortController();
      activeController = controller;
      const reqId = ++seq;
      try {
        const res = await fetch('/health', {
          headers: { Accept: 'application/json' },
          signal: controller.signal,
        });
        const body = (await res.json()) as { status?: string };
        if (!cancelled && reqId === seq) {
          setStatus(res.ok && body.status === 'ok' ? 'ok' : 'degraded');
        }
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
        if (!cancelled && reqId === seq) setStatus('unreachable');
      } finally {
        if (activeController === controller) activeController = null;
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState !== 'hidden') {
        void check();
      }
    };

    void check();
    document.addEventListener('visibilitychange', onVisibilityChange);
    const timer = window.setInterval(check, RECHECK_MS);
    return () => {
      cancelled = true;
      seq += 1;
      activeController?.abort();
      activeController = null;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.clearInterval(timer);
    };
  }, []);

  return (
    <a
      href="/health"
      target="_blank"
      rel="noopener noreferrer"
      className={`system-status system-status--${status}`}
      title="Live hub health check (/health)"
    >
      <span className="system-status-dot" aria-hidden="true" />
      <span role="status">{LABEL[status]}</span>
    </a>
  );
}
