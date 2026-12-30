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
}

export interface RecordedSessionContext {
  systemPrompts: RecordedSystemPrompt[]
  modelConfigs: RecordedModelConfig[]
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
  const extraContext: RecordedExtraContext[] = []
  for (const turn of turns) {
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
      const content = parsed && typeof parsed.content === 'string'
        ? parsed.content
        : parsed && typeof parsed.text === 'string'
          ? parsed.text
          : turnText(turn.content_json)
      if (!content.trim()) continue
      const label = parsed && typeof parsed.label === 'string'
        ? parsed.label
        : parsed && typeof parsed.source === 'string'
          ? parsed.source
          : turn.role === 'instructions' ? 'Instructions' : 'Injected context'
      extraContext.push({ label, content, createdAt: turn.created_at })
    }
  }
  return { systemPrompts, modelConfigs, extraContext }
}
