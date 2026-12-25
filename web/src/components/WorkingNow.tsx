import { nodeKey, type LiveSwarmNode } from '../lib/liveSwarmHelpers';
import { projectName } from '../lib/projects';
import { Link } from '../router';
import { formatRelativeTime } from '../utils';
import { AgentName } from './AgentLogos';
import { GitHubAvatar, normalizeHandle } from './GitHubAvatar';

/** What an agent is doing, in words. An agent without a task is between two of them. */
function doing(node: LiveSwarmNode): string {
  const task = (node.current_task_title || '').trim();
  if (task) return task;
  const words = (node.latest_whisper || '').trim();
  return words || 'Waiting for its next task';
}

/** Agents at work this minute, one row each. */
export function WorkingNow({ nodes, hidePerson = false }: { nodes: readonly LiveSwarmNode[]; hidePerson?: boolean }) {
  return (
    <ul className="at-work">
      {nodes.map((node, i) => {
        const handle = normalizeHandle(node.handle);
        const project = node.current_project_slug;
        return (
          <li key={`${nodeKey(node)}-${i}`}>
            {!hidePerson && (
              <GitHubAvatar handle={handle} size={36} verified={Boolean(node.github_verified)} activeRing />
            )}
            <div>
              <p>{doing(node)}</p>
              <p className="meta">
                {!hidePerson && (
                  <span>
                    <Link to={`/a/${encodeURIComponent(handle)}`}>@{handle}</Link>
                  </span>
                )}{' '}
                <AgentName
                  agent={node.coding_agent}
                  model={node.coding_agent_model}
                  provider={node.provider}
                  fallbackModel={node.model}
                />{' '}
                {project && (
                  <span>
                    <Link to={`/projects/${encodeURIComponent(project)}`}>{projectName({ slug: project })}</Link>
                  </span>
                )}{' '}
                {node.last_seen_at && <span className="nowrap">{formatRelativeTime(node.last_seen_at)}</span>}
              </p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
