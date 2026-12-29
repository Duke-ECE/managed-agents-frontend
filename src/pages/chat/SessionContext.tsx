import { useState } from 'react'
import { Bot, Folder, Info } from 'lucide-react'
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '../../components/ui/dialog'
import { cn } from '../../utils/format'
import type { AgentTemplate, SessionRecord } from '../../lib/chat-api'
import type { SessionProject } from '../../lib/session-projects'

function formatDate(value?: string) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
}

/**
 * Read-only context inspector for an existing chat. It shows the durable
 * session identity, the active agent template's LLM/tools/prompt, and the
 * linked project. It never exposes credentials: agent reads omit API keys and
 * the transcript's config turns are already redacted by session-manager.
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
  const agentId = session?.agent_id
  const agentName = agent?.name
    ?? (agentId
      ? (agentLoading ? 'Loading agent…' : 'Agent unavailable')
      : session
        ? 'No agent template'
        : sessionLoading ? 'Loading chat…' : 'Unknown')
  const model = session?.llm_model || agent?.llm_model || (sessionLoading || agentLoading ? 'Loading…' : '')
  const provider = agentId
    ? (agent ? (agent.llm_mode === 'custom' ? 'Custom endpoint' : 'Platform default') : (agentLoading ? 'Loading…' : 'Unavailable'))
    : (session ? 'No agent template' : sessionLoading ? 'Loading…' : 'Unavailable')
  const tools = !agent
    ? (agentLoading || sessionLoading ? 'Loading…' : 'Unavailable')
    : agent.tools.length > 0 ? agent.tools.join(', ') : 'All built-in tools'
  const prompt = agent?.system_prompt?.trim() ?? ''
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
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 font-display text-[16px]">
            <Info className="h-4 w-4 text-accent" aria-hidden="true" />
            Session context
          </DialogTitle>
          <DialogDescription className="text-[12px] leading-relaxed text-ink-400">
            Read-only details for this chat. The system prompt and tools come from the active agent template; credentials are never shown.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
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
            {agent?.llm_mode === 'custom' && agent.llm_base_url && (
              <>
                <dt className="text-ink-400">Endpoint</dt>
                <dd className="min-w-0 break-all font-mono text-[11px] text-ink-300">{agent.llm_base_url}</dd>
              </>
            )}
            <dt className="text-ink-400">Tools</dt>
            <dd className="min-w-0 break-words text-ink-200">{tools}</dd>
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
              <span className="text-[10px] font-normal text-ink-500">current agent template</span>
            </p>
            {agentLoading || sessionLoading ? (
              <p role="status" className="text-[12px] text-ink-400">Loading agent template…</p>
            ) : agent ? (
              prompt
                ? (
                  <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-ink-800 bg-ink-850/60 px-3 py-2 font-mono text-[11px] leading-relaxed text-ink-200">
                    {prompt}
                  </pre>
                )
                : <p className="text-[12px] text-ink-400">This agent template has no system prompt.</p>
            ) : (
              <p className="text-[12px] text-ink-400">
                {agentId
                  ? 'The agent template for this chat is unavailable, so its system prompt cannot be shown.'
                  : session
                    ? 'This chat has no agent template attached.'
                    : 'Session details are unavailable for this chat in the loaded chat list.'}
              </p>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
