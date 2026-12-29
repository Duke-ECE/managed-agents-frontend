import type { SandboxInventoryEntry, WorkspaceView } from './chat-api'

type SandboxState = 'running' | 'sleeping' | 'changing' | 'uncertain' | 'inactive'
export type SandboxFilter = SandboxState | 'current' | 'all'

export function sandboxPhaseState(workspace: WorkspaceView): SandboxState {
  switch (workspace.phase) {
    case 'WORKSPACE_PHASE_READY':
    case 'WORKSPACE_PHASE_BUSY':
      return 'running'
    case 'WORKSPACE_PHASE_SLEEPING':
      return 'sleeping'
    case 'WORKSPACE_PHASE_PROVISIONING':
    case 'WORKSPACE_PHASE_RESTORING':
    case 'WORKSPACE_PHASE_PAUSING':
    case 'WORKSPACE_PHASE_RESUMING':
    case 'WORKSPACE_PHASE_ARCHIVING':
    case 'WORKSPACE_PHASE_RELEASING':
      return 'changing'
    case 'WORKSPACE_PHASE_ABSENT':
    case 'WORKSPACE_PHASE_RELEASED':
      return 'inactive'
    default:
      return 'uncertain'
  }
}

export function sandboxState({ instance_id, workspace }: SandboxInventoryEntry): SandboxState {
  const state = sandboxPhaseState(workspace)
  if ((state === 'running' || state === 'sleeping') && !instance_id) return 'uncertain'
  if (state === 'inactive' && instance_id) return 'uncertain'
  return state
}

export function sandboxMatchesFilter(entry: SandboxInventoryEntry, filter: SandboxFilter) {
  const state = sandboxState(entry)
  if (filter === 'all') return true
  if (filter === 'current') return state !== 'inactive'
  return state === filter
}

export function sandboxMilestone(workspace: WorkspaceView): { label: string; at?: string } | undefined {
  if (workspace.operation_id) return { label: 'Operation pending' }
  if (workspace.phase === 'WORKSPACE_PHASE_SLEEPING' && workspace.sleep_deadline) {
    return { label: 'Archive eligible', at: workspace.sleep_deadline }
  }
  if (workspace.phase === 'WORKSPACE_PHASE_READY' && workspace.idle_deadline &&
    (!workspace.lease_deadline || Date.parse(workspace.idle_deadline) <= Date.parse(workspace.lease_deadline))) {
    return { label: 'Idle sleep eligible', at: workspace.idle_deadline }
  }
  if ((workspace.phase === 'WORKSPACE_PHASE_READY' || workspace.phase === 'WORKSPACE_PHASE_BUSY') && workspace.lease_deadline) {
    return { label: 'Lease expires', at: workspace.lease_deadline }
  }
}

export function sandboxTotals(entries: SandboxInventoryEntry[]) {
  const totals = { allocated: 0, running: 0, sleeping: 0, changing: 0, uncertain: 0 }
  for (const entry of entries) {
    if (entry.instance_id) totals.allocated++
    const state = sandboxState(entry)
    if (state !== 'inactive') totals[state]++
  }
  return totals
}

export function sandboxUsage(entries: SandboxInventoryEntry[]) {
  const usage = { current: 0, running: 0, sleeping: 0, changing: 0, uncertain: 0, saved: 0, activeTasks: 0 }
  for (const entry of entries) {
    switch (sandboxPhaseState(entry.workspace)) {
      case 'running':
        usage.current++
        usage.running++
        break
      case 'sleeping':
        usage.current++
        usage.sleeping++
        break
      case 'changing':
        usage.current++
        usage.changing++
        break
      case 'uncertain':
        usage.current++
        usage.uncertain++
        break
    }
    if (entry.workspace.save_state === 'WORKSPACE_SAVE_STATE_SAVED') usage.saved++
    const activeTasks = Number.parseInt(entry.workspace.active_tasks ?? '0', 10)
    if (Number.isFinite(activeTasks) && activeTasks > 0) usage.activeTasks += activeTasks
  }
  return usage
}
