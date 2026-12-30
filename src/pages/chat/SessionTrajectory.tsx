import { useEffect, useState } from 'react'
import {
  AlertTriangle, Boxes, CircleCheck, CircleX, ListTree, Loader2,
} from 'lucide-react'
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '../../components/ui/dialog'
import { Button } from '../../components/ui/button'
import { getTranscript } from '../../lib/chat-api'
import { formatRunDuration, formatToolDuration, type ToolStepState } from '../../lib/chat-timeline'
import { trajectoryFromTranscript, type TrajectoryTurn } from '../../lib/session-trajectory'

function StepIcon({ state }: { state: ToolStepState }) {
  if (state === 'succeeded') return <CircleCheck className="h-3.5 w-3.5 shrink-0 text-good" aria-label="Succeeded" />
  if (state === 'failed') return <CircleX className="h-3.5 w-3.5 shrink-0 text-bad" aria-label="Failed" />
  if (state === 'starting') return <Boxes className="h-3.5 w-3.5 shrink-0 text-info animate-sandbox-float" aria-label="Starting sandbox" />
  if (state === 'unavailable') return <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-warn" aria-label="Result unavailable" />
  return <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-ink-400" aria-label="Running" />
}

/**
 * Read-only trajectory inspector for an existing chat. It loads the complete
 * recorded transcript on demand and summarizes every turn with its completion
 * duration (when timestamps allow it), tool steps, and token usage. In-flight
 * turns are not persisted yet and appear after they are saved.
 */
export default function SessionTrajectory({ sessionId }: { sessionId: string }) {
  const [open, setOpen] = useState(false)
  const [turns, setTurns] = useState<TrajectoryTurn[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [request, setRequest] = useState(0)

  useEffect(() => {
    if (!open) return
    const abort = new AbortController()
    let cancelled = false
    setLoading(true)
    setError('')
    setTurns(null)
    getTranscript(sessionId, { limit: 0, signal: abort.signal })
      .then((page) => {
        if (cancelled) return
        setTurns(trajectoryFromTranscript(page.messages))
      })
      .catch(() => {
        if (!cancelled) setError('Could not load the recorded trajectory for this session.')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
      abort.abort()
    }
  }, [open, sessionId, request])

  const toolCount = (turns ?? []).reduce((count, turn) => count + turn.tools.length, 0)
  const measuredTurns = (turns ?? []).filter(turn => turn.durationMs !== undefined).length
  let inputTokens = 0
  let outputTokens = 0
  let hasUsage = false
  for (const turn of turns ?? []) {
    const usage = turn.assistant?.usage
    if (!usage) continue
    if (usage.input_tokens != null || usage.output_tokens != null) {
      hasUsage = true
      inputTokens += usage.input_tokens ?? 0
      outputTokens += usage.output_tokens ?? 0
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        title="Inspect the recorded execution trajectory"
        className="inline-flex h-7 max-w-full shrink-0 items-center gap-1.5 rounded-full border border-ink-700 bg-ink-850 px-2.5 text-[11px] text-ink-300 transition-colors hover:border-ink-500 hover:text-ink-100"
      >
        <ListTree className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Trajectory</span>
      </button>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 font-display text-[16px]">
            <ListTree className="h-4 w-4 text-accent" aria-hidden="true" />
            Session trajectory
          </DialogTitle>
          <DialogDescription className="text-[12px] leading-relaxed text-ink-400">
            Read-only timeline of the recorded turns, tool steps, timing, and token usage. In-flight turns appear here after they are saved.
          </DialogDescription>
        </DialogHeader>

        {loading && (
          <p role="status" className="flex items-center gap-2 text-[12px] text-ink-400">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            Loading recorded trajectory…
          </p>
        )}
        {!loading && error && (
          <div className="space-y-2">
            <p role="alert" className="text-[12px] text-warn">{error}</p>
            <Button variant="outline" size="sm" onClick={() => setRequest(value => value + 1)}>Retry</Button>
          </div>
        )}
        {!loading && !error && turns !== null && turns.length === 0 && (
          <p className="text-[12px] text-ink-400">No recorded turns yet.</p>
        )}
        {!loading && !error && turns !== null && turns.length > 0 && (
          <>
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-ink-400">
              <span className="rounded-full border border-ink-700 px-2 py-0.5">{turns.length} {turns.length === 1 ? 'turn' : 'turns'}</span>
              <span className="rounded-full border border-ink-700 px-2 py-0.5">{toolCount} tool {toolCount === 1 ? 'step' : 'steps'}</span>
              {hasUsage && (
                <span className="rounded-full border border-ink-700 px-2 py-0.5 font-mono text-[10px]">
                  ↑ {inputTokens} input · ↓ {outputTokens} output tokens
                </span>
              )}
              {measuredTurns > 0 && (
                <span className="rounded-full border border-ink-700 px-2 py-0.5">
                  {measuredTurns} of {turns.length} timed
                </span>
              )}
            </div>
            <ol className="space-y-2">
              {turns.map((turn, index) => (
                <li key={turn.user?.id ?? turn.assistant?.id ?? index} className="rounded-xl border border-ink-800 bg-ink-900/40 p-3">
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <span className="rounded-full border border-ink-700 px-1.5 font-medium text-ink-300">
                      Turn {index + 1}
                    </span>
                    {turn.durationMs !== undefined && (
                      <span className="text-ink-500">Completed in {formatRunDuration(turn.durationMs)}</span>
                    )}
                    {turn.assistant?.partial && (
                      <span className="text-warn">interrupted — not saved</span>
                    )}
                    {turn.assistant?.error && (
                      <span className="min-w-0 break-words text-bad">{turn.assistant.error}</span>
                    )}
                    {turn.assistant?.usage && (turn.assistant.usage.input_tokens != null || turn.assistant.usage.output_tokens != null) && (
                      <span className="ml-auto font-mono text-[10px] text-ink-500">
                        ↑ {turn.assistant.usage.input_tokens ?? '—'} · ↓ {turn.assistant.usage.output_tokens ?? '—'} tokens
                      </span>
                    )}
                  </div>
                  {turn.user && (
                    <p
                      className="mt-2 line-clamp-3 break-words text-[12px] leading-relaxed text-ink-100"
                      title={turn.user.text}
                    >
                      {turn.user.text}
                    </p>
                  )}
                  {turn.tools.length > 0 && (
                    <ul className="mt-2 space-y-1">
                      {turn.tools.map(tool => (
                        <li key={tool.id} className="flex min-w-0 items-center gap-2 text-[11px]">
                          <StepIcon state={tool.state} />
                          <span className="shrink-0 font-medium text-ink-300">{tool.tool}</span>
                          <span className="shrink-0 text-ink-600" aria-hidden="true">›</span>
                          <span
                            className="min-w-0 flex-1 truncate font-mono text-ink-400"
                            title={tool.command || 'result'}
                          >
                            {tool.command || 'result'}
                          </span>
                          {tool.durationMs !== undefined && (
                            <span className="shrink-0 text-ink-500">{formatToolDuration(tool.durationMs)}</span>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                  {turn.assistant?.text && (
                    <p
                      className="mt-2 line-clamp-3 break-words text-[12px] leading-relaxed text-ink-300"
                      title={turn.assistant.text}
                    >
                      {turn.assistant.text}
                    </p>
                  )}
                </li>
              ))}
            </ol>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}