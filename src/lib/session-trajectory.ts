import type { TranscriptMessage } from './chat-api'
import {
  computeTurnTimings, toolStepView, transcriptToMessages,
  type ChatMessage, type ToolStepState,
} from './chat-timeline.ts'
import type { InjectedContextSnapshot } from './session-context.ts'

export interface TrajectoryToolStep {
  id: number
  tool: string
  command: string
  state: ToolStepState
  durationMs?: number
}

export interface TrajectoryTurn {
  user?: ChatMessage
  assistant?: ChatMessage
  tools: TrajectoryToolStep[]
  /** Completed turn duration in ms when timestamps make it measurable. */
  durationMs?: number
  /** Cumulative injected context in effect for this turn. */
  context?: InjectedContextSnapshot
}

/** Group the converted conversation into user turns while keeping tool steps
 * and the turn-level completion duration. */
export function buildTrajectory(messages: ChatMessage[]): TrajectoryTurn[] {
  const timings = computeTurnTimings(messages)
  const turns: TrajectoryTurn[] = []
  let current: TrajectoryTurn = { tools: [] }
  let groupStarts: number[] = []
  let previousRole: ChatMessage['role'] | undefined

  const finalize = () => {
    if (!current.user && !current.assistant && current.tools.length === 0) return
    const assistantDuration = current.assistant ? timings.durationByAssistant.get(current.assistant.id) : undefined
    const toolDuration = groupStarts.length > 0 ? timings.durationByToolGroup.get(groupStarts[0]) : undefined
    const durationMs = assistantDuration ?? toolDuration
    turns.push(durationMs === undefined ? current : { ...current, durationMs })
  }

  for (const message of messages) {
    if (message.role === 'user') {
      finalize()
      current = { tools: [], user: message, ...(message.context ? { context: message.context } : {}) }
      groupStarts = []
      previousRole = message.role
      continue
    }
    if (message.role === 'tool') {
      if (previousRole !== 'tool') groupStarts.push(message.id)
      const step = toolStepView(message, false)
      current.tools.push({
        id: message.id,
        tool: step.tool,
        command: step.command,
        state: step.state,
        ...(step.durationMs === undefined ? {} : { durationMs: step.durationMs }),
      })
      previousRole = message.role
      continue
    }
    if (message.role === 'assistant') {
      current.assistant = message
      previousRole = message.role
    }
  }
  finalize()
  return turns
}

/** Build the trajectory directly from a durable transcript page. */
export function trajectoryFromTranscript(turns: TranscriptMessage[]): TrajectoryTurn[] {
  let id = 0
  return buildTrajectory(transcriptToMessages(turns, () => ++id))
}
