import { useEffect, useState } from 'react'
import { Bot, ChevronRight, Folder, Info } from 'lucide-react'
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '../../components/ui/dialog'
import { cn } from '../../utils/format'
import { getTranscript, type AgentTemplate, type SessionRecord } from '../../lib/chat-api'
import {
  extractRecordedSessionContext, type RecordedExtraContext, type RecordedSessionContext,
  type RecordedSystemPrompt, type RecordedToolDefinition, instructionStatusLabel, toolParametersText,
} from '../../lib/session-context'
import type { SessionProject } from '../../lib/session-projects'

function formatDate(value?: string) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
}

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

/**
 * Read-only injected-context inspector for an existing chat. It first loads
 * the full recorded transcript so it can show the session's actual persisted
 * system prompt(s) and frozen model configuration, with the current agent
 * template prompt as a clearly labeled fallback. Credentials are never shown:
 * agent reads omit API keys and the transcript's config turns are redacted by
 * session-manager; the parser also drops any api_key defensively.
 */
export default function SessionContext({
  sessionId,
  session,
  title,
  sessionLoading,
  agent,
  agentLoading,
  project,
  projectsState,
}: {
  sessionId: string
  session?: SessionRecord
  title: string
  sessionLoading: boolean
  agent?: AgentTemplate
  agentLoading: boolean
  project?: SessionProject
  projectsState: 'loading' | 'unavailable' | 'ready'
}) {
  const [open, setOpen] = useState(false)
  const [recorded, setRecorded] = useState<RecordedSessionContext | null>(null)
  const [contextLoading, setContextLoading] = useState(false)
  const [contextError, setContextError] = useState('')

  useEffect(() => {
    if (!open) return
    const abort = new AbortController()
    let cancelled = false
    setContextLoading(true)
    setContextError('')
    setRecorded(null)
    getTranscript(sessionId, { limit: 0, signal: abort.signal })
      .then((page) => {
        if (cancelled) return
        setRecorded(extractRecordedSessionContext(page.messages))
      })
      .catch(() => {
        if (!cancelled) setContextError('Could not load the recorded session context.')
      })
      .finally(() => {
        if (!cancelled) setContextLoading(false)
      })
    return () => {
      cancelled = true
      abort.abort()
    }
  }, [open, sessionId])

  const agentId = session?.agent_id
  const agentName = agent?.name
    ?? (agentId
      ? (agentLoading ? 'Loading agent…' : 'Agent unavailable')
      : session
        ? 'No agent template'
        : sessionLoading ? 'Loading chat…' : 'Unknown')
  const latestConfig = recorded?.modelConfigs[recorded.modelConfigs.length - 1]
  const model = latestConfig?.model || session?.llm_model || agent?.llm_model || (sessionLoading || agentLoading ? 'Loading…' : '')
  const provider = agentId
    ? (agent ? (agent.llm_mode === 'custom' ? 'Custom endpoint' : 'Platform default') : (agentLoading ? 'Loading…' : 'Unavailable'))
    : (session ? 'No agent template' : sessionLoading ? 'Loading…' : 'Unavailable')
  const endpoint = latestConfig?.baseUrl
    || (agent?.llm_mode === 'custom' ? agent.llm_base_url : '')
  const tools = !agent
    ? (agentLoading || sessionLoading ? 'Loading…' : 'Unavailable')
    : agent.tools.length > 0 ? agent.tools.join(', ') : 'All built-in tools'
  const currentPrompt = agent?.system_prompt?.trim() ?? ''
  const recordedPrompts: RecordedSystemPrompt[] = recorded?.systemPrompts ?? []
  const latestRecordedPrompt = recordedPrompts[recordedPrompts.length - 1]?.content.trim()
  const currentDiffers = Boolean(latestRecordedPrompt && currentPrompt && latestRecordedPrompt !== currentPrompt)
  const extraContext: RecordedExtraContext[] = recorded?.extraContext ?? []
  const recordedToolDefinitions = recorded?.toolDefinitions ?? []
  const instructionEntries = extraContext.filter((entry) => entry.status !== undefined)
  const otherExtraContext = extraContext.filter((entry) => entry.status === undefined)
  const toolRows: RecordedToolDefinition[] = recordedToolDefinitions
  const projectValue = project?.title ?? (
    projectsState === 'loading'
      ? 'Loading projects…'
      : projectsState === 'unavailable' ? 'Project details unavailable' : 'Not in a project'
  )

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className="inline-flex h-7 max-w-full shrink-0 items-center gap-1.5 rounded-full border border-ink-700 bg-ink-850 px-2.5 text-[11px] text-ink-300 transition-colors hover:border-ink-500 hover:text-ink-100"
      >
        <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Context</span>
      </button>
      <DialogContent className="max-h-[90vh] grid-cols-[minmax(0,1fr)] overflow-x-hidden overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 font-display text-[16px]">
            <Info className="h-4 w-4 text-accent" aria-hidden="true" />
            Session context
          </DialogTitle>
          <DialogDescription className="text-[12px] leading-relaxed text-ink-400">
            Read-only session metadata and the context actually injected into this chat. Recorded prompts and model settings come from the session transcript; credentials are never shown.
          </DialogDescription>
        </DialogHeader>

        <div className="min-w-0 space-y-3">
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-[12px]">
            <dt className="text-ink-400">Chat</dt>
            <dd className="min-w-0 break-words text-ink-100">
              {title || session?.title || (sessionLoading ? 'Loading chat…' : 'Untitled chat')}
              <span className={cn(
                'ml-2 inline-block rounded border px-1.5 py-px align-middle text-[10px]',
                session?.status !== 'active'
                  ? 'border-ink-700 text-ink-400'
                  : 'border-good-line bg-good-soft text-good',
              )}>
                {session?.status === 'ended' ? 'Ended' : session ? 'Active' : sessionLoading ? 'Loading…' : 'Unknown'}
              </span>
            </dd>
            <dt className="text-ink-400">Chat ID</dt>
            <dd className="min-w-0 break-all font-mono text-[11px] text-ink-300">{sessionId}</dd>
            <dt className="flex items-center gap-1.5 text-ink-400"><Bot className="h-3.5 w-3.5" aria-hidden="true" />Agent</dt>
            <dd className="min-w-0 break-words text-ink-100">{agentName}</dd>
            <dt className="text-ink-400">Model</dt>
            <dd className="min-w-0 break-all font-mono text-[11px] text-ink-200">{model || 'Unavailable'}</dd>
            <dt className="text-ink-400">Provider</dt>
            <dd className="text-ink-200">{provider}</dd>
            {endpoint && (
              <>
                <dt className="text-ink-400">Endpoint</dt>
                <dd className="min-w-0 break-all font-mono text-[11px] text-ink-300">{endpoint}</dd>
              </>
            )}
            <dt className="text-ink-400">Tools</dt>
            <dd className="min-w-0 break-words text-ink-200">
              {toolRows.length > 0
                ? toolRows.map((tool) => tool.name).join(', ')
                : tools}
              {toolRows.length > 0 && (
                <span className="mt-0.5 block text-[10px] text-ink-500">
                  Model-facing definitions recorded in the transcript
                </span>
              )}
            </dd>
            <dt className="flex items-center gap-1.5 text-ink-400"><Folder className="h-3.5 w-3.5" aria-hidden="true" />Project</dt>
            <dd className="min-w-0 break-words text-ink-100">
              {projectValue}
              {project?.id && <span className="mt-0.5 block break-all font-mono text-[11px] text-ink-400">{project.id}</span>}
            </dd>
            <dt className="text-ink-400">Created</dt>
            <dd className="text-ink-200">{formatDate(session?.created_at)}</dd>
            <dt className="text-ink-400">Last active</dt>
            <dd className="text-ink-200">{formatDate(session?.last_active)}</dd>
          </dl>

          <div className="border-t border-ink-800 pt-3">
            <p className="mb-1.5 flex flex-wrap items-center gap-2 text-[12px] font-medium text-ink-200">
              System prompt
              <span className="text-[10px] font-normal text-ink-500">
                {recordedPrompts.length > 0 ? 'recorded in session transcript' : 'current agent template'}
              </span>
            </p>
            {contextLoading && recordedPrompts.length === 0 ? (
              <p role="status" className="text-[12px] text-ink-400">Loading recorded session context…</p>
            ) : recordedPrompts.length > 0 ? (
              <div className="space-y-1.5">
                {recordedPrompts.map((prompt, index) => (
                  <ContextPromptRow
                    key={`${prompt.createdAt ?? 'prompt'}-${index}`}
                    label={prompt.update ? 'System prompt updated' : 'System prompt'}
                    source="Agent template"
                    content={prompt.content}
                  />
                ))}
                {currentDiffers && currentPrompt && (
                  <>
                    <p className="text-[11px] leading-relaxed text-ink-500">
                      The current agent template prompt differs from the last recorded prompt. The next turn uses the current template prompt.
                    </p>
                    <ContextPromptRow
                      label="Current agent template prompt"
                      source={agent?.name}
                      content={currentPrompt}
                    />
                  </>
                )}
              </div>
            ) : !contextLoading && agentLoading ? (
              <p role="status" className="text-[12px] text-ink-400">Loading agent template…</p>
            ) : currentPrompt ? (
              <ContextPromptRow label="Current agent template prompt" source={agent?.name} content={currentPrompt} />
            ) : (
              <p className="text-[12px] text-ink-400">
                {contextError ??
                  (agentId
                    ? 'No system prompt is recorded, and the agent template for this chat is unavailable.'
                    : session
                      ? 'This chat has no agent template attached.'
                      : 'Session details are unavailable for this chat in the loaded chat list.')}
              </p>
            )}
            {contextError && (recordedPrompts.length > 0 || currentPrompt) && (
              <p role="alert" className="mt-1.5 text-[11px] text-warn">{contextError}</p>
            )}
          </div>

          <div className="border-t border-ink-800 pt-3">
            <p className="mb-1.5 flex flex-wrap items-center gap-2 text-[12px] font-medium text-ink-200">
              Workspace instructions
              {instructionEntries.length > 0 && (
                <span className="text-[10px] font-normal text-ink-500">recorded in session transcript</span>
              )}
            </p>
            {contextLoading && instructionEntries.length === 0 ? (
              <p role="status" className="text-[12px] text-ink-400">Loading workspace instructions…</p>
            ) : instructionEntries.length > 0 ? (
              <div className="space-y-1.5">
                {instructionEntries.map((entry, index) => (
                  entry.content ? (
                    <ContextPromptRow
                      key={`${entry.createdAt ?? 'instruction'}-${index}`}
                      label={`${entry.label} — ${instructionStatusLabel(entry.status)}`}
                      source={entry.createdAt ? formatDate(entry.createdAt) : undefined}
                      content={entry.content}
                    />
                  ) : (
                    <p key={`${entry.createdAt ?? 'instruction'}-${index}`} className="rounded-lg border border-ink-800 bg-ink-850/40 px-2.5 py-2 text-[11px] text-ink-400">
                      <span className="font-medium text-ink-200">{entry.label}</span>
                      {' — '}
                      {instructionStatusLabel(entry.status)}
                      {entry.observedBytes !== undefined && entry.observedBytes > 0 && ` (${entry.observedBytes} bytes)`}
                    </p>
                  )
                ))}
              </div>
            ) : (
              <p className="text-[11px] leading-relaxed text-ink-500">
                No workspace instruction file (such as AGENTS.md) is recorded for this session.
              </p>
            )}
          </div>

          {recordedToolDefinitions.length > 0 && (
            <div className="border-t border-ink-800 pt-3">
              <p className="mb-1.5 flex flex-wrap items-center gap-2 text-[12px] font-medium text-ink-200">
                Tool definitions
                <span className="text-[10px] font-normal text-ink-500">
                  {recordedToolDefinitions.length} recorded for the model
                </span>
              </p>
              <div className="space-y-1.5">
                {recordedToolDefinitions.map((tool) => (
                  <ToolDefinitionRow key={tool.name} tool={tool} />
                ))}
              </div>
            </div>
          )}

          {otherExtraContext.length > 0 && (
            <div className="border-t border-ink-800 pt-3">
              <p className="mb-1.5 text-[12px] font-medium text-ink-200">Additional injected context</p>
              <div className="space-y-1.5">
                {otherExtraContext.map((entry, index) => (
                  <ContextPromptRow
                    key={`${entry.createdAt ?? 'context'}-${index}`}
                    label={entry.label}
                    source={entry.createdAt ? formatDate(entry.createdAt) : undefined}
                    content={entry.content}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
