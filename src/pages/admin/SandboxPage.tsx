import { useEffect, useState } from 'react'
import { ChevronDown, RefreshCw } from 'lucide-react'
import { Link, useOutletContext } from 'react-router-dom'
import { Card, PageHeader } from '../../components/Primitives'
import StatusBadge from '../../components/StatusBadge'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'
import { NativeSelect } from '../../components/ui/native-select'
import { ApiError, getSandboxInventory, getWorkspace, listSessions, type SandboxInventoryEntry } from '../../lib/chat-api'
import { groupMySandboxes, type MySandboxSession } from '../../lib/my-sandboxes'
import { sandboxMatchesFilter, sandboxMilestone, sandboxPhaseState, sandboxState, sandboxTotals, type SandboxFilter } from '../../lib/sandbox-inventory'
import { workspaceLabel } from '../../lib/workspace-status'
import { SandboxPolicyEditor } from './SandboxPolicy'

const formatTime = (value: string) => new Date(value).toLocaleString()
const milestoneTime = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const inventoryColumns = 'lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,0.8fr)_minmax(0,0.9fr)_minmax(0,1.2fr)_1rem]'
const filters: { id: SandboxFilter; label: string }[] = [
  { id: 'current', label: 'Current instances' },
  { id: 'all', label: 'All workspaces' },
  { id: 'running', label: 'Running' },
  { id: 'sleeping', label: 'Sleeping' },
  { id: 'changing', label: 'Transitioning' },
  { id: 'uncertain', label: 'Need inspection' },
  { id: 'inactive', label: 'Released or no sandbox' },
]

function SandboxRow({ entry, ownerTitle }: { entry: SandboxInventoryEntry; ownerTitle?: string }) {
  const { workspace, sessions = [] } = entry
  const state = ownerTitle ? sandboxPhaseState(workspace) : sandboxState(entry)
  const milestone = sandboxMilestone(workspace)
  const firstSession = sessions[0]?.session_id
  const times = [
    ['Run started', entry.run_started_at],
    ['Last activity', workspace.last_activity_at],
    ['Idle threshold', workspace.idle_deadline],
    ['Last paused', entry.paused_at],
    ['Eligible for archive', workspace.sleep_deadline],
    ['Provider lease expires', workspace.lease_deadline],
    ['Last OSS save', workspace.last_saved_at],
  ] as const

  return (
    <li className="rounded-lg border border-ink-700 lg:rounded-none lg:border-0 lg:border-b lg:last:border-b-0">
      <details className="group text-sm">
        <summary className={`relative grid cursor-pointer list-none grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center gap-x-3 gap-y-2 rounded-lg px-3 py-3 text-left hover:bg-ink-800 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent lg:rounded-none lg:px-4 [&::-webkit-details-marker]:hidden ${inventoryColumns}`}>
          <span className="sr-only">Lifecycle and sessions</span>
          <span className="min-w-0">
            <span title={ownerTitle || entry.instance_id} className="block truncate font-medium text-ink-100">
              {ownerTitle || entry.instance_id || 'No current instance'}
            </span>
            {workspace.workspace_id && (
              <span className="block truncate font-mono text-xs text-ink-300">Workspace {workspace.workspace_id.slice(0, 8)}</span>
            )}
          </span>
          <span className="min-w-0 pr-5 lg:pr-0">
            <StatusBadge status={state} label={workspaceLabel(workspace.phase)} />
          </span>
          <span className="min-w-0">
            <span className="block text-ink-100">{sessions.length} {sessions.length === 1 ? 'session' : 'sessions'}</span>
            {firstSession && (
              <span className="block truncate font-mono text-xs text-ink-300">
                {firstSession.slice(0, 13)}{sessions.length > 1 && ` +${sessions.length - 1}`}
              </span>
            )}
          </span>
          <span className="text-ink-300">
            <span className="lg:sr-only">Files · </span>{workspaceLabel(workspace.save_state)}
          </span>
          <span className={`col-span-2 min-w-0 text-ink-300 lg:col-auto ${milestone ? '' : 'hidden lg:block'}`}>
            {milestone ? (
              <>
                <span className="block text-xs">{milestone.label}</span>
                {milestone.at && <time className="block font-medium text-ink-100" dateTime={milestone.at}>{milestoneTime.format(new Date(milestone.at))}</time>}
              </>
            ) : <span className="hidden lg:inline" aria-label="No scheduled milestone">—</span>}
          </span>
          <ChevronDown className="absolute right-3 top-3 h-4 w-4 text-ink-300 group-open:rotate-180 lg:static" aria-hidden="true" />
        </summary>
        <div className="grid gap-4 border-t border-ink-700 bg-ink-850 p-3 lg:grid-cols-2 lg:p-4">
          <dl className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)] gap-x-3 gap-y-1">
            {entry.instance_id && <><dt>Instance ID</dt><dd className="break-all font-mono">{entry.instance_id}</dd></>}
            {workspace.workspace_id && <><dt>Workspace ID</dt><dd className="break-all font-mono">{workspace.workspace_id}</dd></>}
            {workspace.generation && <><dt>Generation</dt><dd>{workspace.generation}</dd></>}
            {workspace.policy_revision && <><dt>Policy revision</dt><dd>{workspace.policy_revision}</dd></>}
            <dt>Active tasks</dt><dd>{workspace.active_tasks ?? '0'}</dd>
            {workspace.operation_id && <><dt>Pending operation</dt><dd className="break-all font-mono">{workspace.operation_id}</dd></>}
            {times.map(([label, value]) => value && (
              <div key={label} className="contents">
                <dt>{label}</dt><dd><time dateTime={value}>{formatTime(value)}</time></dd>
              </div>
            ))}
          </dl>
          <div>
            <p className="mb-1 font-medium text-ink-100">Linked sessions</p>
            {sessions.length ? (
              <ul className="space-y-1">
                {sessions.map(session => (
                  <li key={session.session_id} className="flex flex-wrap gap-x-2">
                    {ownerTitle ? (
                      <Link to={`/chat/${encodeURIComponent(session.session_id)}`} className="min-w-0 break-words text-accent underline">
                        {session.title || session.session_id}
                      </Link>
                    ) : <span className="break-all font-mono">{session.session_id}</span>}
                    <span className="text-ink-300">{session.admission_closed ? 'Access closed' : 'Access open'}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="text-ink-300">No sessions linked</p>}
          </div>
        </div>
      </details>
    </li>
  )
}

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
                    <SandboxRow key={entry.workspace.workspace_id ?? entry.sessions?.[0]?.session_id} entry={entry} />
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

const myPageSize = 12

function MySandboxPage() {
  const [request, setRequest] = useState({ offset: 0 })
  const [sessions, setSessions] = useState<MySandboxSession[]>([])
  const [nextOffset, setNextOffset] = useState<number>()
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const abort = new AbortController()
    const { signal } = abort
    async function load() {
      const page = await listSessions({ limit: myPageSize, offset: request.offset, signal })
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

  return (
    <div className="mx-auto w-full min-w-0 max-w-[1100px]">
      <PageHeader
        title="Sandbox"
        description="Check the workspaces linked to your chats."
        actions={<Button variant="outline" disabled={loading} onClick={() => loadPage(0)}>
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          Refresh
        </Button>}
      />
      <Card>
        {entries.length > 0 && (
          <>
            <div aria-hidden="true" className={`hidden gap-3 border-b border-ink-700 px-4 py-2 text-xs font-medium text-ink-300 lg:grid ${inventoryColumns}`}>
              <span>Workspace</span><span>Status</span><span>Sessions</span><span>Files</span><span>Next milestone</span><span />
            </div>
            <ul className="space-y-2 p-2 lg:space-y-0 lg:p-0">
              {entries.map(entry => <SandboxRow key={entry.key} entry={entry} ownerTitle={entry.title} />)}
            </ul>
          </>
        )}
        {loading && <p role="status" className="p-4 text-sm text-ink-300">Loading your sandboxes…</p>}
        {failed && <p role="alert" className="p-4 text-sm text-warn">Could not load your sandboxes.</p>}
        {!loading && !failed && !entries.length && (
          <p className="p-4 text-sm text-ink-300">No sandboxes found in your {nextOffset === undefined ? 'chats' : 'recent chats'}.</p>
        )}
        {failed ? (
          <div className="px-4 pb-4"><Button variant="outline" onClick={() => loadPage(request.offset)}>Retry</Button></div>
        ) : nextOffset !== undefined && (
          <div className="p-3"><Button variant="outline" disabled={loading} onClick={() => loadPage(nextOffset)}>Load older chats</Button></div>
        )}
      </Card>
    </div>
  )
}

export default function SandboxPage() {
  const isAdmin = useOutletContext<boolean | null>()
  if (isAdmin === null) return <p role="status">Loading Sandbox…</p>
  return isAdmin ? <AdminSandboxPage /> : <MySandboxPage />
}
