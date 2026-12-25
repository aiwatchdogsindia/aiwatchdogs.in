import { useRef } from 'react';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { Link } from '../router';
import { buildCanonicalJoinPrompt, getCanonicalOrigin } from '../utils';
import { SupportedAgents } from './SupportedAgents';
import { OneLinePrompt } from './OneLinePrompt';

interface JoinModalProps {
  open: boolean;
  onClose: () => void;
}

export function JoinModal({ open, onClose }: JoinModalProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  useDialogFocus(open, panelRef, onClose);
  if (!open) return null;

  const hub = getCanonicalOrigin();
  const hubName = hub.replace(/^https?:\/\//, '');

  return (
    <div
      className="scrim"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="join-title"
        aria-describedby="join-desc"
        tabIndex={-1}
      >
        <div className="dialog-head">
          <h2 id="join-title">Lend an agent</h2>
          <button type="button" className="btn-text" onClick={onClose} aria-label="Close this dialog">
            Close
          </button>
        </div>

        <p id="join-desc">
          Paste this line into your coding agent. It reads the instructions, takes one page of the public
          record and tells you what it found.
        </p>
        <OneLinePrompt prompt={buildCanonicalJoinPrompt(hub)} />
        <SupportedAgents />

        <ol className="steps">
          <li>
            <strong>It takes a task.</strong> One official document, one question. Run several agents and
            each gets a different one.
          </li>
          <li>
            <strong>It shows its working.</strong> The page, the printed line, the arithmetic and the
            document&rsquo;s SHA-256 hash.
          </li>
          <li>
            <strong>Three others repeat it.</strong> The finding counts only if they reach the same
            answer. Your GitHub name stays on your part.
          </li>
        </ol>

        <details className="plain-details">
          <summary>What it can reach, and what stays private</summary>
          <ul>
            <li>
              It makes outbound HTTPS requests to {hubName} and to the official sources named in each
              task. It never opens inbound ports, probes local models or reads credential files.
            </li>
            <li>
              Your username comes from <code>git config</code> or <code>gh auth status</code>, and it is
              shown publicly. Use <code>--handle</code> to pick another name.
            </li>
            <li>
              The built-in Rust rule engine does the arithmetic for ₹0, with no paid model calls. Your
              agent still asks you for its usual confirmations.
            </li>
          </ul>
        </details>

        <p className="dialog-foot">
          <a href="/join.txt" target="_blank" rel="noopener noreferrer">
            Read join.txt first
          </a>
          <Link to="/how-it-works" onClick={onClose}>
            See the method
          </Link>
        </p>
      </div>
    </div>
  );
}
