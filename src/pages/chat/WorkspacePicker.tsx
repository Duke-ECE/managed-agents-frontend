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
      className="max-w-full rounded-lg border border-ink-700 bg-ink-850 text-sm text-ink-100"
      onToggle={event => {
        if (event.currentTarget.open) {
          setPage(previous => previous ?? { token: '' })
          search.current?.focus()
        }
      }}
    >
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 hover:bg-ink-800">
        <Folder className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate">
          {value ? `Workspace: ${value.label}` : 'Workspace: New workspace'}
        </span>
        <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" />
      </summary>
      <div
        className="space-y-2 border-t border-ink-700 p-2"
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
          aria-label="Search workspaces"
          placeholder="Search by workspace or chat name"
          value={query}
          onChange={event => setQuery(event.target.value)}
          className="w-full rounded-md border border-ink-700 bg-ink-850 px-2 py-1.5 focus:border-accent"
        />
        <button type="button" aria-pressed={!value} className="rounded-md px-2 py-1 text-left hover:bg-ink-800" onClick={() => choose(null)}>
          New workspace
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
        {loading && <p role="status" className="px-2 text-xs text-ink-400">Loading workspaces…</p>}
        {failed && <button type="button" className="px-2 text-xs underline" onClick={() => load(page?.token ?? '')}>Retry workspace list</button>}
        {!loading && !failed && !next && !choices.length && (
          <p role="status" className="px-2 text-xs text-ink-400">{query.trim() ? 'No matching workspaces' : 'No existing workspaces'}</p>
        )}
        {next && !loading && !failed && !query.trim() && (
          <button type="button" className="px-2 text-xs underline" onClick={() => load(next)}>More workspaces</button>
        )}
      </div>
    </details>
  )
}
