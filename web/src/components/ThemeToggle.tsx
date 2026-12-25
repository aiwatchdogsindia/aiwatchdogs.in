import { Monitor, Moon, Sun } from 'lucide-react';
import {
  setThemePreference,
  useTheme,
  useThemePreference,
  type ThemePreference,
} from '../lib/theme';

export const THEME_CYCLE: readonly ThemePreference[] = ['light', 'dark', 'system'];

export function nextThemePreference(current: ThemePreference): ThemePreference {
  const idx = THEME_CYCLE.indexOf(current);
  return THEME_CYCLE[(idx + 1) % THEME_CYCLE.length];
}

const PREF_META: Record<
  ThemePreference,
  { name: string; nextHint: string; Icon: typeof Sun }
> = {
  light: { name: 'Light', nextHint: 'dark mode', Icon: Sun },
  dark: { name: 'Dark', nextHint: 'match device', Icon: Moon },
  system: { name: 'Match device', nextHint: 'light mode', Icon: Monitor },
};

/**
 * 3-way theme cycle (Light → Dark → Match device) aligned with footer ThemeSwitcher
 * so clicking the header toggle never silently discards a 'system' preference.
 * `compact` adds a text label for the mobile menu.
 */
export function ThemeToggle({ variant = 'header' }: { variant?: 'header' | 'compact' }) {
  const preference = useThemePreference();
  const resolvedTheme = useTheme();
  const { name, nextHint, Icon } = PREF_META[preference];
  const nextPref = nextThemePreference(preference);
  const currentSummary =
    preference === 'system' ? `${name} (${resolvedTheme})` : name;
  const compactLabel =
    preference === 'system' ? `Theme: Auto (${resolvedTheme})` : `Theme: ${name}`;
  const ariaLabel = `${variant === 'compact' ? compactLabel : `Theme: ${currentSummary}`}. Switch to ${nextHint}`;

  return (
    <button
      type="button"
      className={variant === 'compact' ? 'theme-toggle is-wide' : 'theme-toggle'}
      data-theme-preference={preference}
      aria-label={ariaLabel}
      title={variant === 'header' ? `${currentSummary}. Click for ${nextHint}` : undefined}
      onClick={() => setThemePreference(nextPref)}
    >
      <Icon size={variant === 'compact' ? 16 : 19} aria-hidden="true" />
      {variant === 'compact' ? <span>{compactLabel}</span> : null}
    </button>
  );
}
