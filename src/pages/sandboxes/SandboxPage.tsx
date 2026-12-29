import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Card, PageHeader } from '../../components/Primitives'
import { Button } from '../../components/ui/button'
import { getSandboxUsage, type SandboxInventoryEntry, type SandboxUsage } from '../../lib/chat-api'
import { sandboxPhaseState } from '../../lib/sandbox-inventory'
import { inventoryColumns, WorkspaceRow } from '../workspaces/WorkspaceRow'
import { SandboxPolicyEditor } from './SandboxPolicy'

function projectTitle(entry: SandboxInventoryEntry) {
  if (entry.title) return entry.title
  const id = entry.workspace.workspace_id
  return id ? `Project ${id.slice(0, 8)}` : 'Project'
}

export default function SandboxPage() {
  const [usage, setUsage] = useState<SandboxUsage>()
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    const abort = new AbortController()
    setLoading(true)
    setFailed(false)
    getSandboxUsage(abort.signal).then(next => {
      if (!abort.signal.aborted) setUsage(next)
    }).catch(() => {
      if (!abort.signal.aborted) setFailed(true)
    }).finally(() => {
      if (!abort.signal.aborted) setLoading(false)
    })
    return () => abort.abort()
  }, [reload])

  const entries = usage?.entries ?? []
  const current = entries.filter(entry => sandboxPhaseState(entry.workspace) !== 'inactive')
  const counts = usage?.counts
  const stats = counts ? [
    ['Current sandboxes', counts.current],
    ['Running', counts.running],
    ['Sleeping', counts.sleeping],
    ['Transitioning', counts.transitioning],
    ['Need inspection', counts.needs_inspection],
    ['Files saved', counts.files_saved],
    ['Active tasks', counts.active_tasks],
  ] as const : []

  return (
    <div className="mx-auto w-full min-w-0 max-w-[1100px]">
      <PageHeader
        title="Sandbox"
        description="See your sandbox usage and manage your policy."
        actions={(
          <Button variant="outline" onClick={() => setReload((value) => value + 1)} disabled={loading}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Refresh
          </Button>
        )}
      />

      {failed && <p role="alert" className="mb-3 rounded-lg border border-warn-line bg-warn-soft px-4 py-2 text-sm text-warn">Could not load sandbox usage or sandbox details.</p>}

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
        {counts ? (
          <dl className="mt-4 grid grid-cols-2 gap-x-5 gap-y-3 sm:grid-cols-4 lg:grid-cols-7">
            {stats.map(([label, count]) => (
              <div key={label} className="flex flex-col">
                <dt className="text-xs text-ink-300">{label}</dt>
                <dd className="font-display text-xl font-semibold tabular-nums text-ink-100">{count}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p role="status" className="mt-3 text-sm text-ink-300">
            {loading ? 'Loading sandbox usage…' : 'Sandbox usage is unavailable.'}
          </p>
        )}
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
              {current.map((entry, index) => (
                <WorkspaceRow
                  key={entry.workspace.workspace_id ?? entry.sessions?.[0]?.session_id ?? String(index)}
                  entry={entry}
                  ownerTitle={projectTitle(entry)}
                />
              ))}
            </ul>
          </>
        ) : (
          <p className="px-4 pb-4 text-sm text-ink-300">
            {loading ? 'Loading your sandboxes…' : failed ? 'Could not load your sandboxes.' : 'No sandboxes are currently running or sleeping. Saved files remain available in Projects.'}
          </p>
        )}
        {failed && (
          <div className="px-4 pb-4">
            <Button variant="outline" onClick={() => setReload((value) => value + 1)}>Retry</Button>
          </div>
        )}
      </Card>

      <SandboxPolicyEditor />
    </div>
  )
}
