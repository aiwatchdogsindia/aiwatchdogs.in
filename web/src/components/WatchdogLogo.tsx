// Bundle the tiny SVG with the versioned app so a cached /logo.svg can't outlive a redesign.
const logoUrl = new URL('/logo.svg?inline', import.meta.url).href;

export function WatchdogLogo({ className }: { className?: string }) {
  return (
    <img
      src={logoUrl}
      alt=""
      className={className ? `watchdog-logo ${className}` : 'watchdog-logo'}
      width={40}
      height={40}
    />
  );
}
