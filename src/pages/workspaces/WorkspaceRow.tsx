import { ChevronDown } from 'lucide-react'
import { Link } from 'react-router-dom'
import StatusBadge from '../../components/StatusBadge'
import type { SandboxInventoryEntry } from '../../lib/chat-api'
import { sandboxMilestone, sandboxPhaseState, sandboxState } from '../../lib/sandbox-inventory'
import { workspaceLabel, workspaceRuntimeLabel } from '../../lib/workspace-status'

const formatTime = (value: string) => new Date(value).toLocaleString()
const milestoneTime = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
export const inventoryColumns = 'lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,0.8fr)_minmax(0,0.9fr)_minmax(0,1.2fr)_1rem]'

export function WorkspaceRow({ entry, ownerTitle }: { entry: SandboxInventoryEntry; ownerTitle?: string }) {
  const { workspace, sessions = [] } = entry
  const state = ownerTitle ? sandboxPhaseState(workspace) : sandboxState(entry)
  const milestone = sandboxMilestone(workspace)
  const groupLabel = ownerTitle ? (sessions.length === 1 ? 'chat' : 'chats') : (sessions.length === 1 ? 'session' : 'sessions')
  const firstSession = sessions[0]?.session_id
  const times = [
    ['Run started', entry.run_started_at],
    ['Last activity', workspace.last_activity_at],
    ['Idle threshold', workspace.idle_deadline],
    ['Last paused', entry.paused_at],
    ['Eligible for archive', workspace.sleep_deadline],
    ['Provider lease expires', ownerTitle ? undefined : workspace.lease_deadline],
    ['Last OSS save', workspace.last_saved_at],
  ] as const

  return (
    <li className="rounded-lg border border-ink-700 lg:rounded-none lg:border-0 lg:border-b lg:last:border-b-0">
      <details className="group text-sm">
        <summary className={`relative grid cursor-pointer list-none grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center gap-x-3 gap-y-2 rounded-lg px-3 py-3 text-left hover:bg-ink-800 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent lg:rounded-none lg:px-4 [&::-webkit-details-marker]:hidden ${inventoryColumns}`}>
          <span className="sr-only">{ownerTitle ? 'Project details and chats' : 'Lifecycle and sessions'}</span>
          <span className="min-w-0">
            {ownerTitle && workspace.workspace_id ? (
              <Link
                to={`/workspaces?project=${encodeURIComponent(workspace.workspace_id)}`}
                title={ownerTitle}
                onClick={(event) => event.stopPropagation()}
                className="block truncate font-medium text-ink-100 hover:text-accent hover:underline"
              >
                {ownerTitle}
              </Link>
            ) : (
              <span title={ownerTitle || entry.instance_id} className="block truncate font-medium text-ink-100">
                {ownerTitle || entry.instance_id || 'No current instance'}
              </span>
            )}
            {workspace.workspace_id && (
              <span className="block truncate font-mono text-xs text-ink-300">{ownerTitle ? 'Project' : 'Workspace'} {workspace.workspace_id.slice(0, 8)}</span>
            )}
          </span>
          <span className="min-w-0 pr-5 lg:pr-0">
            <StatusBadge status={state} label={ownerTitle ? workspaceRuntimeLabel(workspace.phase) : workspaceLabel(workspace.phase)} />
          </span>
          <span className="min-w-0">
            <span className="block text-ink-100">{sessions.length} {groupLabel}</span>
            {firstSession && (
              <span className="block truncate font-mono text-xs text-ink-300">
                {firstSession.slice(0, 13)}{sessions.length > 1 && ` +${sessions.length - 1}`}
              </span>
            )}
          </span>
          <span className="text-ink-300">
            <span className="lg:sr-only">Files · </span>{workspaceLabel(workspace.save_state)}
          </span>
          <span className={`col-span-2 min-w-0 text-ink-300 lg:col-auto ${milestone ? '' : 'hidden lg:block'}`}>
            {milestone ? (
              <>
                <span className="block text-xs">{ownerTitle && milestone.label === 'Lease expires' ? 'Runtime expires' : milestone.label}</span>
                {milestone.at && <time className="block font-medium text-ink-100" dateTime={milestone.at}>{milestoneTime.format(new Date(milestone.at))}</time>}
              </>
            ) : <span className="hidden lg:inline" aria-label="No scheduled milestone">—</span>}
          </span>
          <ChevronDown className="absolute right-3 top-3 h-4 w-4 text-ink-300 group-open:rotate-180 lg:static" aria-hidden="true" />
        </summary>
        <div className="grid gap-4 border-t border-ink-700 bg-ink-850 p-3 lg:grid-cols-2 lg:p-4">
          <dl className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)] gap-x-3 gap-y-1">
            {entry.instance_id && <><dt>Instance ID</dt><dd className="break-all font-mono">{entry.instance_id}</dd></>}
            {workspace.workspace_id && <><dt>{ownerTitle ? 'Project ID' : 'Workspace ID'}</dt><dd className="break-all font-mono">{workspace.workspace_id}</dd></>}
            {workspace.generation && <><dt>Generation</dt><dd>{workspace.generation}</dd></>}
            {workspace.policy_revision && <><dt>Policy revision</dt><dd>{workspace.policy_revision}</dd></>}
            <dt>Active tasks</dt><dd>{workspace.active_tasks ?? '0'}</dd>
            {workspace.operation_id && <><dt>Pending operation</dt><dd className="break-all font-mono">{workspace.operation_id}</dd></>}
            {times.map(([label, value]) => value && (
              <div key={label} className="contents">
                <dt>{label}</dt><dd><time dateTime={value}>{formatTime(value)}</time></dd>
              </div>
            ))}
          </dl>
          <div>
            <p className="mb-1 font-medium text-ink-100">{ownerTitle ? 'Chats' : 'Linked sessions'}</p>
            {sessions.length ? (
              <ul className="space-y-1">
                {sessions.map(session => (
                  <li key={session.session_id} className="flex flex-wrap gap-x-2">
                    {ownerTitle ? (
                      <Link to={`/chat/${encodeURIComponent(session.session_id)}`} className="min-w-0 break-words text-accent underline">
                        {session.title || session.session_id}
                      </Link>
                    ) : <span className="break-all font-mono">{session.session_id}</span>}
                    <span className="text-ink-300">{session.admission_closed ? 'Access closed' : 'Access open'}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="text-ink-300">{ownerTitle ? 'No chats linked' : 'No sessions linked'}</p>}
            {ownerTitle && workspace.workspace_id && import.meta.env.VITE_WORKSPACE_SHARING === '1' && (
              <Link
                to="/chat"
                state={{ workspace: { id: workspace.workspace_id, label: ownerTitle } }}
                className="mt-3 inline-block font-medium text-accent underline"
              >
                New chat in this project
              </Link>
            )}
          </div>
        </div>
      </details>
    </li>
  )
}
