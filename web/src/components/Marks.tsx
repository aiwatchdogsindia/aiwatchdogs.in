/*
 * The marks an auditor makes on a page. They are drawn, not typed, because they carry meaning:
 * a tick is one agent getting the same answer, an empty slot is a check nobody has done yet and a
 * cross is a check that failed. Always print the matching words next to them.
 */
interface MarkProps {
  className?: string;
  size?: number;
}

const TICK_PATH =
  'M2.6 13.1c1.7-.9 3.1-.8 4.1.5l2.2 3.3C12 10.7 16 5.5 21.7 1.6c.5-.3 1 .2.7.7C17.4 8 13.8 14.3 11 21.6c-.4 1-1.7 1.1-2.3.2L2.5 14.2c-.3-.4-.3-.9.1-1.1z';

export function Tick({ className, size }: MarkProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className ? `tick ${className}` : 'tick'}
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
    >
      <path d={TICK_PATH} />
    </svg>
  );
}

export function Cross({ className, size }: MarkProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className ? `cross ${className}` : 'cross'}
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
    >
      <path d="M4.2 3.6c4.7 4.5 9.6 9.9 15.4 17M20.3 3.2C15 8.1 9.6 13.9 3.7 21" />
    </svg>
  );
}

export function EmptySlot({ className, size }: MarkProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className ? `slot ${className}` : 'slot'}
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="12" cy="12" r="8" />
    </svg>
  );
}

export function Arrow({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 20 20"
      className={className ? `icon ${className}` : 'icon'}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M3.5 10h12.5M11 5l5 5-5 5" />
    </svg>
  );
}
