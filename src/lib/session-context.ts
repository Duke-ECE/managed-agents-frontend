import type { TranscriptMessage } from './chat-api'

export interface RecordedSystemPrompt {
  content: string
  createdAt?: string
  /** A later system turn replaces the earlier prompt for this session. */
  update: boolean
}

export interface RecordedModelConfig {
  model?: string
  baseUrl?: string
  createdAt?: string
}

export interface RecordedExtraContext {
  label: string
  content: string
  createdAt?: string
  /** Workspace instruction status when the record is an AGENTS.md capture. */
  status?: string
  digest?: string
  observedBytes?: number
  maxBytes?: number
}

export interface RecordedToolDefinition {
  name: string
  description: string
  parameters: unknown
  /** Latest record containing this tool; later tool records replace earlier ones. */
  createdAt?: string
}

export interface RecordedSessionContext {
  systemPrompts: RecordedSystemPrompt[]
  modelConfigs: RecordedModelConfig[]
  /** Model-facing tool declarations actually recorded for the session. */
  toolDefinitions: RecordedToolDefinition[]
  /** Forward-compatible records for future context injections such as
   * workspace instruction files, skills, or tool changes. */
  extraContext: RecordedExtraContext[]
}

/** The context that was in effect for one user turn. */
export interface InjectedContextSnapshot {
  systemPrompt?: RecordedSystemPrompt
  modelConfig?: RecordedModelConfig
  toolDefinitions: RecordedToolDefinition[]
  /** Latest record per source, including workspace instruction statuses. */
  contextEntries: RecordedExtraContext[]
}

function parseObject(contentJson: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(contentJson)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
  } catch {
    // fall through
  }
  return null
}

function rawContentText(contentJson: string): string {
  const parsed = parseObject(contentJson)
  return parsed && typeof parsed.content === 'string' ? parsed.content : contentJson
}

function prettyJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

/** The instruction status shown beside a recorded workspace instruction. */
export function instructionStatusLabel(status?: string): string {
  switch (status) {
    case 'included': return 'Injected'
    case 'truncated': return 'Injected (truncated)'
    case 'missing': return 'Not found'
    case 'unavailable': return 'Workspace read unavailable'
    case 'empty': return 'Empty file'
    default: return status ?? 'Recorded'
  }
}

export function toolParametersText(parameters: unknown): string {
  return prettyJson(parameters ?? {})
}

function readSystemPrompt(turn: TranscriptMessage): RecordedSystemPrompt {
  return {
    content: rawContentText(turn.content_json),
    createdAt: turn.created_at,
    update: false,
  }
}

function readModelConfig(turn: TranscriptMessage): RecordedModelConfig | undefined {
  const parsed = parseObject(turn.content_json)
  const llm = parsed?.llm
  if (!llm || typeof llm !== 'object' || Array.isArray(llm)) return undefined
  const record = llm as Record<string, unknown>
  const model = typeof record.model === 'string' ? record.model : undefined
  const baseUrl = typeof record.base_url === 'string' ? record.base_url : undefined
  if (!model && !baseUrl) return undefined
  return { model, baseUrl, createdAt: turn.created_at }
}

function readToolDefinitions(turn: TranscriptMessage): RecordedToolDefinition[] {
  const parsed = parseObject(turn.content_json)
  const list = parsed && Array.isArray(parsed.tools) ? parsed.tools : []
  const definitions: RecordedToolDefinition[] = []
  for (const item of list) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const tool = item as Record<string, unknown>
    if (typeof tool.name !== 'string' || !tool.name) continue
    definitions.push({
      name: tool.name,
      description: typeof tool.description === 'string' ? tool.description : '',
      parameters: tool.parameters,
      createdAt: turn.created_at,
    })
  }
  return definitions
}

function readContextEntry(turn: TranscriptMessage): RecordedExtraContext | undefined {
  if (turn.role !== 'context' && turn.role !== 'instructions') return undefined
  const parsed = parseObject(turn.content_json)
  const status = parsed && typeof parsed.status === 'string' ? parsed.status : undefined
  const content = parsed && typeof parsed.content === 'string'
    ? parsed.content
    : parsed && typeof parsed.text === 'string'
      ? parsed.text
      : turn.role === 'instructions'
        ? ''
        : rawContentText(turn.content_json)
  if (!content.trim() && (!status || status === 'empty' || status === 'included')) return undefined
  const label = parsed && typeof parsed.label === 'string'
    ? parsed.label
    : parsed && typeof parsed.source === 'string'
      ? parsed.source
      : turn.role === 'instructions' ? 'Instructions' : 'Injected context'
  const digest = parsed && typeof parsed.digest === 'string' ? parsed.digest : undefined
  const observedBytes = parsed && typeof parsed.observedBytes === 'number' ? parsed.observedBytes : undefined
  const maxBytes = parsed && typeof parsed.maxBytes === 'number' ? parsed.maxBytes : undefined
  return {
    label, content, createdAt: turn.created_at,
    ...(status ? { status } : {}),
    ...(digest ? { digest } : {}),
    ...(observedBytes !== undefined ? { observedBytes } : {}),
    ...(maxBytes !== undefined ? { maxBytes } : {}),
  }
}

/**
 * Map each user turn to the cumulative injected context in effect for it.
 * Context records precede the user record of the turn they affect. Later
 * records replace earlier ones; the config's API key is never included.
 */
export function extractTurnContexts(turns: TranscriptMessage[]): Map<number, InjectedContextSnapshot> {
  const contexts = new Map<number, InjectedContextSnapshot>()
  let systemPrompt: RecordedSystemPrompt | undefined
  let modelConfig: RecordedModelConfig | undefined
  let toolDefinitions: RecordedToolDefinition[] = []
  const contextEntries = new Map<string, RecordedExtraContext>()
  const snapshot = (): InjectedContextSnapshot => ({
    ...(systemPrompt ? { systemPrompt } : {}),
    ...(modelConfig ? { modelConfig } : {}),
    toolDefinitions: toolDefinitions.slice(),
    contextEntries: [...contextEntries.values()],
  })
  for (const turn of turns) {
    if (turn.role === 'system') {
      systemPrompt = { ...readSystemPrompt(turn), update: Boolean(systemPrompt) }
      continue
    }
    if (turn.role === 'config') {
      modelConfig = readModelConfig(turn) ?? modelConfig
      continue
    }
    if (turn.role === 'tools') {
      toolDefinitions = readToolDefinitions(turn)
      continue
    }
    if (turn.role === 'context' || turn.role === 'instructions') {
      const entry = readContextEntry(turn)
      if (entry) contextEntries.set(entry.label, entry)
      continue
    }
    if (turn.role === 'user') contexts.set(turn.seq, snapshot())
  }
  return contexts
}

export function hasInjectedContext(context: InjectedContextSnapshot | undefined): boolean {
  if (!context) return false
  return Boolean(context.systemPrompt || context.modelConfig
    || context.toolDefinitions.length > 0 || context.contextEntries.length > 0)
}

/**
 * Overlay context records from a recent partial transcript on top of the
 * previous turn's snapshot. Runtime only records context when it changes, so
 * a window that starts after the session head may contain only the updates;
 * unchanged system/tools/config/instructions come from the prior snapshot.
 */
export function mergeInjectedContext(
  base: InjectedContextSnapshot | undefined,
  update: InjectedContextSnapshot | undefined,
): InjectedContextSnapshot | undefined {
  if (!base) return update
  if (!update) return base
  const entries = new Map(base.contextEntries.map((entry) => [entry.label, entry]))
  for (const entry of update.contextEntries) entries.set(entry.label, entry)
  const merged: InjectedContextSnapshot = {
    toolDefinitions: update.toolDefinitions.length > 0 ? update.toolDefinitions : base.toolDefinitions,
    contextEntries: [...entries.values()],
  }
  const systemPrompt = update.systemPrompt ?? base.systemPrompt
  if (systemPrompt) merged.systemPrompt = systemPrompt
  const modelConfig = update.modelConfig ?? base.modelConfig
  if (modelConfig) merged.modelConfig = modelConfig
  return merged
}

/**
 * Extract the context records the runtime actually persisted in a session
 * transcript: the system prompt, the frozen model configuration, and any
 * forward-compatible context/instruction records. The config's api_key is
 * deliberately never copied into the result, even if a caller bypassed the
 * session-manager's owner-path redaction.
 */
export function extractRecordedSessionContext(turns: TranscriptMessage[]): RecordedSessionContext {
  const systemPrompts: RecordedSystemPrompt[] = []
  const modelConfigs: RecordedModelConfig[] = []
  const toolDefinitions: RecordedToolDefinition[] = []
  const extraContext: RecordedExtraContext[] = []
  for (const turn of turns) {
    if (turn.role === 'tools') {
      toolDefinitions.length = 0
      toolDefinitions.push(...readToolDefinitions(turn))
      continue
    }
    if (turn.role === 'system') {
      systemPrompts.push({ ...readSystemPrompt(turn), update: systemPrompts.length > 0 })
      continue
    }
    if (turn.role === 'config') {
      const config = readModelConfig(turn)
      if (config) modelConfigs.push(config)
      continue
    }
    if (turn.role === 'context' || turn.role === 'instructions') {
      const entry = readContextEntry(turn)
      if (entry) extraContext.push(entry)
    }
  }
  return { systemPrompts, modelConfigs, toolDefinitions, extraContext }
}
