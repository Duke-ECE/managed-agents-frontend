import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Folder } from 'lucide-react'
import { listOwnedWorkspaces, type OwnedWorkspace } from '../../lib/chat-api'
import { readRecentWorkspaces, workspaceChoices, type WorkspaceChoice } from '../../lib/workspace-choices'

export function WorkspacePicker({ owner, value, onChange }: {
  owner: string
  value: WorkspaceChoice | null
  onChange: (value: WorkspaceChoice | null) => void
}) {
  const disclosure = useRef<HTMLDetailsElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [items, setItems] = useState<OwnedWorkspace[]>([])
  const [next, setNext] = useState('')
  const [page, setPage] = useState<{ token: string } | null>(null)
  const [failed, setFailed] = useState(false)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!page) return
    const abort = new AbortController()
    listOwnedWorkspaces(page.token, abort.signal).then((result) => {
      if (abort.signal.aborted) return
      const workspaces = result.workspaces ?? []
      setItems(previous => page.token ? [...previous, ...workspaces] : workspaces)
      setNext(result.next_page_token ?? '')
    }).catch(() => {
      if (!abort.signal.aborted) setFailed(true)
    }).finally(() => {
      if (!abort.signal.aborted) setLoading(false)
    })
    return () => abort.abort()
  }, [page])

  useEffect(() => {
    if (query.trim() && next && !loading && !failed) {
      setLoading(true)
      setPage({ token: next })
    }
  }, [query, next, loading, failed])

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const element = disclosure.current
      if (element?.open && event.target instanceof Node && !element.contains(event.target)) {
        element.open = false
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [])

  function load(token: string) {
    setLoading(true)
    setFailed(false)
    setPage({ token })
  }

  function choose(choice: WorkspaceChoice | null) {
    onChange(choice)
    setQuery('')
    if (disclosure.current) {
      disclosure.current.open = false
      disclosure.current.querySelector('summary')?.focus()
    }
  }

  const choices = workspaceChoices(items, readRecentWorkspaces(owner), query)

  return (
    <details
      ref={disclosure}
      className="relative min-w-0 text-[11px]"
      onToggle={event => {
        if (event.currentTarget.open) {
          setPage(previous => previous ?? { token: '' })
          search.current?.focus()
        }
      }}
    >
      <summary
        className="flex h-7 max-w-full cursor-pointer list-none items-center gap-1.5 rounded-full border border-ink-700 bg-ink-850 px-2.5 text-ink-300 transition-colors hover:border-ink-500 hover:text-ink-100"
        title={value ? `Project: ${value.label}` : 'New project'}
      >
        <Folder className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="min-w-0 max-w-[160px] truncate">
          {value ? value.label : 'New project'}
        </span>
        <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      </summary>
      <div
        className="absolute bottom-full left-0 z-30 mb-2 w-72 max-w-[85vw] space-y-2 rounded-xl border border-ink-700 bg-ink-900 p-2 text-[12px] shadow-float"
        onKeyDown={event => {
          if (event.key === 'Escape' && disclosure.current) {
            disclosure.current.open = false
            disclosure.current.querySelector('summary')?.focus()
          }
        }}
      >
        <input
          ref={search}
          type="search"
          aria-label="Search projects"
          placeholder="Search by project or chat name"
          value={query}
          onChange={event => setQuery(event.target.value)}
          className="w-full rounded-md border border-ink-700 bg-ink-850 px-2 py-1.5 focus:border-accent"
        />
        <button type="button" aria-pressed={!value} className="rounded-md px-2 py-1 text-left hover:bg-ink-800" onClick={() => choose(null)}>
          New project
        </button>
        <ul className="max-h-44 space-y-1 overflow-y-auto">
          {choices.map(choice => (
            <li key={choice.id}>
              <button
                type="button"
                aria-pressed={value?.id === choice.id}
                className="w-full break-words rounded-md px-2 py-1 text-left hover:bg-ink-800 aria-pressed:bg-ink-800"
                onClick={() => choose(choice)}
              >
                {choice.label}
                {choice.label !== choice.title && <span className="ml-2 text-xs text-ink-400">{choice.title}</span>}
              </button>
            </li>
          ))}
        </ul>
        {loading && <p role="status" className="px-2 text-xs text-ink-400">Loading projects…</p>}
        {failed && <button type="button" className="px-2 text-xs underline" onClick={() => load(page?.token ?? '')}>Retry project list</button>}
        {!loading && !failed && !next && !choices.length && (
          <p role="status" className="px-2 text-xs text-ink-400">{query.trim() ? 'No matching projects' : 'No existing projects'}</p>
        )}
        {next && !loading && !failed && !query.trim() && (
          <button type="button" className="px-2 text-xs underline" onClick={() => load(next)}>More projects</button>
        )}
      </div>
    </details>
  )
}
