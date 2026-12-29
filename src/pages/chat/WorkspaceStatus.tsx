import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Folder } from 'lucide-react'
import { ApiError, getWorkspace, getWorkspaceOperation, requestWorkspaceAction, type WorkspaceView } from '../../lib/chat-api'
import { workspaceActions, workspaceLabel, workspaceRuntimeLabel, type WorkspaceAction } from '../../lib/workspace-status'

const actionLabel: Record<WorkspaceAction, string> = { pause: 'Sleep', resume: 'Wake', release: 'Save files and stop' }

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
  const wrapper = useRef<HTMLDivElement>(null)

  // Load the chip-level phase once per session without starting a poll.
  useEffect(() => {
    const abort = new AbortController()
    getWorkspace(sessionId, abort.signal)
      .then((result) => {
        if (abort.signal.aborted) return
        setStatus(result)
        setError('')
      })
      .catch((err) => {
        if (abort.signal.aborted) return
        setError(err instanceof ApiError && err.status === 501
          ? 'Project controls are unavailable in this deployment.'
          : 'Unable to load project status.')
      })
    return () => abort.abort()
  }, [sessionId])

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
              setOperationMessage('Project updated.')
            } else if (operation?.state === 'WORKSPACE_OPERATION_STATE_FAILED') {
              setOperationId('')
              setOperationMessage('Project update failed. Check the status before retrying.')
            }
          }
        } catch (err) {
          if (abort.signal.aborted) return
          setError(err instanceof ApiError && err.status === 501
            ? 'Project controls are unavailable in this deployment.'
            : 'Unable to load project status.')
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

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (wrapper.current && event.target instanceof Node && !wrapper.current.contains(event.target)) {
        setOpen(false)
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [open])

  async function act(action: WorkspaceAction) {
    if (!status?.generation || submitting || operationId || status.operation_id) return
    setSubmitting(true)
    setOperationMessage('')
    try {
      const operation = await requestWorkspaceAction(sessionId, action, status.generation)
      setOperationId(operation.operation_id)
      setOperationMessage('Updating project…')
    } catch {
      setOperationMessage('Unable to update project. Refresh its status and try again.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div ref={wrapper} className="relative min-w-0">
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="dialog"
        title={status ? `Project · ${workspaceRuntimeLabel(status.phase)}` : 'Project'}
        className="flex h-7 max-w-full items-center gap-1.5 rounded-full border border-ink-700 bg-ink-850 px-2.5 text-[11px] text-ink-300 transition-colors hover:border-ink-500 hover:text-ink-100"
        onClick={() => setOpen(!open)}
      >
        <Folder className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Project</span>
        {status && (
          <>
            <span className="text-ink-600" aria-hidden="true">·</span>
            <span className="max-w-[120px] truncate text-ink-400">{workspaceRuntimeLabel(status.phase)}</span>
          </>
        )}
        <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      </button>
      {open && (
        <div className="absolute bottom-full left-0 z-30 mb-2 w-80 max-w-[85vw] rounded-xl border border-ink-700 bg-ink-900 p-3 text-[12px] text-ink-100 shadow-float" role="dialog" aria-label="Project status">
          {error ? <p role="status">{error}</p> : status ? (
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
              <dt>Runtime</dt><dd>{workspaceRuntimeLabel(status.phase)}</dd>
              <dt>Files</dt><dd>{workspaceLabel(status.save_state)}</dd>
              {status.last_saved_at && <><dt>Last saved</dt><dd>{new Date(status.last_saved_at).toLocaleString()}</dd></>}
            </dl>
          ) : <p role="status">Loading project status…</p>}
          {status && !error && (
            <div className="mt-3 flex flex-wrap gap-2">
              {onNewChat && status.workspace_id && (
                <button
                  type="button"
                  className="rounded-lg border border-ink-700 px-3 py-1.5 font-medium hover:bg-ink-800"
                  onClick={() => status.workspace_id && onNewChat(status.workspace_id)}
                >
                  New chat in this project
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
              <summary className="cursor-pointer">Project details</summary>
              <p className="mt-1 break-all font-mono">Project ID · {status.workspace_id}</p>
            </details>
          )}
          {operationMessage && <p role="status" className="mt-2">{operationMessage}</p>}
        </div>
      )}
    </div>
  )
}
