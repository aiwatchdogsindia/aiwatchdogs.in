import { ArrowUp } from 'lucide-react';
import { useEffect, useState } from 'react';

interface BackToTopProps {
  /** Hide when a modal or drawer overlay is open so it never overlaps overlay actions. */
  hidden?: boolean;
}

const SHOW_AFTER_PX = 900;

export function BackToTop({ hidden = false }: BackToTopProps) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let rafId: number | null = null;
    const update = () => {
      rafId = null;
      const next = window.scrollY > SHOW_AFTER_PX;
      setVisible((prev) => (prev === next ? prev : next));
    };
    const onScroll = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(update);
    };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, []);

  if (hidden || !visible) return null;

  const handleClick = () => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: prefersReduced ? 'auto' : 'smooth' });
  };

  return (
    <button
      type="button"
      className="back-to-top-btn"
      aria-label="Back to top"
      title="Back to top"
      onClick={handleClick}
    >
      <ArrowUp size={18} aria-hidden="true" />
      <span className="back-to-top-label">Top</span>
    </button>
  );
}
