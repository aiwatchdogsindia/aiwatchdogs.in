/** The watchdog, drawn inline so it follows the theme and can never be served stale. */
export function WatchdogLogo({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 48 48"
      className={className ? `watchdog ${className}` : 'watchdog'}
      width={40}
      height={40}
      aria-hidden="true"
      focusable="false"
    >
      <path
        className="watchdog-body"
        d="M5 4 18 13 24 13 32 17 35 23 46 26 44 33 39 36H28L24 41 6 32 10 22 6 15Z"
      />
      <path className="watchdog-body" d="M18 10 21 2 27 12Z" />
      <path className="watchdog-light" d="m21 20 10 2-2 3h-4zM8 10l8 6-4 5z" />
      <path className="watchdog-collar" d="m5 34 18 9-2 4-19-7z" />
    </svg>
  );
}
