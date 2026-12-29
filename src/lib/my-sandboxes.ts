import type { SandboxInventoryEntry, SessionRecord, WorkspaceView } from './chat-api'

export interface MySandboxSession {
  session: SessionRecord
  workspace?: WorkspaceView
}

export interface MySandbox extends SandboxInventoryEntry {
  key: string
  title: string
  sessions: NonNullable<SandboxInventoryEntry['sessions']>
}

export function groupMySandboxes(statuses: MySandboxSession[]): MySandbox[] {
  const rows = new Map<string, MySandbox>()
  const seen = new Set<string>()
  for (const { session, workspace } of statuses) {
    if (seen.has(session.id)) continue
    seen.add(session.id)
    if (workspace?.phase === 'WORKSPACE_PHASE_ABSENT' && !workspace.workspace_id && !workspace.generation) continue

    const id = workspace?.workspace_id
    const key = id ?? session.id
    const row = rows.get(key) ?? {
      key,
      title: session.title || (id ? `Workspace ${id.slice(0, 8)}` : session.id),
      workspace: workspace ?? {},
      sessions: [],
    }
    row.sessions.push({
      session_id: session.id,
      title: session.title,
      admission_closed: Boolean(workspace?.admission_closed || session.status === 'ended'),
    })
    rows.set(key, row)
  }
  return [...rows.values()]
}
