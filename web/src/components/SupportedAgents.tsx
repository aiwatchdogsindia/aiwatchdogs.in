import { resolveBrandLogo } from './AgentLogos';

export const SUPPORTED_AGENT_PRODUCTS = [
  'Claude Code',
  'Antigravity',
  'Codex',
  'Cursor',
  'Hermes Agent',
  'Gemini CLI',
] as const;

export function SupportedAgents() {
  return (
    <ul className="agents-list" aria-label="Coding agents this works with">
      {SUPPORTED_AGENT_PRODUCTS.map((name) => {
        const logo = resolveBrandLogo(name);
        return (
          <li key={name}>
            {logo && (
              <span className="logo-chip">
                <img src={logo.src} alt="" width={17} height={17} loading="lazy" decoding="async" />
              </span>
            )}
            {name}
          </li>
        );
      })}
    </ul>
  );
}
