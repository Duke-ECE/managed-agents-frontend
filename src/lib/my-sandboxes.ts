import type { OwnedWorkspace, SandboxInventoryEntry, SessionRecord, WorkspaceView } from './chat-api'

export interface MySandboxSession {
  session: SessionRecord
  workspace?: WorkspaceView
}

export interface MySandbox extends SandboxInventoryEntry {
  key: string
  title: string
  sessions: (NonNullable<SandboxInventoryEntry['sessions']>[number] & { agent_id?: string; last_active?: string })[]
}

export function groupMySandboxes(statuses: MySandboxSession[], catalog: OwnedWorkspace[] = []): MySandbox[] {
  const catalogRows = new Map<string, MySandbox>()
  for (const { workspace_id: id, title } of catalog) {
    const fallback = `Project ${id.slice(0, 8)}`
    catalogRows.set(id, {
      key: id,
      title: title && title !== `Workspace ${id.slice(0, 8)}` && !title.startsWith('Chat sess-') ? title : fallback,
      workspace: { workspace_id: id },
      sessions: [],
    })
  }
  const rows = new Map<string, MySandbox>()
  const seen = new Set<string>()
  for (const { session, workspace } of statuses) {
    if (!workspace || seen.has(session.id)) continue
    seen.add(session.id)
    if (!workspace.workspace_id && !workspace.generation) continue

    const id = workspace.workspace_id
    const key = id ?? session.id
    const fallback = `Project ${key.slice(0, 8)}`
    const row: MySandbox = rows.get(key) ?? catalogRows.get(key) ?? {
      key,
      title: fallback,
      workspace,
      sessions: [],
    }
    if (!row.sessions.length) row.workspace = workspace
    if (session.title && row.title === fallback) row.title = session.title
    row.sessions.push({
      session_id: session.id,
      title: session.title,
      agent_id: session.agent_id,
      last_active: session.last_active,
      admission_closed: Boolean(workspace.admission_closed || session.status === 'ended'),
    })
    rows.set(key, row)
  }
  return [...rows.values(), ...[...catalogRows.values()].filter(project => !rows.has(project.key))]
}
