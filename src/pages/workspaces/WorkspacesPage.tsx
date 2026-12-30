import { useEffect, useState } from 'react'
import { ArrowDown, Bot, ChevronRight, Folder, FolderOpen, MessageSquare, Pencil, Plus, RefreshCw, Search } from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import { Card, PageHeader, Skeleton } from '../../components/Primitives'
import StatusBadge from '../../components/StatusBadge'
import { Select } from '../../components/ui/select'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'
import { getWorkspace, listAgents, listOwnedWorkspaces, listSessions, renameWorkspace, type OwnedWorkspace } from '../../lib/chat-api'
import { groupMySandboxes, type MySandboxSession } from '../../lib/my-sandboxes'
import { updateCachedSessionProjectTitles } from '../../lib/session-projects'
import { sandboxPhaseState } from '../../lib/sandbox-inventory'
import { workspaceLabel, workspaceRuntimeLabel } from '../../lib/workspace-status'
import { cn } from '../../utils/format'

const pageSize = 12
const shortDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })
const workspaceSharing = import.meta.env.VITE_WORKSPACE_SHARING === '1'

export default function WorkspacesPage() {
  const [searchParams] = useSearchParams()
  const [request, setRequest] = useState({ offset: 0 })
  const [sessions, setSessions] = useState<MySandboxSession[]>([])
  const [catalog, setCatalog] = useState<OwnedWorkspace[]>([])
  const [agentNames, setAgentNames] = useState<Record<string, string>>({})
  const [selectedKey, setSelectedKey] = useState<string | undefined>(() => searchParams.get('project') ?? undefined)
  const [query, setQuery] = useState('')
  const [nextOffset, setNextOffset] = useState<number>()
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [renamingProject, setRenamingProject] = useState(false)
  const [projectTitleDraft, setProjectTitleDraft] = useState('')
  const [savingTitle, setSavingTitle] = useState(false)
  const [titleError, setTitleError] = useState('')

  useEffect(() => {
    const project = searchParams.get('project')
    if (project) setSelectedKey(project)
  }, [searchParams])

  useEffect(() => {
    const abort = new AbortController()
    const { signal } = abort

    async function loadCatalog() {
      const projects: OwnedWorkspace[] = []
      let token = ''
      do {
        const page = await listOwnedWorkspaces(token, signal)
        projects.push(...(page.workspaces ?? []))
        if (page.next_page_token && page.next_page_token <= token) throw new Error('Invalid project page')
        token = page.next_page_token ?? ''
      } while (token)
      if (!signal.aborted) setCatalog(projects)
    }

    async function loadChats() {
      const page = await listSessions({ limit: pageSize, offset: request.offset, signal })
      const results = await Promise.all(page.sessions.map(async (session): Promise<MySandboxSession> => {
        try {
          return { session, workspace: await getWorkspace(session.id, signal) }
        } catch {
          return { session }
        }
      }))
      if (signal.aborted) return
      setSessions(previous => request.offset ? [...previous, ...results] : results)
      setNextOffset(page.has_more && page.sessions.length ? request.offset + page.sessions.length : undefined)
      if (results.some(result => !result.workspace)) setFailed(true)
    }

    const loads = [loadChats()]
    if (!request.offset && workspaceSharing) loads.push(loadCatalog())
    void Promise.allSettled(loads).then(results => {
      if (signal.aborted) return
      if (results.some(result => result.status === 'rejected')) setFailed(true)
      setLoading(false)
    })
    return () => abort.abort()
  }, [request])

  useEffect(() => {
    const abort = new AbortController()
    void listAgents(abort.signal).then(agents => {
      if (!abort.signal.aborted) setAgentNames(Object.fromEntries(agents.map(agent => [agent.id, agent.name])))
    }).catch(() => {})
    return () => abort.abort()
  }, [])

  function loadPage(offset: number) {
    setFailed(false)
    setLoading(true)
    setRequest({ offset })
  }

  const projects = groupMySandboxes(sessions, catalog)
  const selected = projects.find(project => project.key === selectedKey) ?? projects[0]
  const projectId = selected?.workspace.workspace_id

  useEffect(() => {
    setRenamingProject(false)
    setProjectTitleDraft('')
    setTitleError('')
  }, [selected?.key])

  function beginProjectRename() {
    if (!selected) return
    setProjectTitleDraft(selected.title)
    setTitleError('')
    setRenamingProject(true)
  }

  async function saveProjectTitle() {
    if (!projectId) return
    const title = projectTitleDraft.trim()
    if (!title) {
      setTitleError('Project name is required.')
      return
    }
    setSavingTitle(true)
    setTitleError('')
    try {
      await renameWorkspace(projectId, title)
      setCatalog(list => list.some(project => project.workspace_id === projectId)
        ? list.map(project => project.workspace_id === projectId ? { ...project, title } : project)
        : [...list, { workspace_id: projectId, title }])
      updateCachedSessionProjectTitles(projectId, title)
      setRenamingProject(false)
    } catch (error) {
      setTitleError(error instanceof Error ? error.message : 'Could not rename project.')
    } finally {
      setSavingTitle(false)
    }
  }

  const search = query.trim().toLocaleLowerCase()
  const matchingProjects = projects.filter(project =>
    project.title.toLocaleLowerCase().includes(search) || project.key.includes(search),
  )
  const filesState = selected?.workspace.save_state
  const filesTone = filesState === 'WORKSPACE_SAVE_STATE_SAVED'
    ? 'completed'
    : filesState === 'WORKSPACE_SAVE_STATE_FAILED' ? 'error' : 'stopped'
  const olderChatsAction = nextOffset !== undefined && (
    <Button variant="ghost" size="sm" className="mt-2 -ml-2.5 px-2.5" disabled={loading} onClick={() => loadPage(nextOffset)}>
      <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
      {loading ? 'Loading older chats…' : 'Load older chats'}
    </Button>
  )

  return (
    <div className="mx-auto flex h-full w-full min-w-0 max-w-[1160px] flex-col">
      <PageHeader
        title="Projects"
        actions={
          <>
            <Button variant="outline" size="icon" aria-label="Refresh projects" title="Refresh projects" disabled={loading} onClick={() => loadPage(0)}>
              <RefreshCw className={cn('h-4 w-4', loading && 'motion-safe:animate-spin')} aria-hidden="true" />
            </Button>
            <Button variant={selected ? 'outline' : 'primary'} asChild>
              <Link to="/chat" state={workspaceSharing ? { newProject: true } : undefined}>
                <Plus className="h-4 w-4" aria-hidden="true" />{workspaceSharing ? 'New project' : 'New chat'}
              </Link>
            </Button>
          </>
        }
      />

      {failed && <p role="alert" className="mb-3 rounded-lg border border-warn-line bg-warn-soft px-4 py-2 text-sm text-warn">Some project or chat details could not load.</p>}
      <Card className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl shadow-card lg:grid lg:grid-cols-[minmax(0,17rem)_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)]">
        <div className="min-w-0 shrink-0 bg-ink-850/35 p-3 lg:flex lg:min-h-0 lg:flex-col">
          {projects.length > 0 && (
            <>
              <label className="block text-xs font-medium text-ink-300 lg:hidden">
                Select project
                <Select
                  ariaLabel="Select project"
                  className="mt-1.5 w-full bg-ink-900 text-sm"
                  value={selected?.key ?? ''}
                  options={projects.map(project => ({ value: project.key, label: project.title }))}
                  onChange={setSelectedKey}
                />
              </label>
              <label className="relative mb-3 hidden shrink-0 lg:block">
                <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-ink-400" aria-hidden="true" />
                <input
                  type="search"
                  aria-label="Find a project"
                  placeholder="Find a project…"
                  value={query}
                  onChange={event => setQuery(event.target.value)}
                  className="h-9 w-full rounded-lg border border-ink-700 bg-ink-900 pr-2 pl-9 text-sm text-ink-100 placeholder:text-ink-400 focus-visible:outline-2 focus-visible:outline-accent"
                />
              </label>
              <ul
                aria-label="Projects"
                tabIndex={0}
                className="hidden min-h-0 flex-1 space-y-0.5 overflow-y-auto pr-2 outline-offset-2 [scrollbar-color:var(--color-ink-700)_transparent] [scrollbar-gutter:stable] [scrollbar-width:thin] hover:[scrollbar-color:var(--color-ink-600)_transparent] focus-visible:outline-2 focus-visible:outline-accent lg:block"
              >
                {matchingProjects.map(project => {
                  const count = project.sessions.length
                  const isSelected = selected?.key === project.key
                  const Icon = isSelected ? FolderOpen : Folder
                  const chatCount = `${count} ${nextOffset !== undefined ? 'recent ' : ''}${count === 1 ? 'chat' : 'chats'}`
                  return (
                    <li key={project.key}>
                      <button
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => setSelectedKey(project.key)}
                        className={cn(
                          'flex min-h-11 w-full items-center gap-2.5 rounded-lg border border-transparent px-2.5 py-1.5 text-left transition-colors hover:bg-ink-850 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent',
                          isSelected && 'border-info-line bg-info-soft hover:bg-info-soft',
                        )}
                      >
                        <Icon className={cn('h-4 w-4 shrink-0 text-ink-400', isSelected && 'text-info')} aria-hidden="true" />
                        <span className={cn('min-w-0 flex-1 line-clamp-2 text-sm leading-snug font-medium break-words text-ink-100', isSelected && 'text-info')} title={project.title}>{project.title}</span>
                        <span className={cn('shrink-0 text-xs text-ink-400 tabular-nums', isSelected && 'text-info')} title={chatCount}>
                          <span aria-hidden="true">{count}{count > 0 && nextOffset !== undefined && '+'}</span>
                          <span className="sr-only">{chatCount}</span>
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
              {matchingProjects.length === 0 && <p role="status" className="hidden px-2 py-3 text-sm text-ink-300 lg:block">No matching projects.</p>}
            </>
          )}
          {loading && projects.length === 0 && (
            <div role="status" aria-label="Loading projects" className="space-y-2">
              <Skeleton className="h-9" />
              <Skeleton className="hidden h-14 lg:block" />
              <Skeleton className="hidden h-14 lg:block" />
            </div>
          )}
          {!loading && projects.length === 0 && <p className="px-2 py-3 text-sm text-ink-300">No projects to show.</p>}
          {!selected && olderChatsAction && <div className="px-2">{olderChatsAction}</div>}
        </div>

        {selected && (
          <section aria-labelledby="project-title" className="flex min-h-0 min-w-0 flex-1 flex-col border-t border-ink-800 lg:border-t-0 lg:border-l">
            <header className="shrink-0 border-b border-ink-800 px-4 py-4 sm:px-5 sm:py-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 flex-[1_1_14rem] items-center gap-2">
                  {renamingProject ? (
                    <form
                      className="flex min-w-0 flex-1 flex-wrap items-center gap-2"
                      onSubmit={(event) => {
                        event.preventDefault()
                        void saveProjectTitle()
                      }}
                    >
                      <Input
                        type="text"
                        autoFocus
                        value={projectTitleDraft}
                        maxLength={120}
                        aria-label="Project name"
                        disabled={savingTitle}
                        onChange={event => setProjectTitleDraft(event.target.value)}
                        onKeyDown={event => {
                          if (event.key === 'Escape') {
                            setRenamingProject(false)
                            setTitleError('')
                          }
                        }}
                        className="h-9 min-w-0 flex-1 text-base sm:text-lg"
                      />
                      <Button type="submit" size="sm" disabled={savingTitle || !projectTitleDraft.trim()}>
                        {savingTitle ? 'Saving…' : 'Save'}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={savingTitle}
                        onClick={() => {
                          setRenamingProject(false)
                          setTitleError('')
                        }}
                      >
                        Cancel
                      </Button>
                    </form>
                  ) : (
                    <>
                      <h2 id="project-title" className="min-w-0 flex-1 font-display text-xl leading-tight font-semibold tracking-tight text-ink-50 [overflow-wrap:anywhere] sm:text-2xl">
                        {selected.title}
                      </h2>
                      {workspaceSharing && projectId && (
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label="Rename project"
                          title="Rename project"
                          onClick={beginProjectRename}
                        >
                          <Pencil className="h-4 w-4" aria-hidden="true" />
                        </Button>
                      )}
                    </>
                  )}
                </div>
                {workspaceSharing && projectId && (
                  <Button size="sm" asChild>
                    <Link to="/chat" state={{ workspace: { id: projectId, label: selected.title } }}>
                      <Plus className="h-4 w-4" aria-hidden="true" />New chat in this project
                    </Link>
                  </Button>
                )}
              </div>
              {titleError && <p role="alert" className="mt-2 text-xs text-bad">{titleError}</p>}
              <dl className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <dt className="font-medium text-ink-300">Sandbox</dt>
                  <dd><StatusBadge status={selected.workspace.phase ? sandboxPhaseState(selected.workspace) : 'stopped'} label={workspaceRuntimeLabel(selected.workspace.phase)} /></dd>
                </div>
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <dt className="font-medium text-ink-300">Files</dt>
                  <dd><StatusBadge status={filesTone} label={workspaceLabel(filesState)} /></dd>
                </div>
              </dl>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 sm:px-5">
              <h3 className="mb-1 text-sm font-semibold text-ink-100">Chats</h3>
              {selected.sessions.length > 0 ? (
                <ul className="divide-y divide-ink-800">
                  {selected.sessions.map(session => {
                    const agent = session.agent_id ? agentNames[session.agent_id] || 'Agent unavailable' : 'Agent unspecified'
                    const lastActive = Date.parse(session.last_active ?? '')
                    return (
                      <li key={session.session_id}>
                        <Link
                          to={`/chat/${encodeURIComponent(session.session_id)}`}
                          className="group -mx-1 grid grid-cols-[2.25rem_minmax(0,1fr)_1rem] items-center gap-x-3 gap-y-1 rounded-lg p-2.5 transition-colors hover:bg-ink-850/75 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
                        >
                          <span className="row-span-2 grid h-9 w-9 place-items-center self-start rounded-lg bg-ink-850 text-ink-400 transition-colors group-hover:text-info">
                            <MessageSquare className="h-4 w-4" aria-hidden="true" />
                          </span>
                          <span className="min-w-0 text-sm leading-snug font-medium break-words text-ink-100 [overflow-wrap:anywhere]">{session.title || 'Untitled chat'}</span>
                          <ChevronRight className="row-span-2 h-4 w-4 text-ink-400 group-hover:text-info" aria-hidden="true" />
                          <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-400">
                            <span className="inline-flex min-w-0 items-center gap-1.5">
                              <Bot className="h-3.5 w-3.5 shrink-0 text-vio" aria-hidden="true" /><span className="[overflow-wrap:anywhere]">{agent}</span>
                            </span>
                            {Number.isFinite(lastActive) && <time dateTime={session.last_active}>{shortDate.format(lastActive)}</time>}
                            {session.admission_closed && <span className="rounded border border-ink-700 px-1.5 py-px">Closed</span>}
                          </span>
                        </Link>
                      </li>
                    )
                  })}
                </ul>
              ) : !loading && (
                <p className="rounded-lg border border-dashed border-ink-700 px-4 py-5 text-sm text-ink-300">
                  {nextOffset === undefined ? 'No chats to show.' : 'No recent chats in this project.'}
                </p>
              )}
              {olderChatsAction}
            </div>
          </section>
        )}
      </Card>
    </div>
  )
}
