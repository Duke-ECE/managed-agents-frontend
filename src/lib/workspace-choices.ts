import type { OwnedWorkspace } from './chat-api'

export interface WorkspaceChoice {
  id: string
  label: string
}

type RecentWorkspaces = Record<string, { title: string; usedAt: number }>

// The manager returns these placeholder titles until the gateway has a real
// project or chat name. Prefer a non-placeholder API title over a stale
// browser-local recent label so a rename propagates to every picker.
function managerPlaceholder(id: string, title: string) {
  return !title || title === `Workspace ${id.slice(0, 8)}` || title.startsWith('Chat sess-')
}

export function workspaceChoices(items: OwnedWorkspace[], recent: RecentWorkspaces, query: string) {
  const match = query.trim().toLowerCase()
  return items.map(({ workspace_id: id, title }) => {
    const placeholder = managerPlaceholder(id, title)
    return {
      id,
      title,
      label: placeholder ? (recent[id]?.title || title) : title,
      usedAt: recent[id]?.usedAt ?? 0,
    }
  })
    .filter(item => [item.id, item.title, item.label].some(value => value.toLowerCase().includes(match)))
    .sort((left, right) => right.usedAt - left.usedAt)
}

const storageKey = (owner: string) => `polyagent:recent-workspaces:${owner}`

export function readRecentWorkspaces(owner: string): RecentWorkspaces {
  if (!owner) return {}
  try {
    return JSON.parse(localStorage.getItem(storageKey(owner)) ?? '{}') ?? {}
  } catch {
    return {}
  }
}

export function rememberWorkspace(owner: string, id: string, title: string) {
  if (!owner) return
  const recent = readRecentWorkspaces(owner)
  recent[id] = { title: title.trim() || recent[id]?.title || '', usedAt: Date.now() }
  try {
    const entries = Object.entries(recent).sort(([, a], [, b]) => b.usedAt - a.usedAt)
    localStorage.setItem(storageKey(owner), JSON.stringify(Object.fromEntries(entries.slice(0, 50))))
  } catch {
    // A workspace can still be selected if browser storage is unavailable.
  }
}
