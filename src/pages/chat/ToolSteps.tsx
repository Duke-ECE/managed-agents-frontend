import { useId, useState } from 'react'
import { AlertTriangle, Boxes, ChevronDown, CircleCheck, CircleX, Loader2, SquareTerminal } from 'lucide-react'
import { cn } from '../../utils/format'
import { toolStepView, type ChatMessage, type ToolStepState } from '../../lib/chat-timeline'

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

/**
 * One run of consecutive tool executions in a turn. The compact summary always
 * shows the tool, a one-line argument summary, and the status of the first few
 * steps; expanding reveals full arguments and output for every step.
 */
export default function ToolSteps({ messages, sandboxStarting }: {
  messages: ChatMessage[]
  sandboxStarting: boolean
}) {
  const [open, setOpen] = useState(false)
  const detailId = useId()
  const steps = messages.map((message) => ({ message, step: toolStepView(message, sandboxStarting) }))
  if (steps.length === 0) return null
  const failed = steps.filter(({ step }) => step.state === 'failed').length
  const pending = steps.filter(({ step }) => step.state === 'running' || step.state === 'starting').length
  const preview = open ? steps : steps.slice(0, 3)
  const hidden = steps.length - preview.length

  return (
    <div className="max-w-[800px]">
      <div className="overflow-hidden rounded-xl border border-ink-800 bg-ink-900/40">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={detailId}
          onClick={() => setOpen((value) => !value)}
          className="flex w-full items-center gap-2 px-3 py-2 text-left text-ink-400 transition-colors hover:bg-ink-500/[0.05]"
        >
          <SquareTerminal className="h-4 w-4 shrink-0 text-ink-500" aria-hidden="true" />
          <span className="shrink-0 text-[12px] font-medium text-ink-300">
            {steps.length === 1 ? 'Execution step' : 'Execution steps'}
          </span>
          <span className="shrink-0 rounded-full border border-ink-700 px-1.5 text-[10px] tabular-nums text-ink-400">
            {steps.length}
          </span>
          {failed > 0 && <span className="shrink-0 text-[11px] text-bad">{failed} failed</span>}
          {pending > 0 && <span className="shrink-0 text-[11px] text-info">{pending} running</span>}
          <span className="ml-auto flex shrink-0 items-center gap-1 text-[11px] text-ink-500">
            {open ? 'Hide details' : 'Show details'}
            <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', open && 'rotate-180')} aria-hidden="true" />
          </span>
        </button>

        <ul className="space-y-1 px-3 pb-2">
          {preview.map(({ message, step }) => (
            <li key={message.id} className="flex min-w-0 items-center gap-2 text-[11px]">
              <span className="shrink-0 font-medium text-ink-300">{step.tool}</span>
              <span className="shrink-0 text-ink-600" aria-hidden="true">›</span>
              <span
                className="min-w-0 flex-1 truncate font-mono text-ink-400"
                title={step.command || (step.state === 'succeeded' || step.state === 'failed' ? 'result' : '')}
              >
                {step.command || (step.state === 'succeeded' || step.state === 'failed' ? 'result' : '(no arguments)')}
              </span>
              {message.partial && <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-warn" aria-label="Partial result" />}
              <StepStateIcon state={step.state} />
            </li>
          ))}
          {!open && hidden > 0 && (
            <li className="text-[11px] text-ink-500">+{hidden} more {hidden === 1 ? 'step' : 'steps'}</li>
          )}
        </ul>

        {open && (
          <div id={detailId} className="max-h-[55vh] space-y-3 overflow-y-auto border-t border-ink-800 px-3 py-2">
            {steps.map(({ message, step }) => (
              <div key={message.id} className="text-[12px]">
                <div className="mb-1 flex flex-wrap items-center gap-2 text-[11px]">
                  <span className="font-medium text-ink-200">{step.tool}</span>
                  <StepStateIcon state={step.state} />
                  <span className="text-ink-500">{stateLabel[step.state]}</span>
                  {message.partial && <span className="text-warn">partial — not saved</span>}
                </div>
                {step.command && (
                  <pre className="mb-2 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-ink-800 bg-ink-850/60 px-2.5 py-2 font-mono text-[11px] text-ink-300">
                    {step.command}
                  </pre>
                )}
                <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-ink-800 bg-ink-850/60 px-2.5 py-2 font-mono text-[11px] leading-relaxed text-ink-200">
                  {step.detail || '(no output)'}
                </pre>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
