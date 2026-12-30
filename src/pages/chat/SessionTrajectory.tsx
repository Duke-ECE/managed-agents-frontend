import { useEffect, useState } from 'react'
import {
  AlertTriangle, Bot, Boxes, ChevronRight, CircleCheck, CircleX, Loader2, RefreshCw,
} from 'lucide-react'
import { Button } from '../../components/ui/button'
import { getTranscript } from '../../lib/chat-api'
import { formatRunDuration, formatToolDuration, type ToolStepState } from '../../lib/chat-timeline'
import { hasInjectedContext } from '../../lib/session-context'
import { trajectoryFromTranscript, type TrajectoryTurn } from '../../lib/session-trajectory'
import { cn } from '../../utils/format'
import { InjectedContextDetails } from './TurnProcess'
import AttachmentChips from './AttachmentChips'

function StepIcon({ state }: { state: ToolStepState }) {
  if (state === 'succeeded') return <CircleCheck className="h-3.5 w-3.5 shrink-0 text-good" aria-label="Succeeded" />
  if (state === 'failed') return <CircleX className="h-3.5 w-3.5 shrink-0 text-bad" aria-label="Failed" />
  if (state === 'starting') return <Boxes className="h-3.5 w-3.5 shrink-0 text-info animate-sandbox-float" aria-label="Starting sandbox" />
  if (state === 'unavailable') return <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-warn" aria-label="Result unavailable" />
  return <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-ink-400" aria-label="Running" />
}

/**
 * Read-only trajectory view for an existing chat. It mounts when the
 * Trajectory tab is selected, loads the complete recorded transcript, and
 * summarizes every turn with its completion duration (when timestamps allow
 * it), tool steps, and token usage. In-flight turns are not persisted yet and
 * appear after they are saved and the view is refreshed.
 */
export default function SessionTrajectory({ sessionId }: { sessionId: string }) {
  const [turns, setTurns] = useState<TrajectoryTurn[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [request, setRequest] = useState(0)

  useEffect(() => {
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
  }, [sessionId, request])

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
    <div className="space-y-3" aria-busy={loading}>
      <div className="flex flex-wrap items-start gap-2">
        <p className="min-w-0 flex-1 text-[12px] leading-relaxed text-ink-400">
          Read-only timeline of the recorded turns, injected context, tool steps, timing, and
          token usage. In-flight turns appear here after they are saved.
        </p>
        <Button
          variant="outline"
          size="sm"
          onClick={() => setRequest(value => value + 1)}
          disabled={loading}
          aria-label="Refresh trajectory"
        >
          <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} aria-hidden="true" />
          Refresh
        </Button>
      </div>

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
          <ol className="space-y-2" aria-label="Recorded turns">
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
                {turn.context && hasInjectedContext(turn.context) && (
                  <details className="group/context mt-2 rounded-lg border border-ink-800 bg-ink-900/40">
                    <summary className="flex min-h-8 cursor-pointer list-none items-center gap-2 rounded-lg px-2.5 py-1.5 text-[11px] text-ink-300 hover:bg-ink-500/[0.05]">
                      <ChevronRight
                        className="h-3.5 w-3.5 shrink-0 text-ink-500 transition-transform group-open/context:rotate-90"
                        aria-hidden="true"
                      />
                      <span className="font-medium">Injected context</span>
                    </summary>
                    <div className="border-t border-ink-800 p-2">
                      <InjectedContextDetails context={turn.context} />
                    </div>
                  </details>
                )}
                {turn.user && (
                  <div className="mt-2 flex flex-col items-end gap-1" role="group" aria-label="Your message">
                    <span className="text-[11px] font-semibold text-accent-fg">You</span>
                    <AttachmentChips attachments={turn.user.attachments} />
                    <p
                      className="max-w-[85%] line-clamp-3 break-words whitespace-pre-wrap rounded-2xl bg-accent/15 px-3 py-2 text-[12px] leading-relaxed text-ink-100"
                      title={turn.user.text}
                    >
                      {turn.user.text}
                    </p>
                  </div>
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
                  <div className="mt-2 flex flex-col items-start gap-1" role="group" aria-label="Assistant reply">
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-vio">
                      <Bot className="h-3.5 w-3.5" aria-hidden="true" />
                      Assistant
                    </span>
                    <p
                      className="max-w-[85%] line-clamp-3 break-words whitespace-pre-wrap rounded-2xl border border-ink-800 bg-ink-850/60 px-3 py-2 text-[12px] leading-relaxed text-ink-200"
                      title={turn.assistant.text}
                    >
                      {turn.assistant.text}
                    </p>
                  </div>
                )}
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  )
}
