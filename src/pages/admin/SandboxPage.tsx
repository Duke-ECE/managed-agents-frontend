import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { Navigate, useOutletContext } from 'react-router-dom'
import { Card, PageHeader } from '../../components/Primitives'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'
import { NativeSelect } from '../../components/ui/native-select'
import { ApiError, getSandboxInventory, type SandboxInventoryEntry } from '../../lib/chat-api'
import { sandboxMatchesFilter, sandboxTotals, type SandboxFilter } from '../../lib/sandbox-inventory'
import { workspaceLabel } from '../../lib/workspace-status'
import { inventoryColumns, WorkspaceRow } from '../workspaces/WorkspaceRow'
import { SandboxPolicyEditor } from './SandboxPolicy'

const formatTime = (value: string) => new Date(value).toLocaleString()
const filters: { id: SandboxFilter; label: string }[] = [
  { id: 'current', label: 'Current instances' },
  { id: 'all', label: 'All workspaces' },
  { id: 'running', label: 'Running' },
  { id: 'sleeping', label: 'Sleeping' },
  { id: 'changing', label: 'Transitioning' },
  { id: 'uncertain', label: 'Need inspection' },
  { id: 'inactive', label: 'Released or no sandbox' },
]

function AdminSandboxPage() {
  const [inventory, setInventory] = useState<{ entries: SandboxInventoryEntry[]; checkedAt: string }>()
  const [failure, setFailure] = useState<number>()
  const [loading, setLoading] = useState(true)
  const [reload, setReload] = useState(0)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<SandboxFilter>('current')

  useEffect(() => {
    const abort = new AbortController()
    getSandboxInventory(abort.signal).then(entries => {
      if (!abort.signal.aborted) setInventory({ entries, checkedAt: new Date().toISOString() })
    }).catch((error: unknown) => {
      if (!abort.signal.aborted) {
        const status = error instanceof ApiError ? error.status : 500
        if (status === 403) setInventory(undefined)
        setFailure(status)
      }
    }).finally(() => {
      if (!abort.signal.aborted) setLoading(false)
    })
    return () => abort.abort()
  }, [reload])

  function refresh() {
    setLoading(true)
    setFailure(undefined)
    setReload(value => value + 1)
  }

  const query = search.trim().toLowerCase()
  const entries = inventory?.entries ?? []
  const shown = entries.filter(entry => sandboxMatchesFilter(entry, filter) && (!query || [
    entry.instance_id,
    entry.workspace.workspace_id,
    workspaceLabel(entry.workspace.phase),
    ...(entry.sessions ?? []).map(session => session.session_id),
  ].some(value => value?.toLowerCase().includes(query))))
    .sort((left, right) => Number(Boolean(right.instance_id)) - Number(Boolean(left.instance_id)))
  const totals = sandboxTotals(entries)
  const accessDenied = failure === 403

  return (
    <div className="mx-auto w-full min-w-0 max-w-[1100px]">
      <PageHeader
        title="Sandbox"
        description="Manage the lifecycle and policy of this deployment’s sandboxes."
        actions={!accessDenied && (
          <Button variant="outline" onClick={refresh} disabled={loading}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Refresh
          </Button>
        )}
      />
      {accessDenied ? <p role="alert">Administrator access is required.</p> : (
        <div className="space-y-3">
          {loading && <p role="status" className="text-sm text-ink-300">Loading sandbox inventory…</p>}
          {failure && <p role="alert" className="text-warn">Could not refresh sandbox inventory. Try again.</p>}
          {inventory && (
            <>
              <dl className="flex flex-wrap gap-x-5 gap-y-2 rounded-lg border border-ink-800 bg-ink-900 px-3 py-2.5">
                {([
                  ['Instances tracked', totals.allocated],
                  ['Running', totals.running],
                  ['Sleeping', totals.sleeping],
                  ['Transitioning', totals.changing],
                  ['Need inspection', totals.uncertain],
                ] as const).map(([label, count]) => (
                  <div key={label} className="flex items-baseline gap-1.5">
                    <dt className="text-xs text-ink-300">{label}</dt>
                    <dd className="font-semibold tabular-nums text-ink-100">{count}</dd>
                  </div>
                ))}
              </dl>
              <p className="text-xs text-ink-300">
                Sandbox manager state for {entries.length} {entries.length === 1 ? 'workspace' : 'workspaces'} · Checked {formatTime(inventory.checkedAt)}
              </p>
              <Card>
                <div className="flex flex-wrap gap-2 border-b border-ink-700 p-3 lg:px-4">
                  <NativeSelect aria-label="Sandbox status filter" value={filter} onChange={event => setFilter(event.target.value as SandboxFilter)}>
                    {filters.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
                  </NativeSelect>
                  <Input
                    type="search"
                    className="min-w-0 flex-1 basis-56"
                    aria-label="Search sandbox inventory"
                    placeholder="Search by instance, workspace, session, or status"
                    value={search}
                    onChange={event => setSearch(event.target.value)}
                  />
                </div>
                {shown.length > 0 && (
                  <div aria-hidden="true" className={`hidden gap-3 border-b border-ink-700 px-4 py-2 text-xs font-medium text-ink-300 lg:grid ${inventoryColumns}`}>
                    <span>Sandbox</span><span>Status</span><span>Sessions</span><span>Files</span><span>Next milestone</span><span />
                  </div>
                )}
                <ul className="space-y-2 p-2 lg:space-y-0 lg:p-0">
                  {shown.map(entry => (
                    <WorkspaceRow key={entry.workspace.workspace_id ?? entry.sessions?.[0]?.session_id} entry={entry} />
                  ))}
                </ul>
                {shown.length === 0 && (
                  <div className="px-4 pb-4 text-sm text-ink-300">
                    <p>{entries.length ? 'No workspaces match this view.' : 'No workspaces recorded yet.'}</p>
                    {entries.length > 0 && filter !== 'all' && (
                      <Button className="mt-2" variant="outline" size="sm" onClick={() => setFilter('all')}>
                        View all workspaces
                      </Button>
                    )}
                  </div>
                )}
              </Card>
            </>
          )}
          {(inventory || failure) && <SandboxPolicyEditor />}
        </div>
      )}
    </div>
  )
}

export default function SandboxPage() {
  const isAdmin = useOutletContext<boolean | null>()
  if (isAdmin === null) return <p role="status">Loading Sandbox…</p>
  return isAdmin ? <AdminSandboxPage /> : <Navigate to="/workspaces" replace />
}
