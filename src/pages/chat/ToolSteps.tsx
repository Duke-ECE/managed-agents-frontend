import { useId, useState } from 'react'
import {
  AlertTriangle, Boxes, ChevronDown, ChevronRight, CircleCheck, CircleX, FileText, Loader2, Pencil,
  SquareTerminal, Wrench,
} from 'lucide-react'
import { cn } from '../../utils/format'
import {
  formatRunDuration, formatToolDuration, processTitle, toolStepView,
  type ChatMessage, type ToolStepState,
} from '../../lib/chat-timeline'

const stateLabel: Record<ToolStepState, string> = {
  starting: 'Starting sandbox',
  running: 'Running',
  succeeded: 'Succeeded',
  failed: 'Failed',
  unavailable: 'Result unavailable',
}

function StepStateIcon({ state }: { state: ToolStepState }) {
  const label = stateLabel[state]
  if (state === 'succeeded') return <CircleCheck className="h-3.5 w-3.5 shrink-0 text-good" aria-label={label} />
  if (state === 'failed') return <CircleX className="h-3.5 w-3.5 shrink-0 text-bad" aria-label={label} />
  if (state === 'starting') return <Boxes className="h-3.5 w-3.5 shrink-0 text-info animate-sandbox-float" aria-label={label} />
  if (state === 'unavailable') return <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-warn" aria-label={label} />
  return <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-ink-400" aria-label={label} />
}

function StepToolIcon({ tool }: { tool: string }) {
  if (tool === 'shell') return <SquareTerminal className="h-3.5 w-3.5 shrink-0 text-ink-500" aria-hidden="true" />
  if (tool === 'read') return <FileText className="h-3.5 w-3.5 shrink-0 text-ink-500" aria-hidden="true" />
  if (tool === 'write' || tool === 'edit') return <Pencil className="h-3.5 w-3.5 shrink-0 text-ink-500" aria-hidden="true" />
  return <Wrench className="h-3.5 w-3.5 shrink-0 text-ink-500" aria-hidden="true" />
}

/**
 * One run of consecutive tool executions in a turn, expanded in two levels:
 * the outer control reveals the step rows (always with tool, argument summary
 * and state), and each row expands independently to show full arguments and
 * output.
 */
export default function ToolSteps({ messages, sandboxStarting, durationMs }: {
  messages: ChatMessage[]
  sandboxStarting: boolean
  /** Completed turn duration (ms) for the containing turn, when measurable. */
  durationMs?: number
}) {
  const [open, setOpen] = useState(false)
  const [openSteps, setOpenSteps] = useState<Set<number>>(() => new Set())
  const groupId = useId()
  const detailBaseId = `${groupId}-detail`
  const steps = messages.map((message) => ({ message, step: toolStepView(message, sandboxStarting) }))
  if (steps.length === 0) return null
  const failed = steps.filter(({ step }) => step.state === 'failed').length
  const pending = steps.filter(({ step }) => step.state === 'running' || step.state === 'starting').length
  const unavailable = steps.filter(({ step }) => step.state === 'unavailable').length
  const completed = steps.every(({ step }) => step.state === 'succeeded')

  const toggleStep = (id: number) => {
    setOpenSteps((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return (
    <div className="max-w-[800px]">
      <div className="overflow-hidden rounded-xl border border-ink-800 bg-ink-900/40">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={groupId}
          title={open ? 'Hide steps' : 'Show steps'}
          onClick={() => setOpen((value) => !value)}
          className="flex w-full items-center gap-2 px-3 py-2 text-left text-ink-400 transition-colors hover:bg-ink-500/[0.05]"
        >
          <SquareTerminal className="h-4 w-4 shrink-0 text-ink-500" aria-hidden="true" />
          <span className="shrink-0 text-[12px] font-medium text-ink-300">
            {processTitle(messages)}
          </span>
          {failed > 0 && <span className="shrink-0 text-[11px] text-bad">{failed} failed</span>}
          {pending > 0 && <span className="shrink-0 text-[11px] text-info">{pending} running</span>}
          {unavailable > 0 && <span className="shrink-0 text-[11px] text-warn">{unavailable} incomplete</span>}
          <span className="ml-auto flex shrink-0 items-center gap-1.5 text-[11px] text-ink-500">
            {durationMs !== undefined
              ? <span>Completed in {formatRunDuration(durationMs)}</span>
              : completed && <span>Completed</span>}
            <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', open && 'rotate-180')} aria-hidden="true" />
          </span>
        </button>

        {open && (
          <ul id={groupId} className="max-h-[55vh] space-y-0.5 overflow-y-auto border-t border-ink-800 px-2 py-2">
            {steps.map(({ message, step }) => {
              const expanded = openSteps.has(message.id)
              const detailId = `${detailBaseId}-${message.id}`
              return (
                <li key={message.id}>
                  <button
                    type="button"
                    aria-expanded={expanded}
                    aria-controls={detailId}
                    title={step.command || (step.state === 'succeeded' || step.state === 'failed' ? 'result' : '')}
                    onClick={() => toggleStep(message.id)}
                    className="flex w-full min-w-0 items-center gap-2 rounded-md px-1.5 py-1.5 text-left text-[11px] text-ink-400 transition-colors hover:bg-ink-500/[0.06]"
                  >
                    <StepToolIcon tool={step.tool} />
                    <span className="shrink-0 font-medium text-ink-300">{step.tool}</span>
                    <span className="shrink-0 text-ink-600" aria-hidden="true">›</span>
                    <span className="min-w-0 flex-1 truncate font-mono text-ink-400">
                      {step.command || (step.state === 'succeeded' || step.state === 'failed' ? 'result' : '(no arguments)')}
                    </span>
                    {message.partial && (
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-warn" aria-label="Partial result" />
                    )}
                    <StepStateIcon state={step.state} />
                    <ChevronRight
                      className={cn('h-3.5 w-3.5 shrink-0 text-ink-500 transition-transform', expanded && 'rotate-90')}
                      aria-hidden="true"
                    />
                  </button>

                  {expanded && (
                    <div id={detailId} className="mb-1 ml-5 space-y-2 border-l border-ink-800 pl-3">
                      {step.durationMs !== undefined && (
                        <p className="text-[11px] text-ink-500">Took {formatToolDuration(step.durationMs)}</p>
                      )}
                      {step.argumentsDetail && (
                        <div>
                          <p className="mb-1 text-[10px] font-medium uppercase tracking-wider text-ink-500">Arguments</p>
                          <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-ink-800 bg-ink-850/60 px-2.5 py-2 font-mono text-[11px] leading-relaxed text-ink-300">
                            {step.argumentsDetail}
                          </pre>
                        </div>
                      )}
                      <div>
                        <p className="mb-1 text-[10px] font-medium uppercase tracking-wider text-ink-500">Output</p>
                        <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-ink-800 bg-ink-850/60 px-2.5 py-2 font-mono text-[11px] leading-relaxed text-ink-200">
                          {step.detail || '(no output)'}
                        </pre>
                      </div>
                      {message.partial && <p className="text-[11px] text-warn">partial — not saved</p>}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}
