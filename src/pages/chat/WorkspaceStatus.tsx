import { useEffect, useState } from 'react'
import { ApiError, getWorkspace, getWorkspaceOperation, requestWorkspaceAction, type WorkspaceView } from '../../lib/chat-api'
import { workspaceActions, workspaceLabel, type WorkspaceAction } from '../../lib/workspace-status'

const actionLabel: Record<WorkspaceAction, string> = { pause: 'Pause', resume: 'Resume', release: 'Save and release' }

export function WorkspaceStatus({ sessionId, onNewChat }: {
  sessionId: string
  onNewChat?: (workspaceId: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState<WorkspaceView | null>(null)
  const [error, setError] = useState('')
  const [operationId, setOperationId] = useState('')
  const [operationMessage, setOperationMessage] = useState('')
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (!open) return
    const abort = new AbortController()
    let timer: number | undefined
    async function poll() {
      if (abort.signal.aborted) return
      let nextDelay = 5000
      if (document.visibilityState === 'visible') {
        try {
          const result = await getWorkspace(sessionId, abort.signal)
          const id = operationId || result.operation_id
          const operation = id ? await getWorkspaceOperation(sessionId, id, abort.signal) : undefined
          if (!abort.signal.aborted) {
            setStatus(result)
            setError('')
            if (operation?.state === 'WORKSPACE_OPERATION_STATE_SUCCEEDED') {
              setOperationId('')
              setOperationMessage('Sandbox operation complete.')
            } else if (operation?.state === 'WORKSPACE_OPERATION_STATE_FAILED') {
              setOperationId('')
              setOperationMessage('Sandbox operation failed. Check the current state before retrying.')
            }
          }
        } catch (err) {
          if (abort.signal.aborted) return
          setError(err instanceof ApiError && err.status === 501
            ? 'Sandbox lifecycle is disabled for this deployment.'
            : 'Unable to load sandbox status.')
          if (err instanceof ApiError && [401, 403, 404, 501].includes(err.status)) return
          nextDelay = 15000
        }
      }
      if (!abort.signal.aborted) timer = window.setTimeout(poll, nextDelay)
    }
    void poll()
    return () => {
      abort.abort()
      window.clearTimeout(timer)
    }
  }, [open, sessionId, operationId])

  async function act(action: WorkspaceAction) {
    if (!status?.generation || submitting || operationId || status.operation_id) return
    setSubmitting(true)
    setOperationMessage('')
    try {
      const operation = await requestWorkspaceAction(sessionId, action, status.generation)
      setOperationId(operation.operation_id)
      setOperationMessage('Sandbox operation requested.')
    } catch {
      setOperationMessage('Unable to request the sandbox operation. Refresh its status and try again.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <section className="mb-3 rounded-lg border border-ink-700 bg-ink-850 text-sm text-ink-100">
      <button
        type="button"
        aria-expanded={open}
        className="w-full px-4 py-2 text-left font-medium hover:bg-ink-800"
        onClick={() => setOpen(!open)}
      >
        Sandbox
      </button>
      {open && (
        <div className="px-4 pb-3">
          {error ? <p role="status">{error}</p> : status ? (
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
              <dt>Compute</dt><dd>{workspaceLabel(status.phase)}</dd>
              <dt>Workspace files</dt><dd>{workspaceLabel(status.save_state)}</dd>
              {status.last_saved_at && <><dt>Last saved</dt><dd>{new Date(status.last_saved_at).toLocaleString()}</dd></>}
            </dl>
          ) : <p role="status">Loading sandbox status…</p>}
          {status && !error && (
            <div className="mt-3 flex flex-wrap gap-2">
              {onNewChat && status.workspace_id && (
                <button
                  type="button"
                  className="rounded-lg border border-ink-700 px-3 py-1.5 font-medium hover:bg-ink-800"
                  onClick={() => status.workspace_id && onNewChat(status.workspace_id)}
                >
                  New chat in this workspace
                </button>
              )}
              {workspaceActions(status.phase).map(action => (
                <button
                  key={action}
                  type="button"
                  className="rounded-lg border border-ink-700 px-3 py-1.5 hover:bg-ink-800 disabled:opacity-50"
                  disabled={submitting || Boolean(operationId || status.operation_id)}
                  onClick={() => { void act(action) }}
                >
                  {actionLabel[action]}
                </button>
              ))}
            </div>
          )}
          {status?.workspace_id && !error && (
            <details className="mt-2 text-xs text-ink-400">
              <summary className="cursor-pointer">Workspace details</summary>
              <p className="mt-1 break-all font-mono">Workspace ID: {status.workspace_id}</p>
            </details>
          )}
          {operationMessage && <p role="status" className="mt-2">{operationMessage}</p>}
        </div>
      )}
    </section>
  )
}
