import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react'
import { ChevronRight, CircleStop, Folder, MessageSquarePlus, MessageSquare, MoreHorizontal, Pencil, Search, Sparkles, Trash2 } from 'lucide-react'
import ConfirmDialog from '../../components/ConfirmDialog'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'
import { cn, timeAgo } from '../../utils/format'
import { chatTitle } from '../../lib/chat-title'
import type { SessionRecord } from '../../lib/chat-api'

/**
 * ChatGPT-style session rail inside the chat page. Sessions come from the
 * real backend (GET /api/sessions, paginated): active ones first, then
 * ended, newest activity first within each group. When the owner mapping is
 * available, chats bound to a project are grouped under Projects; the rest
 * stay in Recents. A search box filters the loaded sessions client-side;
 * "Load more" appends the next page. The chat action menu offers rename, title
 * regeneration, end, and confirmed deletion. Project rows toggle in
 * place and expose an inline display-name editor.
 */
export default function ChatSidebar({
  sessions,
  error,
  activeId,
  titles,
  sessionProjects,
  projectsPending,
  hasMore,
  loadingMore,
  onNew,
  onNewInProject,
  onSelect,
  onEnd,
  onRename,
  onRegenerateTitle,
  onRenameProject,
  onDelete,
  onLoadMore,
  onPrefetchSession,
}: {
  /** null while the first load is in flight */
  sessions: SessionRecord[] | null
  error: string | null
  activeId: string | null
  /** session id → short label derived from its first user message */
  titles: Record<string, string>
  /** session id → project grouping metadata; null keeps the flat list */
  sessionProjects: Record<string, { id: string; title: string }> | null
  /** true while the project mapping is still loading and no cached copy exists */
  projectsPending: boolean
  /** older sessions exist server-side beyond the loaded pages */
  hasMore: boolean
  loadingMore: boolean
  onNew: () => void
  /** start a new chat preselecting this project */
  onNewInProject: (id: string, title: string) => void
  onSelect: (id: string) => void
  onEnd: (id: string) => void
  /** rename; an empty title is a no-op and never reaches here */
  onRename: (id: string, title: string) => void
  onRegenerateTitle: (id: string) => Promise<void>
  /** rename a project; an empty title is a no-op and never reaches here */
  onRenameProject: (id: string, title: string) => void
  /** hard-delete (purge) after the danger confirmation */
  onDelete: (id: string) => void
  onLoadMore: () => void
  /** hover warmup for the transcript cache; best-effort */
  onPrefetchSession?: (id: string) => void
}) {
  const [query, setQuery] = useState('')
  const [generatingTitleFor, setGeneratingTitleFor] = useState<string | null>(null)
  const [titleError, setTitleError] = useState<string | null>(null)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [purgeTarget, setPurgeTarget] = useState<SessionRecord | null>(null)
  const [expandedProjects, setExpandedProjects] = useState<Set<string>>(() => new Set())
  const [renamingProjectId, setRenamingProjectId] = useState<string | null>(null)
  const [projectRenameDraft, setProjectRenameDraft] = useState('')
  const [sessionMenu, setSessionMenu] = useState<{ session: SessionRecord; top: number; right: number } | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const menuTriggerRef = useRef<HTMLButtonElement | null>(null)

  const sorted = [...(sessions ?? [])].sort((a, b) => {
    if ((a.status === 'active') !== (b.status === 'active')) return a.status === 'active' ? -1 : 1
    const at = new Date(a.last_active || a.created_at).getTime()
    const bt = new Date(b.last_active || b.created_at).getTime()
    return bt - at
  })

  const q = query.trim().toLowerCase()
  const visible = q
    ? sorted.filter((s) => {
        const label = chatTitle(s.id, s.title, titles[s.id]).toLowerCase()
        return label.includes(q) || s.id.toLowerCase().includes(q)
      })
    : sorted

  const generateTitle = async (id: string) => {
    if (generatingTitleFor) return
    closeSessionMenu()
    setTitleError(null)
    setGeneratingTitleFor(id)
    try {
      await onRegenerateTitle(id)
    } catch (error) {
      setTitleError(error instanceof Error ? error.message : 'Unable to regenerate the title.')
    } finally {
      setGeneratingTitleFor(null)
    }
  }

  const startRename = (s: SessionRecord) => {
    setRenameDraft(s.title?.trim() || titles[s.id]?.trim() || '')
    setRenamingId(s.id)
  }

  const commitRename = (sid: string) => {
    const title = renameDraft.trim()
    setRenamingId(null)
    if (title) onRename(sid, title) // empty = no-op
  }

  const startProjectRename = (group: { id: string; title: string }) => {
    setProjectRenameDraft(group.title)
    setRenamingProjectId(group.id)
  }

  const commitProjectRename = (id: string) => {
    const title = projectRenameDraft.trim()
    setRenamingProjectId(null)
    if (title) onRenameProject(id, title)
  }

  const toggleProject = (id: string) => {
    setExpandedProjects((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const openSessionMenu = (event: ReactMouseEvent<HTMLButtonElement>, session: SessionRecord) => {
    if (sessionMenu?.session.id === session.id) {
      setSessionMenu(null)
      return
    }
    const rect = event.currentTarget.getBoundingClientRect()
    const menuHeight = session.status === 'active' ? 140 : 104
    const opensAbove = rect.bottom + 4 + menuHeight > window.innerHeight
    menuTriggerRef.current = event.currentTarget
    setSessionMenu({
      session,
      top: opensAbove ? rect.top - menuHeight - 4 : rect.bottom + 4,
      right: Math.max(8, window.innerWidth - rect.right),
    })
  }

  const closeSessionMenu = () => setSessionMenu(null)

  useEffect(() => {
    if (!sessionMenu) return
    const onPointerDown = (event: PointerEvent) => {
      if (!(event.target instanceof Node)) return
      if (menuRef.current?.contains(event.target) || menuTriggerRef.current?.contains(event.target)) return
      setSessionMenu(null)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setSessionMenu(null)
      menuTriggerRef.current?.focus()
    }
    const onViewportChange = () => setSessionMenu(null)
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    window.addEventListener('resize', onViewportChange)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('resize', onViewportChange)
    }
  }, [sessionMenu])

  const projectGroups: Array<{ id: string; title: string; sessions: SessionRecord[]; latest: number }> = []
  const byProject = new Map<string, { id: string; title: string; sessions: SessionRecord[]; latest: number }>()
  if (sessionProjects) {
    for (const session of visible) {
      const project = sessionProjects[session.id]
      if (!project) continue
      let group = byProject.get(project.id)
      if (!group) {
        group = { ...project, sessions: [], latest: 0 }
        byProject.set(project.id, group)
        projectGroups.push(group)
      }
      group.sessions.push(session)
      const timestamp = new Date(session.last_active || session.created_at).getTime()
      if (timestamp > group.latest) group.latest = timestamp
    }
    projectGroups.sort((a, b) => b.latest - a.latest)
  }
  const ungrouped = sessionProjects ? visible.filter((session) => !sessionProjects[session.id]) : visible

  const renderSession = (s: SessionRecord) => {
    const active = s.id === activeId
    const renaming = renamingId === s.id
    const label = chatTitle(s.id, s.title, titles[s.id])
    const ended = s.status !== 'active'
    const rowTitle = `${label} · ${timeAgo(s.last_active || s.created_at)}${ended ? ' · ended' : ''}`
    return (
      <div
        key={s.id}
        onMouseEnter={() => onPrefetchSession?.(s.id)}
        className={cn(
          'group relative flex items-center rounded-lg transition-colors',
          active ? 'bg-ink-500/[0.10]' : 'hover:bg-ink-500/[0.07]',
        )}
      >
        {renaming ? (
          <Input
            type="text"
            autoFocus
            value={renameDraft}
            aria-label={`Chat name for ${label}`}
            onChange={(e) => setRenameDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitRename(s.id)
              else if (e.key === 'Escape') setRenamingId(null)
            }}
            onBlur={() => commitRename(s.id)}
            className="mx-2 my-0.5 h-7 min-w-0 flex-1 border-accent px-2 text-[12px]"
          />
        ) : (
          <button
            type="button"
            onClick={() => onSelect(s.id)}
            title={rowTitle}
            className="flex h-8 min-w-0 flex-1 items-center gap-2 pl-3 pr-10 text-left"
          >
            <div className={cn('min-w-0 flex-1 truncate text-[12px] font-medium', active ? 'text-ink-50' : 'text-ink-200')}>
              {label}
            </div>
            {ended && (
              <span className="shrink-0 rounded border border-ink-700 px-1 text-[9px] uppercase text-ink-500">ended</span>
            )}
          </button>
        )}
        {!renaming && (
          <div className="absolute inset-y-0 right-0 flex items-center rounded-r-lg pr-2 transition-opacity lg:pointer-events-none lg:opacity-0 lg:group-hover:pointer-events-auto lg:group-hover:opacity-100 lg:focus-within:pointer-events-auto lg:focus-within:opacity-100">
            <button
              type="button"
              title="More chat actions"
              aria-label={`More actions for ${label}`}
              aria-haspopup="menu"
              aria-expanded={sessionMenu?.session.id === s.id}
              onClick={(event) => openSessionMenu(event, s)}
              className="flex h-7 w-7 items-center justify-center rounded-md text-ink-500 transition-all hover:bg-ink-500/[0.10] hover:text-ink-200"
            >
              <MoreHorizontal className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>
    )
  }

  return (
    <aside id="chat-sessions" aria-label="Chats" className="flex h-full w-full shrink-0 flex-col overflow-hidden border-r border-ink-800 bg-ink-900">
      <div className="space-y-2 p-3">
        {generatingTitleFor && <p role="status" className="text-xs text-ink-400">Generating chat title…</p>}
        {titleError && <p role="alert" className="text-xs text-bad">{titleError}</p>}
        <Button
          type="button"
          variant="outline"
          onClick={onNew}
          className="w-full justify-start"
        >
          <MessageSquarePlus className="h-3.5 w-3.5" /> New chat
        </Button>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-500" />
          <Input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search chats…"
            className="h-8 pl-8 pr-2 text-[12px]"
          />
        </div>
      </div>

      <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-2" onScroll={closeSessionMenu}>
        {(sessions === null || projectsPending) && !error && (
          <div className="space-y-2 px-1 pt-1">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="animate-pulse rounded-lg bg-ink-800" style={{ height: 44 }} />
            ))}
          </div>
        )}

        {error && (
          <p className="px-2 pt-2 text-[12px] leading-relaxed text-bad">Failed to load sessions: {error}</p>
        )}

        {sessions !== null && !projectsPending && !error && visible.length === 0 && !q && (
          <div className="flex flex-col items-center px-4 pt-10 text-center">
            <MessageSquare className="mb-2 h-4 w-4 text-ink-500" />
            <p className="text-[12px] leading-relaxed text-ink-500">No chats yet — send a message to start one.</p>
          </div>
        )}

        {sessions !== null && !projectsPending && !error && visible.length === 0 && q && (
          <p className="px-2 pt-4 text-center text-[12px] text-ink-500">No chats match “{query.trim()}”.</p>
        )}

        {sessions !== null && !projectsPending && !error && visible.length > 0 && (
          sessionProjects ? (
            <>
              {projectGroups.length > 0 && (
                <section aria-label="Projects">
                  <div className="px-3 pb-1 pt-3 text-[11px] font-medium text-ink-500">Projects</div>
                  {projectGroups.map((group) => {
                    const expanded = q !== '' || expandedProjects.has(group.id)
                    const renaming = renamingProjectId === group.id
                    return (
                      <div key={group.id} className="mb-1">
                        {renaming ? (
                          <div className="flex h-9 items-center gap-1.5 rounded-lg px-3">
                            <Folder className="h-3.5 w-3.5 shrink-0 text-ink-400" aria-hidden="true" />
                            <Input
                              type="text"
                              autoFocus
                              value={projectRenameDraft}
                              maxLength={120}
                              aria-label={`Project name for ${group.title}`}
                              onChange={(e) => setProjectRenameDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') commitProjectRename(group.id)
                                else if (e.key === 'Escape') setRenamingProjectId(null)
                              }}
                              onBlur={() => commitProjectRename(group.id)}
                              className="h-7 min-w-0 flex-1 border-accent px-2 text-[12px]"
                            />
                          </div>
                        ) : (
                          <div className="group/project relative flex items-center">
                            <button
                              type="button"
                              aria-expanded={expanded}
                              title={expanded ? `Collapse ${group.title}` : `Expand ${group.title}`}
                              onClick={() => toggleProject(group.id)}
                              className="flex h-9 min-w-0 flex-1 items-center gap-1.5 rounded-lg px-3 text-left text-[12px] font-medium text-ink-300 transition-colors hover:bg-ink-500/[0.07] hover:text-ink-100"
                            >
                              <ChevronRight
                                className={cn(
                                  'h-3.5 w-3.5 shrink-0 text-ink-500 transition-transform',
                                  expanded && 'rotate-90',
                                )}
                                aria-hidden="true"
                              />
                              <Folder className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              <span className="min-w-0 flex-1 truncate" title={group.title}>{group.title}</span>
                              <span className="shrink-0 text-[10px] font-normal text-ink-600 transition-opacity group-hover/project:opacity-0">
                                {group.sessions.length}
                              </span>
                            </button>
                            <div className="pointer-events-none absolute inset-y-0 right-2 flex items-center gap-0.5 rounded-r-lg bg-gradient-to-l from-ink-900 via-ink-900/95 to-transparent pl-6 opacity-0 transition-opacity group-hover/project:pointer-events-auto group-hover/project:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100">
                              <button
                                type="button"
                                aria-label={`New chat in ${group.title}`}
                                title="New chat in this project"
                                onClick={() => onNewInProject(group.id, group.title)}
                                className="flex h-6 w-6 items-center justify-center rounded-md text-ink-500 transition-all hover:bg-ink-500/[0.10] hover:text-ink-200"
                              >
                                <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                aria-label={`Rename project ${group.title}`}
                                title="Rename project"
                                onClick={() => startProjectRename(group)}
                                className="flex h-6 w-6 items-center justify-center rounded-md text-ink-500 transition-all hover:bg-ink-500/[0.10] hover:text-ink-200"
                              >
                                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            </div>
                          </div>
                        )}
                        {expanded && !renaming && (
                          <div className="space-y-0.5 pb-1 pl-10">
                            {group.sessions.map(renderSession)}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </section>
              )}
              {ungrouped.length > 0 && (
                <section aria-label="Recent chats">
                  <div className="px-3 pb-1 pt-3 text-[11px] font-medium text-ink-500">Recents</div>
                  <div className="space-y-0.5">{ungrouped.map(renderSession)}</div>
                </section>
              )}
            </>
          ) : (
            visible.map(renderSession)
          )
        )}

        {hasMore && !error && !projectsPending && (
          <button
            type="button"
            disabled={loadingMore}
            onClick={onLoadMore}
            className="mt-1 flex h-8 w-full items-center justify-center rounded-lg border border-ink-700 text-[12px] text-ink-400 transition-colors hover:bg-ink-500/[0.07] hover:text-ink-200 disabled:opacity-50"
          >
            {loadingMore ? 'Loading…' : 'Load more'}
          </button>
        )}
      </div>

      {sessionMenu && (
        <div
          ref={menuRef}
          role="menu"
          aria-label={`Actions for ${chatTitle(sessionMenu.session.id, sessionMenu.session.title, titles[sessionMenu.session.id])}`}
          className="fixed z-50 min-w-[150px] rounded-lg border border-ink-700 bg-ink-900 p-1 text-[12px] shadow-float"
          style={{ top: sessionMenu.top, right: sessionMenu.right }}
        >
          <button
            type="button"
            role="menuitem"
            disabled={generatingTitleFor === sessionMenu.session.id}
            onClick={() => { closeSessionMenu(); startRename(sessionMenu.session) }}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-ink-200 transition-colors hover:bg-ink-500/[0.10] disabled:opacity-50"
          >
            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
            Rename
          </button>
          <button
            type="button"
            role="menuitem"
            autoFocus
            disabled={generatingTitleFor !== null}
            onClick={() => { void generateTitle(sessionMenu.session.id) }}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-ink-200 transition-colors hover:bg-ink-500/[0.10] disabled:opacity-50"
          >
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            Regenerate title
          </button>
          {sessionMenu.session.status === 'active' && (
            <button
              type="button"
              role="menuitem"
              onClick={() => { closeSessionMenu(); onEnd(sessionMenu.session.id) }}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-ink-200 transition-colors hover:bg-ink-500/[0.10] hover:text-warn"
            >
              <CircleStop className="h-3.5 w-3.5" aria-hidden="true" />
              End chat
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            onClick={() => { closeSessionMenu(); setPurgeTarget(sessionMenu.session) }}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-bad transition-colors hover:bg-bad-soft"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            Delete permanently
          </button>
        </div>
      )}

      <ConfirmDialog
        open={purgeTarget !== null}
        danger
        title="Delete this chat permanently?"
        message={`“${purgeTarget ? chatTitle(purgeTarget.id, purgeTarget.title, titles[purgeTarget.id]) : ''}” and its entire transcript will be deleted. This cannot be undone.`}
        confirmLabel="Delete permanently"
        onConfirm={() => {
          if (purgeTarget) onDelete(purgeTarget.id)
          setPurgeTarget(null)
        }}
        onCancel={() => setPurgeTarget(null)}
      />
    </aside>
  )
}
