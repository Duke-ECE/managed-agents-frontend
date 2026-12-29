import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Card, PageHeader } from '../../components/Primitives'
import { Button } from '../../components/ui/button'
import { getWorkspace, listSessions } from '../../lib/chat-api'
import { groupMySandboxes, type MySandboxSession } from '../../lib/my-sandboxes'
import { sandboxPhaseState, sandboxUsage } from '../../lib/sandbox-inventory'
import { inventoryColumns, WorkspaceRow } from '../workspaces/WorkspaceRow'
import { SandboxPolicyEditor } from './SandboxPolicy'

const pageSize = 12

export default function SandboxPage() {
  const [request, setRequest] = useState({ offset: 0 })
  const [sessions, setSessions] = useState<MySandboxSession[]>([])
  const [nextOffset, setNextOffset] = useState<number>()
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const abort = new AbortController()
    const { signal } = abort
    async function load() {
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
    void load().catch(() => {
      if (!signal.aborted) setFailed(true)
    }).finally(() => {
      if (!signal.aborted) setLoading(false)
    })
    return () => abort.abort()
  }, [request])

  function loadPage(offset: number) {
    setFailed(false)
    setLoading(true)
    setRequest({ offset })
  }

  const entries = groupMySandboxes(sessions)
  const usage = sandboxUsage(entries)
  const current = entries.filter(entry => sandboxPhaseState(entry.workspace) !== 'inactive')
  const stats = [
    ['Current sandboxes', usage.current],
    ['Running', usage.running],
    ['Sleeping', usage.sleeping],
    ['Transitioning', usage.changing],
    ['Need inspection', usage.uncertain],
    ['Files saved', usage.saved],
    ['Active tasks', usage.activeTasks],
  ] as const

  return (
    <div className="mx-auto w-full min-w-0 max-w-[1100px]">
      <PageHeader
        title="Sandbox"
        description="See your sandbox usage and manage your policy."
        actions={(
          <Button variant="outline" onClick={() => loadPage(0)} disabled={loading}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Refresh
          </Button>
        )}
      />

      {failed && <p role="alert" className="mb-3 rounded-lg border border-warn-line bg-warn-soft px-4 py-2 text-sm text-warn">Some sandbox details could not load.</p>}

      <Card className="mb-4 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="mb-1 text-base font-semibold text-ink-100">Usage</h2>
            <p className="text-sm text-ink-300">Current sandboxes and saved work from your projects.</p>
          </div>
          <Button variant="outline" size="sm" asChild>
            <Link to="/workspaces">Open Projects</Link>
          </Button>
        </div>
        {loading && entries.length === 0 ? (
          <p role="status" className="mt-3 text-sm text-ink-300">Loading sandbox usage…</p>
        ) : (
          <dl className="mt-4 grid grid-cols-2 gap-x-5 gap-y-3 sm:grid-cols-4 lg:grid-cols-7">
            {stats.map(([label, count]) => (
              <div key={label} className="flex flex-col">
                <dt className="text-xs text-ink-300">{label}</dt>
                <dd className="font-display text-xl font-semibold tabular-nums text-ink-100">{count}</dd>
              </div>
            ))}
          </dl>
        )}
        <p className="mt-3 text-xs text-ink-400">Totals cover the loaded chats. Load older chats to include more.</p>
      </Card>

      <Card className="mb-4 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <h2 className="text-base font-semibold text-ink-100">Current sandboxes</h2>
          <span className="text-xs text-ink-400">Only sandboxes with current compute are listed.</span>
        </div>
        {current.length > 0 ? (
          <>
            <div aria-hidden="true" className={`hidden gap-3 border-y border-ink-700 px-4 py-2 text-xs font-medium text-ink-300 lg:grid ${inventoryColumns}`}>
              <span>Project</span><span>Status</span><span>Chats</span><span>Files</span><span>Next milestone</span><span />
            </div>
            <ul className="space-y-2 p-2 lg:space-y-0 lg:p-0">
              {current.map(entry => <WorkspaceRow key={entry.key} entry={entry} ownerTitle={entry.title} />)}
            </ul>
          </>
        ) : (
          <p className="px-4 pb-4 text-sm text-ink-300">
            {loading ? 'Loading your sandboxes…' : failed ? 'Could not load your sandboxes.' : 'No sandboxes are currently running or sleeping. Saved files remain available in Projects.'}
          </p>
        )}
        {failed && (
          <div className="px-4 pb-4">
            <Button variant="outline" onClick={() => loadPage(request.offset)}>Retry</Button>
          </div>
        )}
        {nextOffset !== undefined && (
          <div className="px-4 pb-4">
            <Button variant="ghost" size="sm" className="-ml-2.5 px-2.5" disabled={loading} onClick={() => loadPage(nextOffset)}>
              {loading ? 'Loading older chats…' : 'Load older chats'}
            </Button>
          </div>
        )}
      </Card>

      <SandboxPolicyEditor />
    </div>
  )
}
