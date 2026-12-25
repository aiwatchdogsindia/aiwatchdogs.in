import { useEffect, useRef, useState } from 'react';
import { copyToClipboard } from '../utils';
import { Tick } from './Marks';
import { useToast } from './Toast';

interface OneLinePromptProps {
  /** The line a contributor pastes into their coding agent. */
  prompt: string;
  /** Visible label on the copy button. */
  copyLabel?: string;
  /** Toast shown once the line is on the clipboard. */
  toastMessage?: string;
  ariaLabel?: string;
  className?: string;
}

/**
 * The line itself, shown in full with a copy button, so people can read exactly what they are
 * about to hand to their agent.
 */
export function OneLinePrompt({
  prompt,
  copyLabel = 'Copy line',
  toastMessage = 'Line copied. Paste it into your coding agent.',
  ariaLabel,
  className,
}: OneLinePromptProps) {
  const [copied, setCopied] = useState(false);
  const toast = useToast();
  const timerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  const handleCopy = async () => {
    const ok = await copyToClipboard(prompt);
    if (!mountedRef.current) return;
    if (!ok) {
      toast('Could not copy. Select the line and copy it yourself.');
      return;
    }
    setCopied(true);
    toast(toastMessage);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      if (mountedRef.current) setCopied(false);
    }, 2000);
  };

  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const handleShare = async () => {
    if (!canShare) return;
    try {
      await navigator.share({ title: 'AI Watchdogs India', text: prompt });
    } catch {
      // The person closed the share sheet.
    }
  };

  return (
    <div className={['oneline', className].filter(Boolean).join(' ')}>
      <code className="oneline-text">{prompt}</code>
      <div className="oneline-actions">
        <button
          type="button"
          className="oneline-copy"
          data-copied={copied ? 'true' : undefined}
          aria-label={copied ? 'Copied' : ariaLabel}
          onClick={() => void handleCopy()}
        >
          {copied && <Tick />}
          <span aria-live="polite">{copied ? 'Copied' : copyLabel}</span>
        </button>
        {canShare && (
          <button type="button" className="oneline-send" onClick={() => void handleShare()}>
            Send to another device
          </button>
        )}
      </div>
    </div>
  );
}
