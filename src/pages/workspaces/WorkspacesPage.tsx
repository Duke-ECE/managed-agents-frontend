import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Card, PageHeader } from '../../components/Primitives'
import { Button } from '../../components/ui/button'
import { getWorkspace, listSessions } from '../../lib/chat-api'
import { groupMySandboxes, type MySandboxSession } from '../../lib/my-sandboxes'
import { inventoryColumns, WorkspaceRow } from './WorkspaceRow'

const myPageSize = 12

export default function WorkspacesPage() {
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
        title="Workspaces"
        actions={
          <>
            <Button variant="outline" disabled={loading} onClick={() => loadPage(0)}>
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              Refresh
            </Button>
            <Button asChild><Link to="/chat">New chat</Link></Button>
          </>
        }
      />
      <Card>
        {entries.length > 0 && (
          <>
            <div aria-hidden="true" className={`hidden gap-3 border-b border-ink-700 px-4 py-2 text-xs font-medium text-ink-300 lg:grid ${inventoryColumns}`}>
              <span>Workspace</span><span>Runtime</span><span>Chats</span><span>Files</span><span>Next milestone</span><span />
            </div>
            <ul className="space-y-2 p-2 lg:space-y-0 lg:p-0">
              {entries.map(entry => <WorkspaceRow key={entry.key} entry={entry} ownerTitle={entry.title} />)}
            </ul>
          </>
        )}
        {loading && <p role="status" className="p-4 text-sm text-ink-300">Loading workspaces…</p>}
        {failed && <p role="alert" className="p-4 text-sm text-warn">Could not load your workspaces.</p>}
        {!loading && !failed && !entries.length && (
          <p className="p-4 text-sm text-ink-300">No workspaces found in your {nextOffset === undefined ? 'chats' : 'recent chats'}.</p>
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
