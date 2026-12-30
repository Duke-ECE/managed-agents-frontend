import { chatTitle } from '../../lib/chat-title'
import {
  useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent, type ReactNode,
} from 'react'
import {
  Link, useLocation, useNavigate, useOutletContext, useParams, useSearchParams,
} from 'react-router-dom'
import {
  AlertTriangle, Bot, Boxes, Eye, Loader2, PanelLeftOpen, ShieldCheck,
} from 'lucide-react'
import { Select } from '../../components/ui/select'
import { cn } from '../../utils/format'
import ChatSidebar from './ChatSidebar'
import Composer from './Composer'
import MessageBubble from './MessageBubble'
import SessionTrajectory from './SessionTrajectory'
import ToolSteps from './ToolSteps'
import TurnProcess from './TurnProcess'
import { WorkspaceStatus } from './WorkspaceStatus'
import { WorkspacePicker } from './WorkspacePicker'
import {
  computeTurnTimings, describeTurnStatus, groupMessages, transcriptToMessages, appendToolEvent, turnText,
  type ChatMessage, type ToolEventItem,
} from '../../lib/chat-timeline'
import { extractTurnContexts, hasInjectedContext } from '../../lib/session-context'
import { rememberWorkspace, type WorkspaceChoice } from '../../lib/workspace-choices'
import {
  readCachedSessionProjects, writeCachedSessionProjects, type SessionProject,
} from '../../lib/session-projects'
import { sessionViewFromSearch, sessionViewSearch } from '../../lib/session-view'
import { SwrCache, TRANSCRIPT_STORAGE_PREFIX } from './transcript-cache'
import { transcriptWindow } from './transcript-window'
import {
  ApiError,
  createSession,
  deleteSession,
  fetchMe,
  getSessionRecord,
  getSandboxUsage,
  getTranscript,
  getWorkspace,
  isPlatform,
  listAgents,
  listSessions,
  purgeSession,
  renameWorkspace,
  renameSession,
  regenerateSessionTitle,
  setSessionPermission,
  streamSessionMessage,
  PLATFORM_AGENT_ID,
  type AgentTemplate,
  type DonePayload,
  type ErrorPayload,
  type MeInfo,
  type SessionRecord,
  type TextDeltaPayload,
} from '../../lib/chat-api'
import {
  DEFAULT_PERMISSION_MODE, PERMISSION_OPTIONS, normalizePermissionMode, permissionDescription,
  type PermissionMode,
} from '../../lib/permission'
import type { ComposerUpload, SendResult } from '../../lib/project-attachments'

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

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError'
}

export default function ChatPage() {
  const [mobileSessionsOpen, setMobileSessionsOpen] = useState(false)
  const { id: routeId = null } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams] = useSearchParams()
  const trajectoryView = sessionViewFromSearch(searchParams) === 'trajectory'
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
  const [selectedPermissionMode, setSelectedPermissionMode] = useState<PermissionMode>(DEFAULT_PERMISSION_MODE)
  const [permissionOverrides, setPermissionOverrides] = useState<Record<string, PermissionMode>>({})
  const [permissionSaving, setPermissionSaving] = useState(false)
  const [permissionError, setPermissionError] = useState('')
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
    ? chatTitle(routeId, sessions?.find(session => session.id === routeId)?.title, titles[routeId])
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
  const sessionRecord = routeId ? sessions?.find(session => session.id === routeId) : undefined
  const permissionKnown = !routeId || permissionOverrides[routeId] !== undefined || sessionRecord !== undefined
  const currentPermissionMode: PermissionMode = routeId
    ? (permissionOverrides[routeId] ?? normalizePermissionMode(sessionRecord?.permission_mode))
    : selectedPermissionMode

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

  useEffect(() => {
    setPermissionError('')
    setPermissionSaving(false)
  }, [routeId])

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
  const historyRef = useRef(transcriptWindow([]))
  const historyPageRef = useRef<AbortController | null>(null)
  useEffect(() => () => historyPageRef.current?.abort(), [])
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
    // Keep the chat scroll position while the Trajectory view covers it; when
    // the Chat view returns, follow the latest turn again.
    if (trajectoryView) return
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages, trajectoryView])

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

  // Deep links can target a session older than the first page. Fetch its
  // record so the permission selector and agent chip use the real values
  // instead of legacy defaults.
  useEffect(() => {
    if (!routeId || sessions === null || sessions.some(session => session.id === routeId)) return
    let cancelled = false
    getSessionRecord(routeId)
      .then((record) => {
        if (cancelled) return
        setSessions((list) => {
          if (!list || list.some(session => session.id === record.id)) return list ?? [record]
          return [record, ...list]
        })
      })
      .catch(() => {
        // The transcript request reports a missing/foreign session.
      })
    return () => { cancelled = true }
  }, [routeId, sessions])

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
    historyRef.current = transcriptWindow([])
    historyPageRef.current?.abort()
    historyPageRef.current = null
    setLoadingEarlier(false)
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
        historyRef.current = transcriptWindow(turns)
        historyHasMoreRef.current[routeId] = page.has_more
        setHasMoreHistory(page.has_more)
        // Context markers (system/tools/config/instructions) are recorded at
        // the transcript head and when they change, so a window that starts
        // mid-session may not contain them. Backfill contexts for this view
        // from one full-transcript read without changing the message window.
        if (page.has_more) {
          void getTranscript(routeId, { limit: 0 }).then((full) => {
            if (cancelled) return
            const contexts = extractTurnContexts(full.messages)
            setMessages((current) => current.map((message) => {
              if (message.role !== 'user' || message.seq == null) return message
              const context = contexts.get(message.seq)
              return context && hasInjectedContext(context) ? { ...message, context } : message
            }))
          }).catch(() => {
            // The visible window remains usable without the context backfill.
          })
        }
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

  /**
   * Live turns arrive without context metadata. After `done`, append-turn is
   * fire-and-forget, so retry the transcript briefly and attach the context
   * records written for this turn to its user message.
   */
  const refreshCompletedTurnContext = useCallback(async (sid: string, userId: number, content: string) => {
    for (let attempt = 0; attempt < 6; attempt++) {
      if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, attempt * 150))
      if (currentRoute.current !== sid) break
      try {
        let messages = (await getTranscript(sid, { limit: 20 })).messages
        let lastUser = [...messages].reverse().find((turn) => turn.role === 'user')
        if ((!lastUser || turnText(lastUser.content_json) !== content) && attempt === 5) {
          messages = (await getTranscript(sid, { limit: 0 })).messages
          lastUser = [...messages].reverse().find((turn) => turn.role === 'user')
        }
        if (!lastUser || turnText(lastUser.content_json) !== content) continue
        // If the window starts exactly at the user record, its preceding
        // context records may have been cut; read the full transcript.
        if (messages[0]?.seq === lastUser.seq) {
          messages = (await getTranscript(sid, { limit: 0 })).messages
        }
        const update = extractTurnContexts(messages).get(lastUser.seq)
        setMessages((current) => {
          const lastUserLocal = [...current].reverse().find((message) => message.role === 'user')
          if (lastUserLocal?.id !== userId) return current
          return current.map((message) => (
            message.id === userId && update && hasInjectedContext(update)
              ? { ...message, context: update }
              : message
          ))
        })
        break
      } catch {
        // Retry: the completed turn may not be persisted yet.
      }
    }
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

  const changePermission = useCallback(
    async (mode: PermissionMode) => {
      setPermissionError('')
      if (!routeId) {
        setSelectedPermissionMode(mode)
        return
      }
      if (permissionSaving || streaming || sessionEnded || sessionMissing) return
      setPermissionSaving(true)
      try {
        await setSessionPermission(routeId, mode)
        setPermissionOverrides((current) => ({ ...current, [routeId]: mode }))
        setSessions((list) => list?.map((session) =>
          session.id === routeId ? { ...session, permission_mode: mode } : session
        ) ?? list)
      } catch (err) {
        setPermissionError(err instanceof Error ? err.message : String(err))
      } finally {
        setPermissionSaving(false)
      }
    },
    [permissionSaving, routeId, sessionEnded, sessionMissing, streaming],
  )

  function newChatInWorkspace(id: string, label?: string) {
    const title = label ?? sessionTitle
    rememberWorkspace(workspaceOwner, id, title)
    navigate('/chat', { state: { workspace: { id, label: title || `Project ${id.slice(0, 8)}` } } })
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
    const beforeSeq = historyRef.current.beforeSeq
    if (beforeSeq == null || historyPageRef.current) return
    const request = new AbortController()
    historyPageRef.current = request
    setLoadingEarlier(true)
    getTranscript(routeId, { limit: HISTORY_PAGE_SIZE, beforeSeq, signal: request.signal })
      .then((page) => {
        if (request.signal.aborted || currentRoute.current !== routeId) return
        if (historyRef.current.prepend(page.messages)) {
          const live = messagesRef.current.filter((msg) => msg.seq == null)
          const merged = [...transcriptToMessages(historyRef.current.turns, () => nextMsgId.current++), ...live]
          skipScrollRef.current = true // prepending must not scroll to bottom
          setMessages(merged)
          cacheRef.current.set(routeId, merged)
        }
        historyHasMoreRef.current[routeId] = page.has_more
        setHasMoreHistory(page.has_more)
      })
      .catch(() => {}) // transient; the button stays for a retry
      .finally(() => {
        if (historyPageRef.current !== request) return
        historyPageRef.current = null
        if (currentRoute.current === routeId) setLoadingEarlier(false)
      })
  }, [routeId, loadingEarlier, hasMoreHistory])

  // User rename — empty titles never reach here (the sidebar no-ops them).
  const renameChat = useCallback((sid: string, title: string) => {
    renameSession(sid, title)
      .then(() => {
        setSessions((list) => list?.map((s) => (s.id === sid ? { ...s, title } : s)) ?? list)
      })
      .catch(() => {}) // the old title stays; the next list refresh settles it
  }, [])

  const regenerateChat = useCallback(async (sid: string) => {
    const title = await regenerateSessionTitle(sid)
    setSessions((list) => list?.map((session) => session.id === sid ? { ...session, title } : session) ?? list)
    setTitles((current) => ({ ...current, [sid]: title }))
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
    async (content: string, upload?: ComposerUpload): Promise<SendResult> => {
      const text = content.trim()
      if (!text || streaming || historyLoading || sessionEnded || sessionMissing || historyError) return { accepted: false }
      // Every session runs an agent template — a fresh chat can't start without one.
      if (!routeId && !selectedAgentId) return { accepted: false }
      // Sending from the Trajectory tab returns to Chat so the new turn is visible.
      if (trajectoryView && routeId) {
        navigate({ pathname: `/chat/${routeId}`, search: sessionViewSearch(searchParams, 'chat') }, { replace: true, state: location.state })
      }
      setSandboxStarting(false)
      const createdAt = new Date().toISOString()
      // The first tool use in a session is what creates (or wakes) its
      // sandbox; show the boot state for that call instead of a bare spinner.
      let awaitingSandboxStart = !messagesRef.current.some((message) => message.role === 'tool')

      const userMsg: ChatMessage = {
        id: nextMsgId.current++, role: 'user', text,
        tools: [], done: true, error: null, usage: null, partial: false, createdAt,
        ...(upload?.attachments.length ? { attachments: upload.attachments } : {}),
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

      let sid = routeId
      try {
        if (!sid) {
          // First message of a fresh chat: create the session, then adopt its
          // id in the URL so refresh restores the conversation. The selected
          // agent template governs the session's LLM/prompt/tools.
          const newId = await createSession({
            agentId: selectedAgentId,
            workspaceId: workspaceSharing ? selectedWorkspace?.id : undefined,
            permissionMode: selectedPermissionMode,
          })
          sid = newId
          createdIdRef.current = newId
          const now = new Date().toISOString()
          const record: SessionRecord = {
            id: newId, user_id: '', status: 'active',
            agent_id: selectedAgentId,
            permission_mode: selectedPermissionMode,
            created_at: now, last_active: now,
          }
          setSessions((list) => [record, ...(list ?? [])])
          const title = text.slice(0, 40)
          setTitles((t) => ({ ...t, [newId]: title }))
          navigate({ pathname: `/chat/${newId}`, search: sessionViewSearch(searchParams, 'chat') })
        }
      } catch (err) {
        setStreaming(false)
        setSandboxStarting(false)
        const message = err instanceof Error ? err.message : String(err)
        if (upload) {
          setMessages((msgs) => msgs.filter((m) => m.id !== userMsg.id && m.id !== assistantMsg.id))
          return { accepted: false, error: message }
        }
        patch((m) => ({
          ...m, done: true, error: m.error ?? message, partial: false, createdAt: new Date().toISOString(),
        }))
        settleTools(false)
        return { accepted: true }
      }
      if (!sid) return { accepted: false }
      const currentSid = sid

      // The real Chat request starts after any session creation above; use
      // that moment as the turn start so the live clock matches the durable
      // runtime timestamps instead of counting session-creation latency.
      const turnStartedAt = new Date().toISOString()
      setMessages((msgs) => msgs.map((m) => (
        m.id === userMsg.id ? { ...m, createdAt: turnStartedAt } : m
      )))
      const controller = new AbortController()
      abortRef.current = controller
      let completed = false
      let accepted = false
      let resolveAccepted: (result: SendResult) => void = () => {}
      const acceptedPromise = new Promise<SendResult>((resolve) => { resolveAccepted = resolve })

      const finishFailure = (err: unknown) => {
        // A request refused before the SSE stream opens (for example an upload
        // import error) never became a turn: drop the optimistic messages and
        // let the composer keep its draft for retry.
        if (!accepted && upload) {
          setSandboxStarting(false)
          setMessages((msgs) => msgs.filter((m) => m.id !== userMsg.id && m.id !== assistantMsg.id))
          if (err instanceof ApiError && err.status === 410) setSessionEnded(true)
          const message = err instanceof Error ? err.message : String(err)
          resolveAccepted({ accepted: false, error: message })
          return
        }
        if (isAbortError(err)) {
          // Stop button (or navigation): keep the partial text, flag it.
          patch((m) => ({
            ...m, done: true, partial: m.text.length > 0 || m.tools.length > 0,
            createdAt: new Date().toISOString(),
          }))
          settleTools(false)
          resolveAccepted({ accepted: true })
          return
        }
        if (err instanceof ApiError && err.status === 410) {
          setSessionEnded(true)
          patch((m) => ({
            ...m,
            done: true,
            error: m.error ?? 'This session has ended on the server.',
            partial: m.text.length > 0 || m.tools.length > 0,
            createdAt: new Date().toISOString(),
          }))
        } else {
          const message = err instanceof Error ? err.message : String(err)
          patch((m) => ({
            ...m,
            done: true,
            error: m.error ?? message,
            partial: m.text.length > 0 || m.tools.length > 0,
            createdAt: new Date().toISOString(),
          }))
        }
        settleTools(false)
        resolveAccepted({ accepted: true })
      }

      void (async () => {
        try {
          await streamSessionMessage(currentSid, text, {
            signal: controller.signal,
            uploadBatchId: upload?.batchId,
            onOpen: () => {
              accepted = true
              resolveAccepted({ accepted: true })
            },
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
                    msgs, { kind: event as ToolEventItem['kind'], data, createdAt: new Date().toISOString() }, () => nextMsgId.current++,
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
                    createdAt: new Date().toISOString(),
                  }))
                  settleTools(false)
                  break
                }
                case 'done':
                  completed = true
                  setSandboxStarting(false)
                  patch((m) => ({
                    ...m, done: true, usage: (data as DonePayload) ?? null, createdAt: new Date().toISOString(),
                  }))
                  settleTools(true)
                  break
                default:
                  break
              }
            },
          })
          if (completed) void refreshCompletedTurnContext(currentSid, userMsg.id, text)
          if (completed && workspaceSharing && workspaceOwner) {
            const title = routeId ? sessionTitle : text.slice(0, 40)
            void getWorkspace(currentSid, AbortSignal.timeout(5000)).then(workspace => {
              if (workspace.workspace_id) rememberWorkspace(workspaceOwner, workspace.workspace_id, title)
            }).catch(() => {
              // Recording browser-local recency is optional.
            })
          }
          resolveAccepted({ accepted: true })
        } catch (err) {
          finishFailure(err)
        } finally {
          setStreaming(false)
          setSandboxStarting(false)
          abortRef.current = null
        }
      })()
      return acceptedPromise
    },
    [routeId, selectedAgentId, selectedPermissionMode, selectedWorkspace, streaming, historyLoading, sessionEnded, sessionMissing, historyError, navigate, workspaceOwner, sessionTitle, trajectoryView, searchParams, location.state, refreshCompletedTurnContext],
  )

  // A fresh chat can send once an agent template is selected; an open session
  // keeps its template from creation, so it's always sendable.
  const ready = routeId !== null || selectedAgentId !== ''
  const uploadsEnabled = import.meta.env.VITE_WORKSPACE_UPLOADS === '1' && projectGroupingEnabled
  const uploadsAllowed = uploadsEnabled && ready && permissionKnown &&
    currentPermissionMode === 'workspace-write' &&
    !sessionEnded && sessionRecord?.status !== 'ended' && !sessionMissing && historyError === null
  const uploadBlockedReason = !uploadsEnabled
    ? ''
    : sessionEnded || sessionRecord?.status === 'ended'
      ? 'This chat has ended — uploads are unavailable.'
      : sessionMissing || historyError !== null
        ? 'This chat is unavailable.'
        : !permissionKnown
          ? 'Checking file access…'
          : currentPermissionMode === 'read-only'
            ? 'Uploads need Project Write. Switch file access to import files.'
            : !ready
              ? 'Choose an agent first.'
              : ''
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

  // Consecutive tool calls render as one execution-step group.
  const messageGroups = groupMessages(messages)
  const turnTimings = computeTurnTimings(messages)
  const latestUserId = [...messages].reverse().find((message) => message.role === 'user')?.id
  // Used to keep the legacy Completed label on tool groups when the turn
  // itself has no measurable duration.
  let renderedTurnDuration: number | undefined

  const projectsPending = projectGroupingEnabled && projectLookupState === 'loading' && sessionProjects === null
  const turnStatus = describeTurnStatus(messages, streaming, sandboxStarting)
  const statusTone = turnStatus?.tone === 'warn'
    ? 'text-warn'
    : turnStatus?.tone === 'info' ? 'text-info' : 'text-ink-500'

  const agentsLoadingChip = agents === null ? (
    <span className="inline-flex h-7 items-center gap-1.5 rounded-full border border-ink-700 bg-ink-850 px-2.5 text-[11px] text-ink-400">
      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
      Agents…
    </span>
  ) : null

  const agentOptions = (agents ?? []).map((agent) => {
    // platform_default templates need platform-LLM access; without it they
    // would 403 on send — disable them in the picker.
    const gated = platformBlocked && agent.llm_mode === 'platform_default'
    const label =
      agent.name +
      (isPlatform(agent) ? ' (built-in)' : '') +
      (gated ? ' — use a custom key or ask an admin' : '')
    return { value: agent.id, label, disabled: gated }
  })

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
    <Select
      ariaLabel="Agent for the new chat"
      value={selectedAgentId}
      options={agentOptions}
      placeholder="Select an agent…"
      onChange={(value) => {
        setSelectedAgentId(value)
        rememberAgentId(value)
      }}
      leadingIcon={<Bot className="h-3.5 w-3.5 shrink-0 text-vio" aria-hidden="true" />}
      className="h-7 max-w-[220px] rounded-full px-2.5 text-[11px] text-ink-300"
      menuClassName="w-80 max-w-[85vw]"
      side="top"
    />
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

  const permissionTitle = sessionEnded
    ? 'This chat has ended.'
    : streaming
      ? 'Wait for the current turn to finish.'
      : permissionSaving
        ? 'Updating permission…'
        : permissionDescription(currentPermissionMode)
  const permissionControl = routeId && sessionMissing ? null : !permissionKnown ? (
    <span className="inline-flex h-7 items-center gap-1.5 rounded-full border border-ink-700 bg-ink-850 px-2.5 text-[11px] text-ink-400">
      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
      Permission…
    </span>
  ) : (
    <Select
      ariaLabel="File access for this chat"
      title={permissionTitle}
      value={currentPermissionMode}
      options={PERMISSION_OPTIONS.map(option => ({
        value: option.value,
        label: option.label,
        description: option.description,
      }))}
      onChange={(value) => { void changePermission(value as PermissionMode) }}
      leadingIcon={permissionSaving
        ? <Loader2 className="h-3.5 w-3.5 animate-spin text-ink-400" aria-hidden="true" />
        : currentPermissionMode === 'read-only'
          ? <Eye className="h-3.5 w-3.5 text-info" aria-hidden="true" />
          : <ShieldCheck className="h-3.5 w-3.5 text-good" aria-hidden="true" />}
      disabled={permissionSaving || streaming || sessionEnded}
      className="h-7 max-w-[160px] rounded-full px-2.5 text-[11px] text-ink-300"
      menuClassName="w-72"
      side="top"
    />
  )

  const composerContext: ReactNode = agentControl || projectControl || permissionControl
    ? <>{agentControl}{projectControl}{permissionControl}</>
    : undefined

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
          onNewInProject={(id, title) => { newChatInWorkspace(id, title); setMobileSessionsOpen(false) }}
          onSelect={(sid) => {
            navigate(`/chat/${sid}${trajectoryView ? sessionViewSearch(searchParams, 'trajectory') : ''}`)
            setMobileSessionsOpen(false)
          }}
          onEnd={endChat}
          onRename={renameChat}
          onRegenerateTitle={regenerateChat}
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
          <div className="min-h-0 flex-1">
            {/* Messages */}
            <div
              id="session-panel-chat"
              role="tabpanel"
              aria-labelledby="session-tab-chat"
              className={cn('h-full space-y-6 overflow-y-auto py-2 pr-1', trajectoryView && 'hidden')}
            >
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
              {messageGroups.map((group) => {
                if (group[0].role === 'tool') {
                  return (
                    <ToolSteps
                      key={group[0].id}
                      messages={group}
                      sandboxStarting={sandboxStarting}
                      showCompletionFallback={renderedTurnDuration === undefined}
                    />
                  )
                }
                if (group[0].role === 'user') {
                  renderedTurnDuration = turnTimings.durationByUser.get(group[0].id)
                }
                return group.map((msg) => msg.role === 'user' ? (
                  <div key={msg.id} className="space-y-2">
                    <MessageBubble msg={msg} sandboxStarting={sandboxStarting} />
                    <TurnProcess
                      key={msg.id === latestUserId ? 'latest' : 'history'}
                      durationMs={turnTimings.durationByUser.get(msg.id)}
                      context={msg.context}
                      defaultOpen={msg.id === latestUserId}
                    />
                  </div>
                ) : (
                  <MessageBubble key={msg.id} msg={msg} sandboxStarting={sandboxStarting} />
                ))
              })}
              <div ref={bottomRef} />
            </div>
            <div
              id="session-panel-trajectory"
              role="tabpanel"
              aria-labelledby="session-tab-trajectory"
              className="h-full overflow-y-auto py-2 pr-1"
              hidden={!trajectoryView}
            >
              {trajectoryView && (routeId ? (
                <SessionTrajectory key={`trajectory-${routeId}`} sessionId={routeId} />
              ) : (
                <div className="flex h-full flex-col items-center justify-center px-4 text-center">
                  <h3 className="font-display text-[15px] font-semibold text-ink-100">No trajectory yet</h3>
                  <p className="mt-1 max-w-sm text-[13px] text-ink-400">
                    Send a message to start recording this chat’s trajectory.
                  </p>
                </div>
              ))}
            </div>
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

          {permissionError && (
            <p
              role="alert"
              className="mb-2 flex items-center gap-1.5 rounded-lg border border-bad-line bg-bad-soft px-3 py-1.5 text-[12px] text-bad"
            >
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>{permissionError}</span>
            </p>
          )}

          {turnStatus && (
            <div
              role={turnStatus.tone === 'neutral' ? undefined : 'status'}
              className={cn('mb-2 flex items-center gap-2 px-1 text-[11px]', statusTone)}
            >
              {turnStatus.tone === 'warn' ? (
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              ) : turnStatus.tone === 'info' ? (
                sandboxStarting ? (
                  <Boxes className="h-3.5 w-3.5 shrink-0 animate-sandbox-float" aria-hidden="true" />
                ) : (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
                )
              ) : null}
              <span>{turnStatus.text}</span>
            </div>
          )}

          {/* Composer */}
          <Composer
            ready={ready && !blocked}
            streaming={streaming}
            placeholder={placeholder}
            onSend={send}
            onStop={stop}
            context={composerContext}
            uploadsEnabled={uploadsEnabled}
            uploadsAllowed={uploadsAllowed}
            uploadBlockedReason={uploadBlockedReason}
          />
        </div>
      </div>
    </div>
  )
}
