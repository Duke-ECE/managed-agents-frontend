import type { DonePayload, ToolResultPayload, TranscriptMessage } from './chat-api'

export interface ToolEventItem {
  kind: 'tool_call' | 'tool_result'
  data: unknown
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
  }, ...messages.slice(index)]
}

/** Runtime storage writes assistant text before its tool events. Render the
 * completed answer after those events, within each user turn. */
export function transcriptToMessages(turns: TranscriptMessage[], nextId: () => number): ChatMessage[] {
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
  return {
    rawTool,
    tool: rawTool === 'bash' ? 'shell' : rawTool,
    command: toolArguments(call),
    argumentsDetail: toolArgumentsDetail(call),
    state,
    detail,
    partial: msg.partial,
  }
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
