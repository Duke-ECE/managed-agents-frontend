import {
  useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent, type ReactNode,
} from 'react'
import { Link, useLocation, useNavigate, useOutletContext, useParams } from 'react-router-dom'
import {
  AlertTriangle, Bot, Boxes, ChevronDown, CircleCheck, CircleX, Loader2,
  PanelLeftOpen, SendHorizontal, Square, SquareTerminal,
} from 'lucide-react'
import { Button } from '../../components/ui/button'
import { NativeSelect } from '../../components/ui/native-select'
import { cn } from '../../utils/format'
import ChatSidebar from './ChatSidebar'
import Markdown from './Markdown'
import { WorkspaceStatus } from './WorkspaceStatus'
import { WorkspacePicker } from './WorkspacePicker'
import { rememberWorkspace, type WorkspaceChoice } from '../../lib/workspace-choices'
import {
  readCachedSessionProjects, writeCachedSessionProjects, type SessionProject,
} from '../../lib/session-projects'
import { SwrCache, TRANSCRIPT_STORAGE_PREFIX } from './transcript-cache'
import {
  ApiError,
  createSession,
  deleteSession,
  fetchMe,
  getSandboxUsage,
  getTranscript,
  getWorkspace,
  isPlatform,
  listAgents,
  listSessions,
  purgeSession,
  renameWorkspace,
  renameSession,
  streamSessionMessage,
  turnUsage,
  PLATFORM_AGENT_ID,
  type AgentTemplate,
  type DonePayload,
  type ErrorPayload,
  type MeInfo,
  type SessionRecord,
  type TextDeltaPayload,
  type ToolCallPayload,
  type ToolResultPayload,
  type TranscriptMessage,
} from '../../lib/chat-api'

const SESSIONS_PAGE_SIZE = 50
const HISTORY_PAGE_SIZE = 50
const LAST_AGENT_KEY = 'managed-agents-last-agent'
const workspaceSharing = import.meta.env.VITE_WORKSPACE_SHARING === '1'
const projectGroupingEnabled = workspaceSharing && import.meta.env.VITE_WORKSPACE_LIFECYCLE === '1'
const SIDEBAR_WIDTH_KEY = 'managed-agents-chat-sidebar-width'
const DEFAULT_SIDEBAR_WIDTH = 288
const MIN_SIDEBAR_WIDTH = 220
const MAX_SIDEBAR_WIDTH = 520
const SIDEBAR_WIDTH_STEP = 16

function clampSidebarWidth(width: number) {
  return Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, Math.round(width)))
}

function storedSidebarWidth() {
  try {
    const stored = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY))
    return Number.isFinite(stored) && stored > 0 ? clampSidebarWidth(stored) : DEFAULT_SIDEBAR_WIDTH
  } catch {
    return DEFAULT_SIDEBAR_WIDTH
  }
}

function rememberedAgentId(): string {
  try {
    return localStorage.getItem(LAST_AGENT_KEY) ?? ''
  } catch {
    return ''
  }
}

function rememberAgentId(id: string) {
  try {
    localStorage.setItem(LAST_AGENT_KEY, id)
  } catch {
    // Agent preference is optional when storage is unavailable.
  }
}

interface ToolEventItem {
  kind: 'tool_call' | 'tool_result'
  data: unknown
}

interface ChatMessage {
  id: number
  /** durable transcript seq; undefined for live, not-yet-saved turns */
  seq?: number
  role: 'user' | 'assistant' | 'tool'
  text: string
  tools: ToolEventItem[]
  done: boolean
  error: string | null
  usage: DonePayload | null
  /** the stream broke (error/abort) mid-turn — this text was never written
   * to the durable transcript */
  partial: boolean
}

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError'
}

/** Extract the display text from a turn's JSON-encoded content_json. */
function turnText(contentJson: string): string {
  try {
    const parsed = JSON.parse(contentJson) as { content?: unknown }
    if (parsed && typeof parsed.content === 'string') return parsed.content
  } catch {
    // fall through — show the raw payload
  }
  return contentJson
}

function toolName(item: ToolEventItem): string | undefined {
  const data = item.data as { tool?: unknown } | null
  return typeof data?.tool === 'string' ? data.tool : undefined
}

function appendToolEvent(messages: ChatMessage[], item: ToolEventItem, nextId: () => number, seq?: number, beforeId?: number): ChatMessage[] {
  const insertAt = beforeId == null ? messages.length : messages.findIndex((msg) => msg.id === beforeId)
  const index = insertAt < 0 ? messages.length : insertAt
  const last = messages[index - 1]
  if (item.kind === 'tool_result' && last?.role === 'tool' && last.tools.length === 1 &&
      last.tools[0].kind === 'tool_call' && toolName(last.tools[0]) === toolName(item)) {
    return [...messages.slice(0, index - 1), { ...last, tools: [...last.tools, item], done: true }, ...messages.slice(index)]
  }
  return [...messages.slice(0, index), {
    id: nextId(), seq, role: 'tool', text: '', tools: [item],
    done: item.kind === 'tool_result', error: null, usage: null, partial: false,
  }, ...messages.slice(index)]
}

/** Runtime storage writes assistant text before its tool events. Render the
 * completed answer after those events, within each user turn. */
function transcriptToMessages(turns: TranscriptMessage[], nextId: () => number): ChatMessage[] {
  let msgs: ChatMessage[] = []
  let pendingAssistant: ChatMessage[] = []
  const flushAssistant = () => {
    msgs.push(...pendingAssistant)
    pendingAssistant = []
  }
  for (const turn of turns) {
    if (turn.role === 'tool_call' || turn.role === 'tool_result') {
      let data: unknown = turn.content_json
      try { data = JSON.parse(turn.content_json) } catch { /* keep the raw string */ }
      msgs = appendToolEvent(msgs, { kind: turn.role, data }, nextId, turn.seq)
      continue
    }
    // System prompts and config turns are session metadata (the persisted
    // prompt and the redacted LLM triple), not chat content — skip both.
    if (turn.role === 'system' || turn.role === 'config') continue
    if (turn.role !== 'user' && turn.role !== 'assistant') continue
    if (turn.role === 'user') flushAssistant()
    const message: ChatMessage = {
      id: nextId(),
      seq: turn.seq,
      role: turn.role,
      text: turnText(turn.content_json),
      tools: [],
      done: true,
      error: null,
      usage: turn.role === 'assistant' ? turnUsage(turn.content_json) : null,
      partial: false,
    }
    if (turn.role === 'assistant') pendingAssistant.push(message)
    else msgs.push(message)
  }
  flushAssistant()
  return msgs
}

/* ------------------------------ Conversation entries ------------------------------ */

function toolArguments(item: ToolEventItem | undefined): string {
  if (!item) return ''
  const raw = (item.data as ToolCallPayload | null)?.arguments_json
  if (!raw) return ''
  try {
    const args = JSON.parse(raw) as Record<string, unknown>
    const value = args.command ?? args.path
    return typeof value === 'string' ? value : raw
  } catch {
    return raw
  }
}

function SandboxBootDots() {
  return (
    <span className="inline-flex items-center gap-0.5" aria-hidden="true">
      {[0, 1, 2].map((index) => (
        <span
          key={index}
          className="h-1 w-1 rounded-full bg-info animate-sandbox-boot"
          style={{ animationDelay: `${index * 0.15}s` }}
        />
      ))}
    </span>
  )
}

function SandboxStarting({ compact = false, announce = false }: { compact?: boolean; announce?: boolean }) {
  if (compact) {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-info-line bg-info-soft px-1.5 py-0.5 text-[10px] font-medium text-info">
        Starting sandbox
        <SandboxBootDots />
      </span>
    )
  }
  return (
    <span
      role={announce ? 'status' : undefined}
      className="inline-flex items-center gap-2"
    >
      <span className="flex h-7 w-7 items-center justify-center rounded-md border border-info-line bg-info-soft">
        <Boxes className="h-4 w-4 text-info animate-sandbox-float" aria-hidden="true" />
      </span>
      <span className="flex items-center gap-1 text-[13px] text-info">
        Starting sandbox
        <SandboxBootDots />
      </span>
    </span>
  )
}

function ToolActivity({ msg, sandboxStarting }: { msg: ChatMessage; sandboxStarting: boolean }) {
  const call = msg.tools.find((item) => item.kind === 'tool_call')
  const result = msg.tools.find((item) => item.kind === 'tool_result')
  const payload = result?.data as ToolResultPayload | undefined
  const tool = toolName(call ?? result!) ?? 'tool'
  const name = tool === 'bash' ? 'shell' : tool
  const command = toolArguments(call)
  const failed = payload?.ok === false
  const startingSandbox = sandboxStarting && !msg.done && !result && Boolean(call)
  const detail = result
    ? String(failed ? payload?.error ?? 'Tool failed' : payload?.output ?? '')
    : msg.done ? 'No saved result' : startingSandbox ? 'Starting sandbox…' : 'Running…'
  return (
    <details className="group max-w-[800px] text-[12px]">
      <summary className="flex min-h-8 cursor-pointer list-none items-center gap-2 rounded-md px-2 py-1 text-ink-400 hover:bg-ink-850 marker:hidden">
        <SquareTerminal className="h-4 w-4 shrink-0 text-ink-500" aria-hidden="true" />
        <span className="shrink-0 font-medium text-ink-300">{name}</span>
        <span className="shrink-0 text-ink-600">›</span>
        {startingSandbox && <SandboxStarting compact />}
        <span className="min-w-0 flex-1 truncate font-mono" title={command}>{command || (call ? '(no arguments)' : 'result')}</span>
        {msg.partial ? <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-warn" aria-label="Partial result" /> : result ? failed
          ? <CircleX className="h-4 w-4 shrink-0 text-bad" aria-label="Failed" />
          : <CircleCheck className="h-4 w-4 shrink-0 text-good" aria-label="Succeeded" />
          : startingSandbox
            ? <Boxes className="h-4 w-4 shrink-0 text-info animate-sandbox-float" aria-label="Starting sandbox" />
            : <Loader2 className={cn('h-4 w-4 shrink-0 text-ink-400', !msg.done && 'animate-spin')} aria-label={msg.done ? 'Result unavailable' : 'Running'} />}
        <ChevronDown className="h-3.5 w-3.5 shrink-0 transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      <div className="mt-1 rounded-lg border border-ink-700 bg-ink-850/60 px-3 py-2">
        {command && <pre className="mb-2 max-h-40 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] text-ink-300">{command}</pre>}
        <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-ink-200">{detail || '(no output)'}</pre>
        {msg.partial && <p className="mt-2 text-[11px] text-warn">partial — not saved</p>}
      </div>
    </details>
  )
}

function MessageBubble({ msg, sandboxStarting }: { msg: ChatMessage; sandboxStarting: boolean }) {
  if (msg.role === 'tool') return <ToolActivity msg={msg} sandboxStarting={sandboxStarting} />

  if (msg.role === 'user') {
    return (
      <div className="flex justify-end">
        <div className="max-w-[82%] rounded-2xl bg-accent/15 px-4 py-3">
          <p className="whitespace-pre-wrap text-[14px] leading-relaxed text-ink-100">{msg.text}</p>
        </div>
      </div>
    )
  }

  if (!msg.text && msg.done && !msg.error && !msg.partial && !msg.usage) return null

  return (
    <div className="max-w-[800px] py-1">
      <div className="text-ink-100">
        {msg.text && <Markdown text={msg.text} />}
        {!msg.text && !msg.done && !msg.error && (
          sandboxStarting ? (
            <SandboxStarting announce />
          ) : (
            <p className="flex items-center gap-2 text-[13px] text-ink-500">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> thinking…
            </p>
          )
        )}
        {msg.error && (
          <div className="mt-1 flex items-start gap-1.5 rounded-lg border border-bad-line bg-bad-soft px-2.5 py-1.5 text-[12px] text-bad">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{msg.error}</span>
          </div>
        )}
        {msg.done && msg.usage && (msg.usage.input_tokens != null || msg.usage.output_tokens != null) && (
          <div className="mt-2 font-mono text-[10px] text-ink-500">
            tokens: ↑ {msg.usage.input_tokens ?? '—'} · ↓ {msg.usage.output_tokens ?? '—'}
          </div>
        )}
        {msg.done && msg.partial && (
          <div className="mt-2 font-mono text-[10px] text-warn">partial — not saved</div>
        )}
      </div>
    </div>
  )
}

/* --------------------------------- Page --------------------------------- */

export default function ChatPage() {
  const [mobileSessionsOpen, setMobileSessionsOpen] = useState(false)
  const { id: routeId = null } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const location = useLocation()
  const { setHeaderTitle } = useOutletContext<{ setHeaderTitle: (title: string | null) => void }>()

  // /api/me capability flags. null = unknown (fetch failed or in flight) —
  // degrade gracefully and let the backend be the gate.
  const [me, setMe] = useState<MeInfo | null>(null)

  // Agent templates for the new-chat picker and the in-chat name badge.
  // null = load in flight/failed — never block the chat on this.
  const [agents, setAgents] = useState<AgentTemplate[] | null>(null)
  // '' = nothing selected yet — every chat session runs an agent template, so
  // a fresh chat can't send until one is picked (see the default-pick below).
  const [selectedAgentId, setSelectedAgentId] = useState('')
  const [draftWorkspace, setDraftWorkspace] = useState<{ key: string; choice: WorkspaceChoice | null }>()
  const newProjectDraft = !routeId && workspaceSharing && location.state?.newProject === true
  const selectedWorkspace = newProjectDraft ? null : draftWorkspace?.key === location.key
    ? draftWorkspace.choice
    : (location.state?.workspace as WorkspaceChoice | undefined) ?? null
  const workspaceOwner = me?.user_id ?? ''
  const [endError, setEndError] = useState('')
  const [sidebarWidth, setSidebarWidth] = useState(storedSidebarWidth)
  const sidebarResizeRef = useRef<{ pointerId: number; startX: number; startWidth: number } | null>(null)
  const currentRoute = useRef(routeId)
  useEffect(() => { currentRoute.current = routeId }, [routeId])

  const [sessions, setSessions] = useState<SessionRecord[] | null>(null)
  const [sessionsError, setSessionsError] = useState<string | null>(null)
  const [sessionsHasMore, setSessionsHasMore] = useState(false)
  const [sessionsLoadingMore, setSessionsLoadingMore] = useState(false)
  const [sessionProjects, setSessionProjects] = useState<Record<string, SessionProject> | null>(null)
  const [projectLookupState, setProjectLookupState] = useState<'disabled' | 'loading' | 'ready' | 'unavailable'>(
    projectGroupingEnabled ? 'loading' : 'disabled',
  )
  const [titles, setTitles] = useState<Record<string, string>>({})
  const sessionTitle = routeId
    ? (sessions?.find(session => session.id === routeId)?.title || titles[routeId] || '')
    : ''
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [historyLoading, setHistoryLoading] = useState(false)
  const [hasMoreHistory, setHasMoreHistory] = useState(false)
  const [loadingEarlier, setLoadingEarlier] = useState(false)
  const [streaming, setStreaming] = useState(false)
  const [sandboxStarting, setSandboxStarting] = useState(false)
  const [sessionEnded, setSessionEnded] = useState(false)
  const [sessionMissing, setSessionMissing] = useState(false)
  const [historyError, setHistoryError] = useState<string | null>(null)

  useEffect(() => {
    setHeaderTitle(newProjectDraft ? 'New project' : routeId ? (sessionTitle || 'Chat') : 'New chat')
  }, [newProjectDraft, routeId, sessionTitle, setHeaderTitle])

  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_WIDTH_KEY, String(sidebarWidth))
    } catch {
      // Resizing still works for this page when storage is unavailable.
    }
  }, [sidebarWidth])

  useEffect(() => () => {
    document.body.style.removeProperty('user-select')
    document.body.style.removeProperty('cursor')
  }, [])

  const abortRef = useRef<AbortController | null>(null)
  const nextMsgId = useRef(1)
  const bottomRef = useRef<HTMLDivElement>(null)
  // Session created by the first message of a fresh /chat — the route change
  // it triggers must not wipe the live stream by reloading the transcript.
  const createdIdRef = useRef<string | null>(null)
  // Component-lifetime SWR transcript cache (sessionStorage-backed): revisits
  // render instantly from cache while the network copy revalidates.
  const cacheRef = useRef(new SwrCache<ChatMessage[]>(TRANSCRIPT_STORAGE_PREFIX))
  // Latest messages for the transcript effect's cleanup (cache on leave).
  const messagesRef = useRef<ChatMessage[]>([])
  // Set when the server answers 410/404/403 — never cache such a session.
  const sessionGoneRef = useRef(false)
  // Transcript pagination for the open session: every seq already loaded
  // (including tool turns folded into bubbles) and the smallest one, which
  // becomes before_seq when paging backwards.
  const loadedSeqsRef = useRef<Set<number>>(new Set())
  const loadedTurnsRef = useRef<TranscriptMessage[]>([])
  const oldestSeqRef = useRef<number | null>(null)
  // Per-session "older messages exist" — survives cache-hit revisits where
  // the revalidating fetch is discarded because local state moved ahead.
  const historyHasMoreRef = useRef<Record<string, boolean>>({})
  // Set while prepending earlier history so the scroll effect doesn't yank
  // the view to the bottom.
  const skipScrollRef = useRef(false)

  useEffect(() => {
    messagesRef.current = messages
  }, [messages])

  useEffect(() => {
    if (skipScrollRef.current) {
      skipScrollRef.current = false
      return
    }
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages])

  // Sidebar session list — first page only; "Load more" appends the rest.
  useEffect(() => {
    let cancelled = false
    listSessions({ limit: SESSIONS_PAGE_SIZE })
      .then((page) => {
        if (cancelled) return
        setSessions(page.sessions)
        setSessionsHasMore(page.has_more)
      })
      .catch((err) => { if (!cancelled) setSessionsError(err instanceof Error ? err.message : String(err)) })
    return () => { cancelled = true }
  }, [])

  // The session list does not carry a workspace ID. The owner usage projection
  // does, so use it to group chats under their project in the sidebar. Cache
  // the mapping so later visits render grouped immediately while it refreshes;
  // an unreachable endpoint falls back to the flat chat list.
  useEffect(() => {
    if (!projectGroupingEnabled || !workspaceOwner) return
    const cached = readCachedSessionProjects(workspaceOwner)
    if (!cached) return
    setSessionProjects((current) => current ?? cached)
    setProjectLookupState('ready')
  }, [projectGroupingEnabled, workspaceOwner])

  useEffect(() => {
    if (!projectGroupingEnabled || sessions === null) return
    const abort = new AbortController()
    let cancelled = false
    setProjectLookupState((current) => (current === 'ready' ? 'ready' : 'loading'))
    const load = async () => {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const usage = await getSandboxUsage(abort.signal)
          if (cancelled) return
          const mapping: Record<string, SessionProject> = {}
          for (const entry of usage.entries) {
            const id = entry.workspace?.workspace_id
            if (!id) continue
            const title = entry.title || `Project ${id.slice(0, 8)}`
            for (const session of entry.sessions ?? []) {
              if (session.session_id) mapping[session.session_id] = { id, title }
            }
          }
          setSessionProjects(mapping)
          setProjectLookupState('ready')
          return
        } catch {
          if (cancelled || abort.signal.aborted) return
          if (attempt === 0) {
            await new Promise((resolve) => setTimeout(resolve, 600))
            if (cancelled || abort.signal.aborted) return
          }
        }
      }
      if (!cancelled) {
        setProjectLookupState((current) => (current === 'ready' ? 'ready' : 'unavailable'))
      }
    }
    void load()
    return () => {
      cancelled = true
      abort.abort()
    }
  }, [sessions])

  useEffect(() => {
    if (!projectGroupingEnabled || !workspaceOwner || !sessionProjects) return
    writeCachedSessionProjects(workspaceOwner, sessionProjects)
  }, [projectGroupingEnabled, workspaceOwner, sessionProjects])

  // Append the next page of sessions (deduped by id — a session created or
  // ended locally may already be in the list).
  const loadMoreSessions = useCallback(() => {
    if (sessionsLoadingMore) return
    setSessionsLoadingMore(true)
    listSessions({ limit: SESSIONS_PAGE_SIZE, offset: sessions?.length ?? 0 })
      .then((page) => {
        setSessions((list) => {
          const seen = new Set((list ?? []).map((s) => s.id))
          return [...(list ?? []), ...page.sessions.filter((s) => !seen.has(s.id))]
        })
        setSessionsHasMore(page.has_more)
      })
      .catch(() => {}) // transient; the button stays for a retry
      .finally(() => setSessionsLoadingMore(false))
  }, [sessions?.length, sessionsLoadingMore])

  // Capability flags — best effort; a network failure must not block custom-key chatting.
  useEffect(() => {
    let cancelled = false
    fetchMe()
      .then((info) => { if (!cancelled) setMe(info) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [])

  // Agent templates — best effort; powers the new-chat picker and resolves
  // the open session's agent_id to a display name. Failures just hide both.
  useEffect(() => {
    let cancelled = false
    listAgents()
      .then((list) => { if (!cancelled) setAgents(list) })
      .catch(() => { if (!cancelled) setAgents([]) })
    return () => { cancelled = true }
  }, [])

  // The platform default provider is gated on whitelist membership.
  const platformBlocked = me !== null && !me.can_use_platform_llm

  // Default-select an agent template on a fresh /chat, once agents and
  // /api/me have both loaded. Members get the built-in Default assistant
  // (falling back to the first platform template); anyone else gets the first
  // selectable private template (platform_default ones would 403 on send).
  // Once only, so a later manual choice is never overridden. A failed /api/me
  // leaves the picker unselected rather than guessing at capabilities.
  const defaultAgentPickedRef = useRef(false)
  useEffect(() => {
    if (routeId || defaultAgentPickedRef.current || !agents || !me) return
    defaultAgentPickedRef.current = true
    const usable = (agent: AgentTemplate) => !(platformBlocked && agent.llm_mode === 'platform_default')
    const remembered = rememberedAgentId()
    const pick = (remembered ? agents.find((agent) => agent.id === remembered && usable(agent)) : undefined)
      ?? (me.can_use_platform_llm
        ? agents.find((agent) => agent.id === PLATFORM_AGENT_ID) ?? agents.find((agent) => isPlatform(agent))
        : agents.find((agent) => !isPlatform(agent) && agent.llm_mode !== 'platform_default'))
    if (pick) setSelectedAgentId(pick.id)
  }, [routeId, agents, me, platformBlocked])

  // Resolve the open session's template to a name. A deleted template (or
  // one missing from the list) simply shows no badge.
  const sessionAgentId = routeId
    ? (sessions?.find((s) => s.id === routeId)?.agent_id ?? '')
    : selectedAgentId
  const activeAgentName = sessionAgentId
    ? agents?.find((a) => a.id === sessionAgentId)?.name
    : undefined

  useEffect(() => {
    if (!routeId || !sessionAgentId) return
    rememberAgentId(sessionAgentId)
    const selectable = agents?.some((agent) =>
      agent.id === sessionAgentId && !(platformBlocked && agent.llm_mode === 'platform_default'))
    if (selectable) setSelectedAgentId(sessionAgentId)
  }, [routeId, sessionAgentId, agents, platformBlocked])

  // A fresh chat needs a selectable template: platform_default options are
  // gated on platform-LLM access (they would 403 on send). The list loaded
  // but nothing in it can be picked — mainly a non-member with no private
  // templates, since members always have the built-ins.
  const hasSelectableAgent =
    agents !== null &&
    agents.some((a) => !(platformBlocked && a.llm_mode === 'platform_default'))
  const noUsableAgent = !routeId && agents !== null && !hasSelectableAgent

  // Load the transcript whenever the URL picks a session. SWR: a cached
  // transcript renders instantly while the network copy revalidates in the
  // background (no loading state); a miss shows the loading state as before.
  useEffect(() => {
    // A session created from /chat adopts its id in the URL while its first
    // turn streams live — skip the reload for it (kept until navigation moves
    // away). Not consumed on match so StrictMode's double effect in dev
    // doesn't reload and wipe the live turn.
    if (createdIdRef.current && createdIdRef.current !== routeId) createdIdRef.current = null
    if (routeId && createdIdRef.current === routeId) return
    abortRef.current?.abort()
    setStreaming(false)
    setSandboxStarting(false)
    setSessionEnded(false)
    setSessionMissing(false)
    setHistoryError(null)
    sessionGoneRef.current = false
    loadedSeqsRef.current = new Set()
    loadedTurnsRef.current = []
    oldestSeqRef.current = null
    if (!routeId) {
      setMessages([])
      setHasMoreHistory(false)
      return
    }
    const cache = cacheRef.current
    const hasCached = cache.has(routeId)
    const displayed = cache.get(routeId) ?? []
    messagesRef.current = displayed
    setMessages(displayed)
    // A cached view may include earlier pages loaded on a previous visit;
    // restore the remembered pagination flag until the fetch decides.
    setHasMoreHistory(historyHasMoreRef.current[routeId] ?? false)
    let cancelled = false
    if (!hasCached) setHistoryLoading(true)
    // Always revalidate — in the background when a cached view is on screen.
    // Fetches the LATEST window; older pages load via the button up top.
    getTranscript(routeId, { limit: HISTORY_PAGE_SIZE })
      .then((page) => {
        if (cancelled) return
        // The user may have started a new turn while this fetch was in
        // flight (the composer is enabled on a cache hit). If local state
        // moved past what we displayed, it is ahead of the server copy —
        // keep it; the leave-cleanup will cache the local view instead.
        if (messagesRef.current !== displayed) return
        const turns = page.messages
        const fresh = transcriptToMessages(turns, () => nextMsgId.current++)
        setMessages(fresh)
        cache.set(routeId, fresh)
        loadedSeqsRef.current = new Set(turns.map((t) => t.seq))
        loadedTurnsRef.current = turns
        oldestSeqRef.current = turns.length > 0 ? turns[0].seq : null
        historyHasMoreRef.current[routeId] = page.has_more
        setHasMoreHistory(page.has_more)
        const firstUser = turns.find((t) => t.role === 'user')
        if (firstUser) {
          const title = turnText(firstUser.content_json).trim().slice(0, 40)
          if (title) setTitles((t) => (t[routeId] ? t : { ...t, [routeId]: title }))
        }
      })
      .catch((err) => {
        if (cancelled) return
        if (err instanceof ApiError && err.status === 410) {
          sessionGoneRef.current = true
          cache.delete(routeId)
          setSessionEnded(true)
        } else if (err instanceof ApiError && (err.status === 404 || err.status === 403)) {
          sessionGoneRef.current = true
          cache.delete(routeId)
          setSessionMissing(true)
        } else if (!hasCached) {
          // With a cached view on screen, keep it — the next visit revalidates.
          setHistoryError(err instanceof Error ? err.message : String(err))
        }
      })
      .finally(() => { if (!cancelled) setHistoryLoading(false) })
    return () => {
      cancelled = true
      // Cache live turns when navigating away so revisiting renders instantly;
      // never cache sessions the server says are gone or ended.
      if (routeId && !sessionGoneRef.current && messagesRef.current.length > 0) {
        cache.set(routeId, messagesRef.current)
      }
    }
  }, [routeId])

  // The sidebar list knows a session is ended before any transcript request.
  useEffect(() => {
    if (routeId && sessions?.find((s) => s.id === routeId)?.status === 'ended') setSessionEnded(true)
  }, [routeId, sessions])

  // Stop the in-flight turn. The abort path in `send` keeps the partial
  // assistant text and just marks the bubble done.
  const stop = useCallback(() => {
    abortRef.current?.abort()
  }, [])

  const newChat = useCallback(() => {
    setDraftWorkspace({ key: location.key, choice: null })
    if (routeId !== null) {
      // The route change clears state via the transcript effect.
      navigate('/chat')
      return
    }
    abortRef.current?.abort()
    setStreaming(false)
    setSandboxStarting(false)
    setMessages([])
    setSessionEnded(false)
    setSessionMissing(false)
    setHistoryError(null)
  }, [location.key, navigate, routeId])

  function newChatInWorkspace(id: string) {
    rememberWorkspace(workspaceOwner, id, sessionTitle)
    navigate('/chat', { state: { workspace: { id, label: sessionTitle || `Project ${id.slice(0, 8)}` } } })
  }

  const endChat = useCallback(
    async (sid: string) => {
      setEndError('')
      try {
        await deleteSession(sid)
      } catch {
        setEndError('Unable to end this chat. Please try again.')
        return
      }
      const open = sid === currentRoute.current
      cacheRef.current.delete(sid)
      delete historyHasMoreRef.current[sid]
      // Ending the open session navigates away — don't re-cache it on leave.
      if (open) sessionGoneRef.current = true
      setSessions((list) => list?.filter((s) => s.id !== sid) ?? list)
      setTitles((t) => {
        const next = { ...t }
        delete next[sid]
        return next
      })
      if (open) navigate('/chat')
    },
    [navigate],
  )

  // Sidebar hover prefetch: warm the transcript cache so selecting a session
  // renders instantly. Best-effort — failures are swallowed and surface (if
  // still relevant) on real navigation. Ended sessions are fine to prefetch;
  // their transcripts are immutable.
  const prefetchSession = useCallback((sid: string) => {
    const cache = cacheRef.current
    if (cache.has(sid)) return
    getTranscript(sid, { limit: HISTORY_PAGE_SIZE })
      .then((page) => cache.set(sid, transcriptToMessages(page.messages, () => nextMsgId.current++)))
      .catch(() => {})
  }, [])

  // Prepend the previous window of transcript turns. Deduped by seq (a page
  // boundary can re-deliver a folded tool turn), then cached so a revisit
  // keeps the assembled history.
  const loadEarlier = useCallback(() => {
    if (!routeId || loadingEarlier || !hasMoreHistory) return
    const beforeSeq = oldestSeqRef.current
    if (beforeSeq == null) return
    setLoadingEarlier(true)
    getTranscript(routeId, { limit: HISTORY_PAGE_SIZE, beforeSeq })
      .then((page) => {
        const older = page.messages.filter((t) => !loadedSeqsRef.current.has(t.seq))
        for (const t of page.messages) loadedSeqsRef.current.add(t.seq)
        if (older.length > 0) {
          oldestSeqRef.current = older[0].seq // turns arrive ascending by seq
          loadedTurnsRef.current = [...older, ...loadedTurnsRef.current]
          const live = messagesRef.current.filter((msg) => msg.seq == null)
          const merged = [...transcriptToMessages(loadedTurnsRef.current, () => nextMsgId.current++), ...live]
          skipScrollRef.current = true // prepending must not scroll to bottom
          setMessages(merged)
          cacheRef.current.set(routeId, merged)
        }
        historyHasMoreRef.current[routeId] = page.has_more
        setHasMoreHistory(page.has_more)
      })
      .catch(() => {}) // transient; the button stays for a retry
      .finally(() => setLoadingEarlier(false))
  }, [routeId, loadingEarlier, hasMoreHistory])

  // User rename — empty titles never reach here (the sidebar no-ops them).
  const renameChat = useCallback((sid: string, title: string) => {
    renameSession(sid, title)
      .then(() => {
        setSessions((list) => list?.map((s) => (s.id === sid ? { ...s, title } : s)) ?? list)
      })
      .catch(() => {}) // the old title stays; the next list refresh settles it
  }, [])

  // Projects store their own owner-scoped display name; update every loaded
  // chat mapping entry so the sidebar group and the composer picker agree
  // immediately, then let the next usage refresh settle the persisted value.
  const renameProject = useCallback((id: string, title: string) => {
    const nextTitle = title.trim()
    if (!nextTitle) return
    renameWorkspace(id, nextTitle)
      .then(() => {
        setSessionProjects((current) => {
          if (!current) return current
          const next: Record<string, SessionProject> = {}
          let changed = false
          for (const [sessionId, project] of Object.entries(current)) {
            if (project.id === id && project.title !== nextTitle) {
              next[sessionId] = { ...project, title: nextTitle }
              changed = true
            } else {
              next[sessionId] = project
            }
          }
          return changed ? next : current
        })
      })
      .catch(() => {}) // keep the old name; the next refresh settles it
  }, [])

  // Hard delete (purge): session + transcript are gone server-side, so drop
  // every local trace too (SWR cache, sessionStorage entry, sidebar, title).
  const purgeChat = useCallback(
    (sid: string) => {
      purgeSession(sid).catch(() => {}) // best effort
      cacheRef.current.delete(sid)
      delete historyHasMoreRef.current[sid]
      if (sid === routeId) sessionGoneRef.current = true
      setSessions((list) => list?.filter((s) => s.id !== sid) ?? list)
      setTitles((t) => {
        const next = { ...t }
        delete next[sid]
        return next
      })
      if (sid === routeId) navigate('/chat')
    },
    [navigate, routeId],
  )

  const send = useCallback(
    async (content: string) => {
      const text = content.trim()
      if (!text || streaming || historyLoading || sessionEnded || sessionMissing || historyError) return
      // Every session runs an agent template — a fresh chat can't start without one.
      if (!routeId && !selectedAgentId) return
      setSandboxStarting(false)
      // The first tool use in a session is what creates (or wakes) its
      // sandbox; show the boot state for that call instead of a bare spinner.
      let awaitingSandboxStart = !messagesRef.current.some((message) => message.role === 'tool')

      const userMsg: ChatMessage = {
        id: nextMsgId.current++, role: 'user', text,
        tools: [], done: true, error: null, usage: null, partial: false,
      }
      const assistantMsg: ChatMessage = {
        id: nextMsgId.current++, role: 'assistant', text: '',
        tools: [], done: false, error: null, usage: null, partial: false,
      }
      setMessages((msgs) => [...msgs, userMsg, assistantMsg])
      setStreaming(true)
      const patch = (fn: (m: ChatMessage) => ChatMessage) =>
        setMessages((msgs) => msgs.map((m) => (m.id === assistantMsg.id ? fn(m) : m)))
      const settleTools = (saved: boolean) => setMessages((msgs) => msgs.map((m) =>
        m.role === 'tool' && m.id > assistantMsg.id && m.seq == null
          ? { ...m, done: true, partial: !saved }
          : m,
      ))

      try {
        let sid = routeId
        if (!sid) {
          // First message of a fresh chat: create the session, then adopt its
          // id in the URL so refresh restores the conversation. The selected
          // agent template governs the session's LLM/prompt/tools.
          const newId = await createSession({ agentId: selectedAgentId, workspaceId: workspaceSharing ? selectedWorkspace?.id : undefined })
          sid = newId
          createdIdRef.current = newId
          const now = new Date().toISOString()
          const record: SessionRecord = {
            id: newId, user_id: '', status: 'active',
            agent_id: selectedAgentId,
            created_at: now, last_active: now,
          }
          setSessions((list) => [record, ...(list ?? [])])
          const title = text.slice(0, 40)
          setTitles((t) => ({ ...t, [newId]: title }))
          navigate(`/chat/${newId}`)
        }

        const controller = new AbortController()
        abortRef.current = controller
        let completed = false
        await streamSessionMessage(sid, text, {
          signal: controller.signal,
          onEvent: (event, data) => {
            switch (event) {
              case 'text_delta': {
                const delta =
                  typeof data === 'string'
                    ? data
                    : ((data as TextDeltaPayload)?.delta ??
                      (data as TextDeltaPayload)?.content ??
                      (data as TextDeltaPayload)?.text ??
                      '')
                if (delta) patch((m) => ({ ...m, text: m.text + delta }))
                break
              }
              case 'tool_call':
              case 'tool_result': {
                if (event === 'tool_call' && awaitingSandboxStart) {
                  awaitingSandboxStart = false
                  setSandboxStarting(true)
                }
                if (event === 'tool_result') setSandboxStarting(false)
                setMessages((msgs) => appendToolEvent(
                  msgs, { kind: event as ToolEventItem['kind'], data }, () => nextMsgId.current++,
                  undefined, assistantMsg.id,
                ))
                break
              }
              case 'error': {
                setSandboxStarting(false)
                const message =
                  typeof data === 'string'
                    ? data
                    : ((data as ErrorPayload)?.message ?? JSON.stringify(data))
                // A backend error event ends the turn without a done frame —
                // partial text on screen was never written to the transcript.
                patch((m) => ({
                  ...m,
                  error: message,
                  done: true,
                  partial: m.text.length > 0 || m.tools.length > 0,
                }))
                settleTools(false)
                break
              }
              case 'done':
                completed = true
                setSandboxStarting(false)
                patch((m) => ({ ...m, done: true, usage: (data as DonePayload) ?? null }))
                settleTools(true)
                break
              default:
                break
            }
          },
        })
        // The stream ended without a done frame (connection dropped cleanly
        // mid-turn) — whatever text streamed is not in the transcript.
        patch((m) =>
          m.done ? m : { ...m, done: true, partial: m.text.length > 0 || m.tools.length > 0 },
        )
        if (!completed) settleTools(false)
        if (completed && workspaceSharing && workspaceOwner) {
          const title = routeId ? sessionTitle : text.slice(0, 40)
          void getWorkspace(sid, AbortSignal.timeout(5000)).then(workspace => {
            if (workspace.workspace_id) rememberWorkspace(workspaceOwner, workspace.workspace_id, title)
          }).catch(() => {
            // Recording browser-local recency is optional.
          })
        }
      } catch (err) {
        if (isAbortError(err)) {
          // Stop button (or navigation): keep the partial text, flag it.
          patch((m) => ({ ...m, done: true, partial: m.text.length > 0 || m.tools.length > 0 }))
          settleTools(false)
          return
        }
        if (err instanceof ApiError && err.status === 410) {
          setSessionEnded(true)
          patch((m) => ({
            ...m,
            done: true,
            error: m.error ?? 'This session has ended on the server.',
            partial: m.text.length > 0 || m.tools.length > 0,
          }))
          settleTools(false)
        } else {
          const message = err instanceof Error ? err.message : String(err)
          patch((m) => ({
            ...m,
            done: true,
            error: m.error ?? message,
            partial: m.text.length > 0 || m.tools.length > 0,
          }))
          settleTools(false)
        }
      } finally {
        setStreaming(false)
        setSandboxStarting(false)
        abortRef.current = null
      }
    },
    [routeId, selectedAgentId, selectedWorkspace, streaming, historyLoading, sessionEnded, sessionMissing, historyError, navigate, workspaceOwner, sessionTitle],
  )

  // A fresh chat can send once an agent template is selected; an open session
  // keeps its template from creation, so it's always sendable.
  const ready = routeId !== null || selectedAgentId !== ''
  const blocked = sessionEnded || sessionMissing || historyError !== null || historyLoading
  const placeholder = sessionEnded
    ? 'This session has ended — start a new chat'
    : sessionMissing
      ? 'This chat is unavailable'
      : noUsableAgent
        ? 'Create an agent to start chatting'
        : ready
          ? 'Message… (Enter to send, Shift+Enter for newline)'
          : 'Choose an agent to start chatting'

  // Keep consecutive tool calls together while preserving the normal space
  // around user messages and the final assistant reply.
  const messageGroups = messages.reduce<ChatMessage[][]>((groups, msg) => {
    const previous = groups.at(-1)
    if (msg.role === 'tool' && previous?.[0]?.role === 'tool') previous.push(msg)
    else groups.push([msg])
    return groups
  }, [])

  const projectsPending = projectGroupingEnabled && projectLookupState === 'loading' && sessionProjects === null

  const agentsLoadingChip = agents === null ? (
    <span className="inline-flex h-7 items-center gap-1.5 rounded-full border border-ink-700 bg-ink-850 px-2.5 text-[11px] text-ink-400">
      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
      Agents…
    </span>
  ) : null

  const agentControl = routeId ? (
    activeAgentName ? (
      <span
        title="Agent and model are fixed for this chat"
        className="inline-flex h-7 min-w-0 items-center gap-1.5 rounded-full border border-ink-700 bg-ink-850 px-2.5 text-[11px] text-ink-300"
      >
        <Bot className="h-3.5 w-3.5 shrink-0 text-vio" aria-hidden="true" />
        <span className="max-w-[180px] truncate">{activeAgentName}</span>
      </span>
    ) : agentsLoadingChip
  ) : agents === null ? agentsLoadingChip : agents.length > 0 ? (
    <label className="relative inline-flex h-7 min-w-0 items-center rounded-full border border-ink-700 bg-ink-850 pl-7 pr-1 transition-colors focus-within:border-accent hover:border-ink-500">
      <Bot className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-vio" aria-hidden="true" />
      <NativeSelect
        value={selectedAgentId}
        onChange={(e) => {
          setSelectedAgentId(e.target.value)
          rememberAgentId(e.target.value)
        }}
        aria-label="Agent for the new chat"
        className="h-7 max-w-[220px] border-0 bg-transparent pl-0 pr-6 text-[11px] text-ink-200 focus:border-0"
      >
        <option value="" disabled>Select an agent…</option>
        {agents.map((a) => {
          // platform_default templates need platform-LLM access;
          // without it they would 403 on send — disable them.
          const gated = platformBlocked && a.llm_mode === 'platform_default'
          const label =
            a.name +
            (isPlatform(a) ? ' (built-in)' : '') +
            (gated ? ' — use a custom key or ask an admin' : '')
          return (
            <option key={a.id} value={a.id} disabled={gated}>
              {label}
            </option>
          )
        })}
      </NativeSelect>
    </label>
  ) : null

  const startSidebarResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    const startWidth = event.currentTarget.parentElement?.getBoundingClientRect().width ?? sidebarWidth
    sidebarResizeRef.current = { pointerId: event.pointerId, startX: event.clientX, startWidth }
    event.currentTarget.setPointerCapture(event.pointerId)
    event.preventDefault()
    document.body.style.userSelect = 'none'
    document.body.style.cursor = 'col-resize'
  }

  const moveSidebarResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = sidebarResizeRef.current
    if (!state || state.pointerId !== event.pointerId) return
    setSidebarWidth(clampSidebarWidth(state.startWidth + event.clientX - state.startX))
  }

  const finishSidebarResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!sidebarResizeRef.current) return
    sidebarResizeRef.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    document.body.style.removeProperty('user-select')
    document.body.style.removeProperty('cursor')
  }

  const resizeSidebarWithKeyboard = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const next = event.key === 'ArrowLeft' ? sidebarWidth - SIDEBAR_WIDTH_STEP
      : event.key === 'ArrowRight' ? sidebarWidth + SIDEBAR_WIDTH_STEP
        : event.key === 'Home' ? MIN_SIDEBAR_WIDTH
          : event.key === 'End' ? MAX_SIDEBAR_WIDTH
            : null
    if (next === null) return
    event.preventDefault()
    setSidebarWidth(clampSidebarWidth(next))
  }

  const selectedProjectTitle = selectedWorkspace && sessionProjects
    ? Object.values(sessionProjects).find(project => project.id === selectedWorkspace.id)?.title
    : undefined
  const workspacePickerValue = selectedWorkspace && selectedProjectTitle
    ? { ...selectedWorkspace, label: selectedProjectTitle }
    : selectedWorkspace

  const projectControl = !routeId && workspaceSharing && !newProjectDraft ? (
    <WorkspacePicker
      key={`${location.key}:${workspaceOwner}`}
      owner={workspaceOwner}
      value={workspacePickerValue}
      onChange={choice => setDraftWorkspace({ key: location.key, choice })}
    />
  ) : import.meta.env.VITE_WORKSPACE_LIFECYCLE === '1' && routeId ? (
    <WorkspaceStatus key={routeId} sessionId={routeId} onNewChat={workspaceSharing ? newChatInWorkspace : undefined} />
  ) : null

  const composerContext: ReactNode = agentControl || projectControl ? <>{agentControl}{projectControl}</> : undefined

  return (
    <div className="relative flex h-full">
      {mobileSessionsOpen && (
        <button
          aria-label="Close chat list"
          className="absolute inset-0 z-10 bg-black/50 backdrop-blur-sm lg:hidden"
          onClick={() => setMobileSessionsOpen(false)}
        />
      )}
      <div
        className={cn(
          'absolute inset-y-0 left-0 z-20 max-w-[85vw] lg:relative lg:z-auto lg:flex',
          mobileSessionsOpen ? 'flex' : 'hidden',
        )}
        style={{ width: sidebarWidth }}
      >
        <ChatSidebar
          sessions={sessions}
          error={sessionsError}
          activeId={routeId}
          titles={titles}
          sessionProjects={sessionProjects}
          projectsPending={projectsPending}
          hasMore={sessionsHasMore}
          loadingMore={sessionsLoadingMore}
          onNew={() => { newChat(); setMobileSessionsOpen(false) }}
          onSelect={(sid) => { navigate(`/chat/${sid}`); setMobileSessionsOpen(false) }}
          onEnd={endChat}
          onRename={renameChat}
          onRenameProject={renameProject}
          onDelete={purgeChat}
          onLoadMore={loadMoreSessions}
          onPrefetchSession={prefetchSession}
        />
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize chat list"
          aria-controls="chat-sessions"
          aria-valuemin={MIN_SIDEBAR_WIDTH}
          aria-valuemax={MAX_SIDEBAR_WIDTH}
          aria-valuenow={Math.round(sidebarWidth)}
          tabIndex={0}
          title="Drag to resize. Double-click to reset."
          onPointerDown={startSidebarResize}
          onPointerMove={moveSidebarResize}
          onPointerUp={finishSidebarResize}
          onPointerCancel={finishSidebarResize}
          onLostPointerCapture={finishSidebarResize}
          onKeyDown={resizeSidebarWithKeyboard}
          onDoubleClick={() => setSidebarWidth(DEFAULT_SIDEBAR_WIDTH)}
          className="group/resize absolute inset-y-0 -right-1 z-30 hidden w-2 cursor-col-resize touch-none select-none focus-visible:outline-none lg:block"
        >
          <span className="pointer-events-none absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-transparent transition-colors group-hover/resize:bg-accent group-focus-visible/resize:bg-accent" />
        </div>
      </div>

      <div className="flex w-full min-w-0 max-w-[1040px] flex-1 flex-col px-4 pb-4 pt-3 sm:px-6 lg:px-8">
        <button
          type="button"
          aria-label="Open chat list"
          onClick={() => setMobileSessionsOpen(true)}
          className="mb-2 flex h-8 items-center gap-1.5 self-start rounded-lg border border-ink-700 px-2.5 text-[12px] text-ink-300 transition-colors hover:bg-ink-500/[0.07] lg:hidden"
        >
          <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
          Chats
        </button>
        {endError && <p role="alert" className="mb-3 text-sm text-warn">{endError}</p>}

        {sessionEnded && (
          <div className="mb-4 flex items-center gap-3 rounded-xl border border-warn-line bg-warn-soft px-4 py-3 text-[13px] text-warn animate-fade-in">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span className="flex-1">This session has ended.</span>
            <button
              type="button"
              onClick={newChat}
              className="font-semibold underline underline-offset-2 transition-colors hover:text-ink-100"
            >
              Start a new chat
            </button>
          </div>
        )}

        {sessionMissing && (
          <div className="mb-4 flex items-center gap-3 rounded-xl border border-bad-line bg-bad-soft px-4 py-3 text-[13px] text-bad animate-fade-in">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span className="flex-1">This chat could not be found, or it belongs to someone else.</span>
            <button
              type="button"
              onClick={() => navigate('/chat')}
              className="font-semibold underline underline-offset-2 transition-colors hover:text-ink-100"
            >
              Back to chats
            </button>
          </div>
        )}

        {historyError && (
          <div className="mb-4 flex items-center gap-3 rounded-xl border border-bad-line bg-bad-soft px-4 py-3 text-[13px] text-bad animate-fade-in">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span className="flex-1">Failed to load this conversation: {historyError}</span>
            <button
              type="button"
              onClick={() => navigate('/chat')}
              className="font-semibold underline underline-offset-2 transition-colors hover:text-ink-100"
            >
              Back to chats
            </button>
          </div>
        )}

        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {/* Messages */}
          <div className="min-h-0 flex-1 space-y-6 overflow-y-auto py-2 pr-1">
            {hasMoreHistory && !historyLoading && (
              <div className="flex justify-center">
                <button
                  type="button"
                  disabled={loadingEarlier}
                  onClick={loadEarlier}
                  className="flex h-7 items-center gap-1.5 rounded-full border border-ink-700 bg-ink-850 px-3 text-[11px] text-ink-400 transition-colors hover:text-ink-200 disabled:opacity-50"
                >
                  {loadingEarlier && <Loader2 className="h-3 w-3 animate-spin" />}
                  {loadingEarlier ? 'Loading…' : 'Load earlier messages'}
                </button>
              </div>
            )}
            {historyLoading && (
              <div className="flex h-full items-center justify-center gap-2 text-[13px] text-ink-500">
                <Loader2 className="h-4 w-4 animate-spin" /> Loading conversation…
              </div>
            )}
            {!historyLoading && messages.length === 0 && !sessionMissing && !historyError && !sessionEnded && (
              <div className="flex h-full flex-col items-center justify-center px-4 text-center">
                <h3 className="font-display text-[15px] font-semibold text-ink-100">
                  {newProjectDraft ? 'Start a new project' : 'Start a new chat'}
                </h3>
                <p className="mt-1 max-w-sm text-[13px] text-ink-400">
                  {newProjectDraft
                    ? 'Choose an agent and send your first message to create the project.'
                    : ready
                      ? 'Send a message below to start the conversation.'
                      : noUsableAgent
                        ? 'Create an agent with your own API key on the Agents page to start chatting.'
                        : 'Choose an agent below to start chatting.'}
                </p>
              </div>
            )}
            {messageGroups.map((group) => (
              <div key={group[0].id} className={group[0].role === 'tool' ? 'space-y-1' : undefined}>
                {group.map((msg) => <MessageBubble key={msg.id} msg={msg} sandboxStarting={sandboxStarting} />)}
              </div>
            ))}
            <div ref={bottomRef} />
          </div>

          {noUsableAgent && (
            <p className="mb-2 flex items-center gap-1.5 rounded-lg border border-warn-line bg-warn-soft px-3 py-1.5 text-[12px] text-warn">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>
                No usable agent —{' '}
                <Link
                  to="/agents"
                  className="font-semibold underline underline-offset-2 transition-colors hover:text-ink-100"
                >
                  create one with your own API key on the Agents page
                </Link>
              </span>
            </p>
          )}

          {/* Composer */}
          <Composer
            ready={ready && !blocked}
            streaming={streaming}
            placeholder={placeholder}
            onSend={send}
            onStop={stop}
            context={composerContext}
          />
        </div>
      </div>
    </div>
  )
}

function Composer({
  ready,
  streaming,
  placeholder,
  onSend,
  onStop,
  context,
}: {
  ready: boolean
  streaming: boolean
  placeholder: string
  onSend: (content: string) => void
  onStop: () => void
  context?: ReactNode
}) {
  const [input, setInput] = useState('')

  const submit = () => {
    if (!ready || streaming || !input.trim()) return
    onSend(input)
    setInput('')
  }

  return (
    <div className="pt-3">
      <div className="rounded-2xl border border-ink-700 bg-ink-900 px-3 pb-2.5 pt-3 transition-colors focus-within:border-accent">
        <textarea
          rows={2}
          value={input}
          aria-label="Message"
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              submit()
            }
          }}
          placeholder={placeholder}
          disabled={!ready}
          className="w-full resize-none border-0 bg-transparent px-1 text-[14px] leading-relaxed text-ink-100 placeholder:text-ink-500 focus:outline-none disabled:opacity-50"
        />
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {context}
          <div className="ml-auto flex items-center gap-2">
            {streaming ? (
              <Button
                variant="outline"
                size="icon"
                onClick={onStop}
                aria-label="Stop"
                title="Stop"
                className="rounded-full"
              >
                <Square className="h-3.5 w-3.5" />
              </Button>
            ) : (
              <Button
                size="icon"
                onClick={submit}
                disabled={!ready || !input.trim()}
                aria-label="Send"
                title="Send (Enter)"
                className="rounded-full"
              >
                <SendHorizontal className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
