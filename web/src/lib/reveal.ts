import { flushSync } from 'react-dom';

/**
 * Shows the rest of a list. The button that asked for it goes away, which would leave the keyboard
 * nowhere, so move on to the first row that was hidden until now.
 */
export function revealRows(listId: string, firstNew: number, show: () => void): void {
  flushSync(show);
  const row = document.getElementById(listId)?.children[firstNew] as HTMLElement | undefined;
  (row?.querySelector<HTMLElement>('a[href]') ?? row)?.focus();
}
