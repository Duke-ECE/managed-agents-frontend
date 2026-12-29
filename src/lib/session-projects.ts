/** Per-owner session → project mapping cached for instant chat grouping. */
export const SESSION_PROJECTS_CACHE_PREFIX = 'managed-agents-chat-projects:v1:'

export type SessionProject = { id: string; title: string }

function parseSessionProjects(raw: string | null): Record<string, SessionProject> | null {
  try {
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    const mapping: Record<string, SessionProject> = {}
    for (const [sessionId, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue
      const project = value as { id?: unknown; title?: unknown }
      if (typeof project.id === 'string' && typeof project.title === 'string') {
        mapping[sessionId] = { id: project.id, title: project.title }
      }
    }
    return mapping
  } catch {
    return null
  }
}

export function readCachedSessionProjects(owner: string): Record<string, SessionProject> | null {
  try {
    return parseSessionProjects(localStorage.getItem(SESSION_PROJECTS_CACHE_PREFIX + owner))
  } catch {
    return null
  }
}

export function writeCachedSessionProjects(owner: string, mapping: Record<string, SessionProject>) {
  try {
    localStorage.setItem(SESSION_PROJECTS_CACHE_PREFIX + owner, JSON.stringify(mapping))
  } catch {
    // Grouping cache is optional when storage is unavailable.
  }
}

/** Apply a project rename to every cached owner mapping in this browser. */
export function updateCachedSessionProjectTitles(projectId: string, title: string) {
  try {
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index)
      if (!key?.startsWith(SESSION_PROJECTS_CACHE_PREFIX)) continue
      const mapping = parseSessionProjects(localStorage.getItem(key))
      if (!mapping) continue
      let changed = false
      for (const [sessionId, project] of Object.entries(mapping)) {
        if (project.id === projectId && project.title !== title) {
          mapping[sessionId] = { ...project, title }
          changed = true
        }
      }
      if (changed) localStorage.setItem(key, JSON.stringify(mapping))
    }
  } catch {
    // Grouping cache is optional when storage is unavailable.
  }
}
