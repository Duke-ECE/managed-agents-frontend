import type { DonePayload, ToolResultPayload, TranscriptMessage } from './chat-api'
import { parseProjectAttachments, type ProjectAttachment } from './project-attachments.ts'
import {
  extractTurnContexts, hasInjectedContext, type InjectedContextSnapshot,
} from './session-context.ts'

export interface ToolEventItem {
  kind: 'tool_call' | 'tool_result'
  data: unknown
  /** Actual event time (RFC 3339), from the durable transcript or live receipt. */
  createdAt?: string
}

export interface ChatMessage {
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
  /** RFC 3339 timestamp: request start for users, completion for assistants. */
  createdAt?: string
  /** Cumulative injected context in effect for this user turn. */
  context?: InjectedContextSnapshot
  /** Files imported into the project for this user turn. */
  attachments?: ProjectAttachment[]
}

export type ToolStepState = 'starting' | 'running' | 'succeeded' | 'failed' | 'unavailable'

export interface ToolStepView {
  /** Raw tool name from the event (e.g. "bash"). */
  rawTool: string
  /** Display name (e.g. "shell"). */
  tool: string
  /** One-line argument summary (command, path, or raw JSON). */
  command: string
  /** Full arguments for the expanded step: the untruncated command/path or
   * pretty-printed extra arguments such as written file content. */
  argumentsDetail: string
  state: ToolStepState
  /** Result text (or a waiting/unavailable placeholder while incomplete). */
  detail: string
  partial: boolean
  /** Measured call-to-result time when both event timestamps are present. */
  durationMs?: number
}

/** Extract the display text from a turn's JSON-encoded content_json. */
export function turnText(contentJson: string): string {
  try {
    const parsed = JSON.parse(contentJson) as { content?: unknown }
    if (parsed && typeof parsed.content === 'string') return parsed.content
  } catch {
    // fall through — show the raw payload
  }
  return contentJson
}

export function turnAttachments(contentJson: string): ProjectAttachment[] {
  try {
    const parsed = JSON.parse(contentJson) as { attachments?: unknown }
    return parseProjectAttachments(parsed?.attachments)
  } catch {
    return []
  }
}

export function toolName(item: ToolEventItem): string | undefined {
  const data = item.data as { tool?: unknown } | null
  return typeof data?.tool === 'string' ? data.tool : undefined
}

export function toolArguments(item: ToolEventItem | undefined): string {
  if (!item) return ''
  const raw = (item.data as { arguments_json?: string } | null)?.arguments_json
  if (!raw) return ''
  try {
    const args = JSON.parse(raw) as Record<string, unknown>
    const value = args.command ?? args.path
    return typeof value === 'string' ? value : raw
  } catch {
    return raw
  }
}

/** Full argument text for the expanded step view. Shell commands and simple
 * paths stay readable; tools with extra fields (notably write/edit content)
 * return a complete multi-line representation instead of the one-line
 * summary. */
export function toolArgumentsDetail(item: ToolEventItem | undefined): string {
  if (!item) return ''
  const raw = (item.data as { arguments_json?: string } | null)?.arguments_json
  if (!raw) return ''
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return raw
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return typeof parsed === 'string' ? parsed : JSON.stringify(parsed, null, 2)
  }
  const args = parsed as Record<string, unknown>
  const keys = Object.keys(args)
  if (keys.length === 0) return ''
  if (keys.length === 1 && typeof args[keys[0]] === 'string') return args[keys[0]] as string
  if (keys.length === 2 && typeof args.path === 'string' && typeof args.content === 'string') {
    return `${args.path}\n\n${args.content}`
  }
  return JSON.stringify(args, null, 2)
}

export function appendToolEvent(
  messages: ChatMessage[],
  item: ToolEventItem,
  nextId: () => number,
  seq?: number,
  beforeId?: number,
): ChatMessage[] {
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
    ...(item.createdAt ? { createdAt: item.createdAt } : {}),
  }, ...messages.slice(index)]
}

/** Runtime storage writes assistant text before its tool events. Render the
 * completed answer after those events, within each user turn. */
export function transcriptToMessages(turns: TranscriptMessage[], nextId: () => number): ChatMessage[] {
  let msgs: ChatMessage[] = []
  let pendingAssistant: ChatMessage[] = []
  const contexts = extractTurnContexts(turns)
  const flushAssistant = () => {
    msgs.push(...pendingAssistant)
    pendingAssistant = []
  }
  for (const turn of turns) {
    if (turn.role === 'tool_call' || turn.role === 'tool_result') {
      let data: unknown = turn.content_json
      try { data = JSON.parse(turn.content_json) } catch { /* keep the raw string */ }
      msgs = appendToolEvent(msgs, { kind: turn.role, data, createdAt: turn.created_at }, nextId, turn.seq)
      continue
    }
    // System prompts and config turns are session metadata (the persisted
    // prompt and the redacted LLM triple), not chat content — skip both.
    if (turn.role === 'system' || turn.role === 'config') continue
    if (turn.role !== 'user' && turn.role !== 'assistant') continue
    const context = turn.role === 'user' ? contexts.get(turn.seq) : undefined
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
      createdAt: turn.created_at,
      ...(context && hasInjectedContext(context) ? { context } : {}),
    }
    if (turn.role === 'user') {
      const attachments = turnAttachments(turn.content_json)
      if (attachments.length > 0) message.attachments = attachments
    }
    if (turn.role === 'assistant') pendingAssistant.push(message)
    else msgs.push(message)
  }
  flushAssistant()
  return msgs
}

/** Leniently extract token usage from an assistant turn's content_json. Kept
 * here so transcript conversion can be tested without the network API. */
function turnUsage(contentJson: string): DonePayload | null {
  try {
    const parsed = JSON.parse(contentJson) as { usage?: unknown }
    const usage = parsed?.usage
    if (!usage || typeof usage !== 'object') return null
    const u = usage as { input_tokens?: unknown; output_tokens?: unknown }
    const input = typeof u.input_tokens === 'number' ? u.input_tokens : undefined
    const output = typeof u.output_tokens === 'number' ? u.output_tokens : undefined
    if (input == null && output == null) return null
    return { input_tokens: input, output_tokens: output }
  } catch {
    return null
  }
}

/** Keep consecutive tool executions together while preserving the normal
 * spacing around user messages and the final assistant reply. */
export function groupMessages(messages: ChatMessage[]): ChatMessage[][] {
  return messages.reduce<ChatMessage[][]>((groups, msg) => {
    const previous = groups.at(-1)
    if (msg.role === 'tool' && previous?.[0]?.role === 'tool') previous.push(msg)
    else groups.push([msg])
    return groups
  }, [])
}

/** Describe one folded tool-call/result message for both the compact group
 * summary and the expanded detail view. */
export function toolStepView(msg: ChatMessage, sandboxStarting: boolean): ToolStepView {
  const call = msg.tools.find((item) => item.kind === 'tool_call')
  const result = msg.tools.find((item) => item.kind === 'tool_result')
  const payload = result?.data as ToolResultPayload | undefined
  const rawTool = toolName(call ?? result ?? { kind: 'tool_call', data: null }) ?? 'tool'
  const failed = payload?.ok === false
  const waitingForResult = Boolean(call) && !result && !msg.done
  let state: ToolStepState
  if (result) state = failed ? 'failed' : 'succeeded'
  else if (msg.done) state = 'unavailable'
  else if (waitingForResult && sandboxStarting) state = 'starting'
  else state = 'running'
  const detail = result
    ? String(failed ? payload?.error ?? 'Tool failed' : payload?.output ?? '')
    : msg.done
      ? 'No saved result'
      : state === 'starting' ? 'Starting sandbox…' : 'Running…'
  const callAt = call?.createdAt ? Date.parse(call.createdAt) : Number.NaN
  const resultAt = result?.createdAt ? Date.parse(result.createdAt) : Number.NaN
  const durationMs = Number.isFinite(callAt) && Number.isFinite(resultAt) && resultAt > callAt
    ? resultAt - callAt
    : undefined
  return {
    rawTool,
    tool: rawTool === 'bash' ? 'shell' : rawTool,
    command: toolArguments(call),
    argumentsDetail: toolArgumentsDetail(call),
    state,
    detail,
    partial: msg.partial,
    ...(durationMs === undefined ? {} : { durationMs }),
  }
}

/** Format a completed turn duration the way the DeepSeek Harness trace does:
 * whole seconds, a minimum of one second, minutes at 60s and hours at 60m. */
export function formatRunDuration(ms: number): string {
  const total = Math.max(1, Math.floor(Math.max(0, ms) / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor(total / 60) % 60
  const seconds = total % 60
  const parts: string[] = []
  if (hours > 0) parts.push(`${hours}h`)
  if (total >= 60) parts.push(`${minutes}m`)
  parts.push(`${seconds}s`)
  return parts.join(' ')
}

/** Compact duration for one tool step; sub-second timing keeps milliseconds. */
export function formatToolDuration(ms: number): string {
  if (ms < 1000) return `${Math.max(1, Math.round(ms))}ms`
  return formatRunDuration(ms)
}

export interface TurnTimings {
  /** Completed-turn duration in ms, keyed by assistant message id. */
  durationByAssistant: Map<number, number>
  /** Completed-turn duration in ms, keyed by the turn's user message id. */
  durationByUser: Map<number, number>
  /** Number of tool messages in a turn, keyed by assistant message id. */
  toolStepsByAssistant: Map<number, number>
  /** Completed-turn duration in ms, keyed by the first message id of a tool group. */
  durationByToolGroup: Map<number, number>
}

/** Correlate a turn's start (user request timestamp) with its completion
 * (assistant completion timestamp, or the last tool event when the turn has
 * no assistant text). Legacy transcripts without distinct timestamps yield no
 * duration rather than a fabricated one. */
export function computeTurnTimings(messages: ChatMessage[]): TurnTimings {
  const durationByAssistant = new Map<number, number>()
  const durationByUser = new Map<number, number>()
  const toolStepsByAssistant = new Map<number, number>()
  const durationByToolGroup = new Map<number, number>()
  let turnStart = Number.NaN
  let lastToolAt = Number.NaN
  let toolSteps = 0
  let toolGroupStarts: number[] = []
  let assistants: ChatMessage[] = []
  let previousWasTool = false
  let turnUserId = -1

  const finalize = () => {
    for (const assistant of assistants) toolStepsByAssistant.set(assistant.id, toolSteps)
    let end = Number.NaN
    const lastAssistant = assistants[assistants.length - 1]
    if (lastAssistant && lastAssistant.done && !lastAssistant.error && !lastAssistant.partial && lastAssistant.createdAt) {
      end = Date.parse(lastAssistant.createdAt)
    } else if (assistants.length === 0 && Number.isFinite(lastToolAt)) {
      end = lastToolAt
    }
    const duration = Number.isFinite(turnStart) && Number.isFinite(end) && end > turnStart
      ? end - turnStart
      : undefined
    if (duration !== undefined) {
      for (const assistant of assistants) durationByAssistant.set(assistant.id, duration)
      for (const id of toolGroupStarts) durationByToolGroup.set(id, duration)
      if (turnUserId >= 0) durationByUser.set(turnUserId, duration)
    }
    turnStart = Number.NaN
    lastToolAt = Number.NaN
    toolSteps = 0
    toolGroupStarts = []
    assistants = []
    previousWasTool = false
    turnUserId = -1
  }

  for (const message of messages) {
    if (message.role === 'user') {
      finalize()
      turnStart = message.createdAt ? Date.parse(message.createdAt) : Number.NaN
      turnUserId = message.id
      continue
    }
    if (message.role === 'assistant') {
      assistants.push(message)
      previousWasTool = false
      continue
    }
    if (message.role === 'tool') {
      toolSteps++
      if (!previousWasTool) toolGroupStarts.push(message.id)
      previousWasTool = true
      for (const item of message.tools) {
        const at = item.createdAt ? Date.parse(item.createdAt) : Number.NaN
        if (Number.isFinite(at) && (!Number.isFinite(lastToolAt) || at > lastToolAt)) lastToolAt = at
      }
    }
  }
  finalize()
  return { durationByAssistant, durationByUser, toolStepsByAssistant, durationByToolGroup }
}

function processActivityKind(tool: string): 'commands' | 'read' | 'edit' | 'tools' {
  if (tool === 'shell') return 'commands'
  if (tool === 'read') return 'read'
  if (tool === 'write' || tool === 'edit') return 'edit'
  return 'tools'
}

function processActivityPhrase(kind: ReturnType<typeof processActivityKind>, count: number): string {
  switch (kind) {
    case 'commands': return `Ran ${count} command${count === 1 ? '' : 's'}`
    case 'read': return `Read ${count} file${count === 1 ? '' : 's'}`
    case 'edit': return `Updated ${count} file${count === 1 ? '' : 's'}`
    default: return `Used ${count} tool${count === 1 ? '' : 's'}`
  }
}

function lowercaseFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1)
}

/** DSH-style process title composed from ranked tool categories (for example
 * "Ran 2 commands and updated 1 file"). */
export function processTitle(messages: ChatMessage[]): string {
  const counts = new Map<ReturnType<typeof processActivityKind>, number>()
  const order = new Map<ReturnType<typeof processActivityKind>, number>()
  for (const message of messages) {
    if (message.role !== 'tool') continue
    const kind = processActivityKind(toolStepView(message, false).tool)
    if (!order.has(kind)) order.set(kind, order.size)
    counts.set(kind, (counts.get(kind) ?? 0) + 1)
  }
  const phrases = [...counts]
    .sort((left, right) => right[1] - left[1] || (order.get(left[0]) ?? 0) - (order.get(right[0]) ?? 0))
    .map(([kind, count]) => processActivityPhrase(kind, count))
  if (phrases.length === 0) return 'Execution steps'
  if (phrases.length === 1) return phrases[0]
  const continued = phrases.map((phrase, index) => index === 0 ? phrase : lowercaseFirst(phrase))
  if (continued.length === 2) return `${continued[0]} and ${continued[1]}`
  return `${continued.slice(0, -1).join(', ')}, and ${continued[continued.length - 1]}`
}

export interface TurnStatus {
  tone: 'neutral' | 'info' | 'warn'
  text: string
}

function toolStatusLabel(count: number) {
  return `${count} tool ${count === 1 ? 'step' : 'steps'}`
}

/** Current-turn status shown above the composer instead of scattering token
 * counts and interruption notes through the transcript. */
export function describeTurnStatus(
  messages: ChatMessage[],
  streaming: boolean,
  sandboxStarting: boolean,
): TurnStatus | null {
  if (streaming) {
    if (sandboxStarting) return { tone: 'info', text: 'Starting sandbox…' }
    let lastUser = -1
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === 'user') { lastUser = i; break }
    }
    const currentTurn = lastUser >= 0 ? messages.slice(lastUser + 1) : messages
    const tools = currentTurn.filter((message) => message.role === 'tool')
    const pending = tools.filter((message) => {
      const state = toolStepView(message, sandboxStarting).state
      return state === 'running' || state === 'starting'
    }).length
    if (pending > 0) return { tone: 'info', text: `Running ${toolStatusLabel(pending)}…` }
    if (tools.length > 0) return { tone: 'info', text: `Generating response… · ${toolStatusLabel(tools.length)}` }
    return { tone: 'info', text: 'Generating response…' }
  }
  let assistant: ChatMessage | undefined
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'assistant') { assistant = messages[i]; break }
  }
  if (!assistant) return null
  if (assistant.partial) return { tone: 'warn', text: 'Response interrupted — this turn was not saved.' }
  if (assistant.usage && (assistant.usage.input_tokens != null || assistant.usage.output_tokens != null)) {
    const input = assistant.usage.input_tokens ?? '—'
    const output = assistant.usage.output_tokens ?? '—'
    return { tone: 'neutral', text: `Last turn · ↑ ${input} input · ↓ ${output} output tokens` }
  }
  return null
}
