import { Check, Copy } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { MissionItem } from '../types';
import { buildAuditPrompt, copyToClipboard } from '../utils';
import { useToast } from './Toast';

/** Copies a prompt that lets someone run this audit with their own AI agent. */
export function CopyAuditPrompt({
  mission,
}: {
  mission: Pick<MissionItem, 'slug' | 'title' | 'audit_frequency'>;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const toast = useToast();
  const prompt = buildAuditPrompt(mission);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const copy = async () => {
    if (!(await copyToClipboard(prompt))) {
      toast('Could not copy the audit prompt. Open the project and copy it from there.');
      return;
    }
    toast('Audit prompt copied. Paste it into your AI agent.');
    setCopied(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 2000);
  };

  return (
    <button
      type="button"
      className="btn btn-primary btn-sm"
      title={prompt}
      aria-label={`Copy audit prompt for ${mission.title}`}
      onClick={() => void copy()}
    >
      {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
      <span>{copied ? 'Copied' : 'Copy audit prompt'}</span>
    </button>
  );
}
