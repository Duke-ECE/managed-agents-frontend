import { useId, useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { cn } from '../../utils/format'
import { formatRunDuration } from '../../lib/chat-timeline'
import {
  hasInjectedContext, instructionStatusLabel, toolParametersText,
  type InjectedContextSnapshot, type RecordedExtraContext, type RecordedToolDefinition,
} from '../../lib/session-context'

function ContextPromptRow({ label, source, content }: {
  label: string
  source?: string
  content: string
}) {
  return (
    <details className="group rounded-lg border border-ink-800 bg-ink-850/40">
      <summary className="flex min-h-9 cursor-pointer list-none items-center gap-2 rounded-lg px-2.5 py-2 text-[12px] text-ink-200 hover:bg-ink-500/[0.05]">
        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-ink-500 transition-transform group-open:rotate-90" aria-hidden="true" />
        <span className="font-medium">{label}</span>
        {source && <span className="min-w-0 truncate text-[11px] text-ink-500">{source}</span>}
      </summary>
      <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words border-t border-ink-800 px-3 py-2 font-mono text-[11px] leading-relaxed text-ink-200">
        {content}
      </pre>
    </details>
  )
}

function ToolDefinitionRow({ tool }: { tool: RecordedToolDefinition }) {
  return (
    <details className="group rounded-lg border border-ink-800 bg-ink-850/40">
      <summary className="flex min-h-9 cursor-pointer list-none items-center gap-2 rounded-lg px-2.5 py-2 text-[12px] text-ink-200 hover:bg-ink-500/[0.05]">
        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-ink-500 transition-transform group-open:rotate-90" aria-hidden="true" />
        <span className="font-mono text-[11px] font-medium text-accent-fg">{tool.name}</span>
        {tool.description && (
          <span className="min-w-0 truncate text-[11px] text-ink-400">{tool.description}</span>
        )}
      </summary>
      <div className="space-y-2 border-t border-ink-800 px-3 py-2">
        {tool.description && (
          <p className="text-[11px] leading-relaxed text-ink-300">{tool.description}</p>
        )}
        <div>
          <p className="mb-1 text-[10px] font-medium uppercase tracking-wider text-ink-500">Parameters</p>
          <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-ink-800 bg-ink-900/60 px-2.5 py-2 font-mono text-[10px] leading-relaxed text-ink-300">
            {toolParametersText(tool.parameters)}
          </pre>
        </div>
      </div>
    </details>
  )
}

function ContextEntryRow({ entry }: { entry: RecordedExtraContext }) {
  const label = entry.status ? `${entry.label} — ${instructionStatusLabel(entry.status)}` : entry.label
  if (entry.content) return <ContextPromptRow label={label} content={entry.content} />
  return (
    <p className="rounded-lg border border-ink-800 bg-ink-850/40 px-2.5 py-2 text-[11px] text-ink-400">
      <span className="font-medium text-ink-200">{entry.label}</span>
      {entry.status && <> — {instructionStatusLabel(entry.status)}</>}
      {entry.observedBytes !== undefined && entry.observedBytes > 0 && ` (${entry.observedBytes} bytes)`}
    </p>
  )
}

/** Full injected-context view for one turn: system prompt, instruction and
 * other context records, tool definitions, and the frozen model config. */
export function InjectedContextDetails({ context }: { context: InjectedContextSnapshot }) {
  const systemPrompt = context.systemPrompt?.content.trim() ? context.systemPrompt : undefined
  const instructionEntries = context.contextEntries
    .filter((entry) => entry.status !== undefined && entry.content.trim() !== '')
  const otherEntries = context.contextEntries
    .filter((entry) => entry.status === undefined && entry.content.trim() !== '')
  const modelConfig = context.modelConfig
  const modelText = [
    modelConfig?.model ? `Model: ${modelConfig.model}` : '',
    modelConfig?.baseUrl ? `Endpoint: ${modelConfig.baseUrl}` : '',
  ].filter(Boolean).join('\n')
  const entryRows = [...instructionEntries, ...otherEntries]
  return (
    <div className="space-y-1.5">
      {systemPrompt && (
        <ContextPromptRow label="System prompt" content={systemPrompt.content} />
      )}
      {entryRows.length > 0 && (
        <div className="space-y-1.5">
          <p className="px-1 text-[10px] font-medium uppercase tracking-wider text-ink-500">Context injection</p>
          {entryRows.map((entry) => (
            <ContextEntryRow key={`${entry.status ? 'instruction' : 'context'}-${entry.label}`} entry={entry} />
          ))}
        </div>
      )}
      {context.toolDefinitions.length > 0 && (
        <details className="group rounded-lg border border-ink-800 bg-ink-850/40">
          <summary className="flex min-h-9 cursor-pointer list-none items-center gap-2 rounded-lg px-2.5 py-2 text-[12px] text-ink-200 hover:bg-ink-500/[0.05]">
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-ink-500 transition-transform group-open:rotate-90" aria-hidden="true" />
            <span className="font-medium">Tool definitions</span>
            <span className="text-[11px] text-ink-500">
              {context.toolDefinitions.length} {context.toolDefinitions.length === 1 ? 'tool' : 'tools'}
            </span>
          </summary>
          <div className="space-y-1 border-t border-ink-800 px-2 py-2">
            {context.toolDefinitions.map((tool) => (
              <ToolDefinitionRow key={tool.name} tool={tool} />
            ))}
          </div>
        </details>
      )}
      {modelText && <ContextPromptRow label="Model config" content={modelText} />}
    </div>
  )
}

/** Completed-turn process disclosure: `Completed in …` opens the context that
 * was injected for that turn, matching the harness-style trace. */
export default function TurnProcess({
  durationMs, context, defaultOpen = false,
}: {
  durationMs?: number
  context?: InjectedContextSnapshot
  defaultOpen?: boolean
}) {
  const [open, setOpen] = useState(defaultOpen)
  const id = useId()
  const available = hasInjectedContext(context)
  if (durationMs === undefined && !available) return null
  if (!available) {
    return (
      <div className="max-w-[800px]">
        <span className="text-[11px] text-ink-500">Completed in {formatRunDuration(durationMs!)}</span>
      </div>
    )
  }
  return (
    <div className="max-w-[800px]">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        title={open ? 'Hide context injection' : 'Show context injection'}
        onClick={() => setOpen((value) => !value)}
        className="flex items-center gap-1.5 text-[11px] text-ink-500 transition-colors hover:text-ink-200"
      >
        <span>
          {durationMs !== undefined ? `Completed in ${formatRunDuration(durationMs)}` : 'Turn process'}
        </span>
        <ChevronDown
          className={cn('h-3.5 w-3.5 transition-transform', open && 'rotate-180')}
          aria-hidden="true"
        />
      </button>
      {open && (
        <div id={id} className="mt-1.5 rounded-xl border border-ink-800 bg-ink-900/40 p-2">
          <InjectedContextDetails context={context!} />
        </div>
      )}
    </div>
  )
}
