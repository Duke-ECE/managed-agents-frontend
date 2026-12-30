import type { TranscriptMessage } from './chat-api'
import { turnText } from './chat-timeline.ts'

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
      const parsed = parseObject(turn.content_json)
      const list = parsed && Array.isArray(parsed.tools) ? parsed.tools : []
      toolDefinitions.length = 0
      for (const item of list) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) continue
        const tool = item as Record<string, unknown>
        if (typeof tool.name !== 'string' || !tool.name) continue
        toolDefinitions.push({
          name: tool.name,
          description: typeof tool.description === 'string' ? tool.description : '',
          parameters: tool.parameters,
          createdAt: turn.created_at,
        })
      }
      continue
    }
    if (turn.role === 'system') {
      const parsed = parseObject(turn.content_json)
      const content = parsed && typeof parsed.content === 'string' ? parsed.content : turnText(turn.content_json)
      systemPrompts.push({
        content,
        createdAt: turn.created_at,
        update: systemPrompts.length > 0,
      })
      continue
    }
    if (turn.role === 'config') {
      const parsed = parseObject(turn.content_json)
      const llm = parsed?.llm
      if (!llm || typeof llm !== 'object' || Array.isArray(llm)) continue
      const record = llm as Record<string, unknown>
      const model = typeof record.model === 'string' ? record.model : undefined
      const baseUrl = typeof record.base_url === 'string' ? record.base_url : undefined
      if (model || baseUrl) {
        modelConfigs.push({ model, baseUrl, createdAt: turn.created_at })
      }
      continue
    }
    if (turn.role === 'context' || turn.role === 'instructions') {
      const parsed = parseObject(turn.content_json)
      const status = parsed && typeof parsed.status === 'string' ? parsed.status : undefined
      const hasContent = parsed && typeof parsed.content === 'string'
        ? parsed.content
        : parsed && typeof parsed.text === 'string'
          ? parsed.text
          : turn.role === 'instructions' ? '' : turnText(turn.content_json)
      if (!hasContent.trim() && (!status || status === 'empty' || status === 'included')) continue
      const content = hasContent
      const label = parsed && typeof parsed.label === 'string'
        ? parsed.label
        : parsed && typeof parsed.source === 'string'
          ? parsed.source
          : turn.role === 'instructions' ? 'Instructions' : 'Injected context'
      const digest = parsed && typeof parsed.digest === 'string' ? parsed.digest : undefined
      const observedBytes = parsed && typeof parsed.observedBytes === 'number' ? parsed.observedBytes : undefined
      const maxBytes = parsed && typeof parsed.maxBytes === 'number' ? parsed.maxBytes : undefined
      extraContext.push({
        label, content, createdAt: turn.created_at,
        ...(status ? { status } : {}),
        ...(digest ? { digest } : {}),
        ...(observedBytes !== undefined ? { observedBytes } : {}),
        ...(maxBytes !== undefined ? { maxBytes } : {}),
      })
    }
  }
  return { systemPrompts, modelConfigs, toolDefinitions, extraContext }
}
